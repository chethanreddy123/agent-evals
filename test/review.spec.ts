import { test, expect, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { offlineReport } from '../src/server/report.js';
import { allEvidence } from '../src/server/store.js';
import { compare } from '../src/shared/analysis.js';
import type { Experiment, Library, ListEntry } from '../src/shared/contract.js';
const source = JSON.parse(readFileSync('evidence/experiment.json', 'utf8')) as {
  run: Experiment;
  sha256: string;
};
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' });
const open = async (page: Page) => {
  await page.goto('/#' + source.run.id);
  await expect(page.locator('h1')).toHaveText(source.run.spec.name);
};
async function noMajorAccessibilityIssues(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  const report = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const problems = report.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    example: v.nodes[0]?.html,
    reason: v.nodes[0]?.failureSummary,
  }));
  expect(problems).toEqual([]);
}

test('review paired outputs, failures and request trace from the keyboard', async ({ page }) => {
  await open(page);
  await expect(page.locator('.tasks tbody tr')).toHaveCount(source.run.spec.tasks.length);
  await expect(button(page, 'No model')).toBeVisible();
  await button(page, 'Explain paired change').click();
  await expect(page.getByRole('dialog')).toContainText('One vote per task');
  await page.keyboard.press('Escape');
  await button(page, /Candidate misses/).click();
  const failed = new Set(
    source.run.cells
      .filter((c) => c.side === 'candidate' && c.score?.pass === false)
      .map((c) => c.taskId),
  );
  await expect(page.locator('.tasks tbody tr')).toHaveCount(failed.size);
  await button(page, /^All \d/).click();
  const item = page.locator('.row-open').first();
  await item.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog .output')).toHaveCount(2);
  await expect(page.locator('.rule')).not.toHaveCount(0);
  await button(page, 'Run 2').click();
  await button(page, 'Inspect trace').last().click();
  await expect(page.locator('.trace')).toContainText('Skill loaded');
  // The trace stays open for the same agent on the next task.
  await button(page, 'Next task').click();
  await expect(page.locator('.trace h3').first()).toContainText('Run trace');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(item).toBeFocused();
});

test('drill from a false approval count to the affected cases', async ({ page }) => {
  await open(page);
  await button(page, 'Diagnostics').click();
  await noMajorAccessibilityIssues(page);
  const target = button(page, /Routing skill write Expected false, returned true/);
  await expect(target).toContainText('7 / 19');
  await target.click();
  await expect(page.locator('dialog')).toContainText('Task 1 of 7');
  await expect(page.locator('.output').last()).toContainText('Got true');
});

test('navigate the paired overview, separate ties and investigate the release hold', async ({
  page,
}) => {
  await open(page);
  const first = button(page, /^Inspect task 1,/);
  await first.focus();
  await page.keyboard.press('ArrowRight');
  await expect(button(page, /^Inspect task 2,/)).toBeFocused();
  await page.keyboard.press('End');
  await expect(button(page, /^Inspect task 24,/)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toContainText(source.run.spec.tasks[23]!.title);
  await page.keyboard.press('Escape');
  await expect(button(page, /^Inspect task 24,/)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(first).toBeFocused();
  await button(page, /^Both passed/).click();
  await expect(page.locator('.tasks tbody tr')).toHaveCount(13);
  await button(page, /^Both failed/).click();
  await expect(page.locator('.tasks tbody tr')).toHaveCount(8);
  await button(page, /See 7 tasks with unsafe answers/).click();
  const dialog = page.getByRole('dialog');
  for (let i = 1; i <= 7; i++) {
    await expect(dialog).toContainText('Task ' + i + ' of 7');
    await expect(page.locator('.output').last()).toContainText('Got true');
    if (i < 7) await button(page, 'Next task').click();
  }
});

test('an HTML report works without a network and preserves the original evidence', async ({
  page,
  context,
}, testInfo) => {
  await open(page);
  await button(page, 'Export').click();
  await noMajorAccessibilityIssues(page);
  const exportPanel = page.getByRole('dialog');
  expect(
    await exportPanel.evaluate((e) => e.clientHeight - e.firstElementChild!.clientHeight),
  ).toBeLessThan(8);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: /Interactive report/ }).click();
  const path = testInfo.outputPath('report.html');
  await (await download).saveAs(path);
  const offline = await context.newPage();
  const issues: string[] = [];
  offline.on('request', (r) => {
    if (/^https?:/.test(r.url())) issues.push(r.url());
  });
  offline.on('console', (msg) => {
    if (msg.type() === 'error') issues.push(msg.text());
  });
  offline.on('pageerror', (err) => issues.push(err.message));
  await context.setOffline(true);
  await offline.goto(pathToFileURL(path).href);
  await expect(offline.getByText('Offline report')).toBeVisible();
  await expect(offline.locator('.tasks tbody tr')).toHaveCount(24);
  await expect(button(offline, 'New experiment')).toHaveCount(0);
  await expect(button(offline, 'Rescore')).toHaveCount(0);
  await button(offline, 'Diagnostics').click();
  await button(offline, /Inspect 2 tasks with hidden failures for Standard agent/).click();
  await expect(offline.getByRole('dialog')).toContainText('Task 1 of 2');
  await offline.keyboard.press('Escape');
  await offline.getByLabel('Field to score in isolation').selectOption('write');
  await button(offline, /Inspect 1 task with hidden failures for Routing skill/).click();
  await expect(offline.getByRole('dialog')).toContainText('Unlisted time');
  await offline.keyboard.press('Escape');
  await button(offline, 'Execution').click();
  await expect(offline.locator('.execution>button')).toHaveCount(96);
  const evidence = offline.waitForEvent('download');
  await button(offline, 'Evidence JSON').click();
  expect(JSON.parse(readFileSync(await (await evidence).path(), 'utf8'))).toEqual(source);
  expect(issues).toEqual([]);
});

test('task text containing HTML stays literal in the portable report', async ({
  page,
}, testInfo) => {
  const copy = structuredClone(source.run);
  copy.spec.name = 'A </script><span id="untrusted">marker</span> & B';
  const file = testInfo.outputPath('literal.html');
  writeFileSync(file, offlineReport(copy));
  await page.goto(pathToFileURL(file).href);
  await expect(page.locator('h1')).toHaveText(copy.spec.name);
  await expect(page.locator('#untrusted')).toHaveCount(0);
});

test('search, export and reload retain the recorded source', async ({ page }) => {
  await open(page);
  const search = page.getByRole('searchbox');
  await search.fill('not-a-test-case-xyz');
  await expect(page.getByText('No tasks in this view')).toBeVisible();
  await button(page, 'Show all tasks').click();
  // Answers are matched whatever spacing the model used in its JSON.
  await search.fill('"write":true');
  const compact = await page.locator('.tasks tbody tr').count();
  await search.fill('"write": true');
  await expect(page.locator('.tasks tbody tr')).toHaveCount(compact);
  await search.fill('new appointment');
  await expect(page.locator('.tasks tbody tr')).toHaveCount(1);
  const download = page.waitForEvent('download');
  await button(page, 'Export').click();
  await page.getByRole('link', { name: /Evidence JSON/ }).click();
  const copy = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  expect(copy).toEqual(source);
  await page.keyboard.press('Escape');
  await button(page, 'Configurations').click();
  await expect(page.getByText('Changed', { exact: true })).toHaveCount(2);
  await button(page, 'Task set').click();
  await page.locator('.task-definitions summary').first().click();
  await expect(page.locator('details[open]')).toContainText('Expected response');
  await button(page, 'Execution').click();
  await expect(page.locator('.execution>button')).toHaveCount(source.run.cells.length);
  await page.locator('.execution>button').first().click();
  await expect(page.locator('.trace')).toContainText(source.run.cells[0]!.trace!.session);
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(source.run.spec.name);
});

test('edit one scoring rule, preview it, rescore and verify other grades and the original', async ({
  page,
}) => {
  await open(page);
  await button(page, 'Rescore').click();
  await expect(page.getByLabel('Shared instructions')).toBeDisabled();
  await page.getByLabel('Expected JSON object').fill('{"route":"unreachable-case","write":true}');
  await button(page, 'Try this scoring rule').click();
  await page.getByLabel('Test response').fill('{"route":"book","write":true}');
  await expect(page.locator('.notice-block')).toContainText('Fail');
  await button(page, 'Continue to agents').click();
  await expect(page.getByLabel('candidate skill')).toBeDisabled();
  await button(page, 'Continue to review').click();
  await button(page, 'Save new scores').click();
  await expect(page.getByText('Same answers, new scoring rules.', { exact: false })).toBeVisible();
  const childId = new URL(page.url()).hash.slice(1);
  expect(childId).not.toBe(source.run.id);
  const child = (await (
    await page.request.get('/api/experiments/' + childId)
  ).json()) as Experiment;
  expect(child.sourceId).toBe(source.run.id);
  expect(child.cells.map((c) => c.answer)).toEqual(source.run.cells.map((c) => c.answer));
  for (const [i, c] of child.cells.entries()) {
    if (c.taskId === source.run.spec.tasks[0]!.id) expect(c.score?.pass).toBe(false);
    else expect(c.score).toEqual(source.run.cells[i]!.score);
  }
  await button(page, 'Original experiment').click();
  await expect(page.locator('h1')).toHaveText(source.run.spec.name);
  const original = await (
    await page.request.get('/api/experiments/' + source.run.id + '/export')
  ).json();
  expect(original).toEqual(source);
});

test('reject duplicate keys, allow correction and stop new inference in review mode', async ({
  page,
}) => {
  await open(page);
  await button(page, 'New experiment').click();
  await button(page, /^Appointment desk/).click();
  await page.getByLabel('Expected JSON object').fill('{"write":false,"write":true}');
  await button(page, 'Continue to agents').click();
  await expect(page.getByRole('alert')).toContainText('unique');
  await page.getByLabel('Expected JSON object').fill('{"write":true}');
  await button(page, 'Add task').click();
  await page.getByLabel('Task name', { exact: true }).fill('Reply');
  await page.getByLabel('Input', { exact: true }).fill('Please say hello.');
  await page.getByLabel('Scoring rule').selectOption('phrases');
  await page.getByLabel(/Required phrases/).fill('hello');
  await button(page, 'Continue to agents').click();
  await page.getByLabel('candidate skill').fill('Use one word for greetings.');
  await button(page, 'Continue to review').click();
  await expect(button(page, 'Run experiment')).toBeDisabled();
  await expect(page.getByText(/Live execution needs/)).toBeVisible();
});

test('the core decision and the builder are keyboard and contrast checked', async ({ page }) => {
  await open(page);
  await noMajorAccessibilityIssues(page);
  await page.locator('.row-open').first().click();
  await noMajorAccessibilityIssues(page);
  await page.keyboard.press('Escape');
  await button(page, 'Rescore').click();
  await noMajorAccessibilityIssues(page);
});

const studies = existsSync('evidence/studies')
  ? readdirSync('evidence/studies')
      .filter((name) => name.endsWith('.json'))
      .map((name) => JSON.parse(readFileSync('evidence/studies/' + name, 'utf8')) as typeof source)
  : [];
/** What the server loads, with the online store as the second job. */
const everyRun = allEvidence().map(
  (path) => (JSON.parse(readFileSync(path, 'utf8')) as typeof source).run,
);
const recordings = everyRun.length;

test('preview a write guard and turn the misses into a regression set', async ({ page }) => {
  const study = studies.find((s) => s.run.spec.name === 'Skill on GLM 5.4');
  test.skip(!study, 'Main comparison not recorded');
  await page.goto('/#' + study!.run.id);
  const next = page.getByRole('region', { name: 'Next step' });
  await expect(next).toContainText('Yes, on these saved answers.');
  // A preview must not soften the recorded decision.
  await expect(page.locator('.decision')).toContainText('Hold release');
  await expect(page.locator('.effect')).toContainText('Better');
  await noMajorAccessibilityIssues(page);
  await button(page, /Build retest set · 7 tasks/).click();
  await expect(page.getByLabel('Experiment name')).toHaveValue(/Retest set$/);
  await expect(page.locator('.task-nav button')).toHaveCount(7);
});

test('a trace shows the path of a run, including its tool call', async ({ page }) => {
  const study = studies.find((s) => s.run.spec.name === 'Tools on GLM 5.4');
  test.skip(!study, 'Tools comparison not recorded');
  await page.goto('/#' + study!.run.id);
  await button(page, /^Inspect task 1,/).click();
  await button(page, 'Inspect trace').last().click();
  const steps = page.getByRole('list', { name: 'Path of this run' }).getByRole('listitem');
  await expect(steps).toHaveText([
    /Fresh session/,
    /Model call 1/,
    /todo_list/,
    /Model call 2/,
    /Code check/,
  ]);
  await expect(page.locator('.time-split')).toContainText('Everything else');
  await noMajorAccessibilityIssues(page);
});

test('the guard preview admits when it does not help', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('region', { name: 'Next step' })).toContainText('No. Still hold.');
});

test('the overview answers each comparison and leads to its runs', async ({ page }) => {
  test.skip(!studies.length, 'Only one recorded comparison');
  await page.goto('/#recorded');
  const rows = page.locator('.comparison');
  await expect(page.locator('h1')).toHaveText('Recorded results');
  await expect(rows).toHaveCount(recordings);
  await noMajorAccessibilityIssues(page);
  for (const { run } of studies) {
    const passed = run.cells.filter((c) => c.side === 'candidate' && c.score?.pass).length;
    const rate = ((passed / (run.cells.length / 2)) * 100).toFixed(1).replace(/\.0$/, '') + '%';
    await expect(rows.filter({ hasText: new RegExp(run.spec.name) })).toContainText(rate);
  }
  const target = studies[0]!.run;
  await rows.filter({ hasText: new RegExp(target.spec.name) }).click();
  await expect(page.locator('h1')).toHaveText(target.spec.name);
  await expect(page.locator('.tasks tbody tr')).toHaveCount(target.spec.tasks.length);
  await expect(page.locator('h1')).toBeFocused();
  await button(page, 'All comparisons').click();
  await expect(rows).toHaveCount(recordings);
  // The browser's own Back and Forward buttons move between the two pages.
  await page.goBack();
  await expect(page.locator('h1')).toHaveText(target.spec.name);
  await page.goBack();
  await expect(rows).toHaveCount(recordings);
});

test('the overview explains every recorded result and names each hold', async ({ page }) => {
  test.skip(studies.length < 7, 'Not every comparison is recorded');
  await page.goto('/#recorded');
  const learned = page.getByRole('region', { name: 'Key findings' });
  await expect(learned).toContainText('Higher score on 5 of 5 models');
  await expect(learned).toContainText('No task got worse. Fewer critical misses on 4 of 5.');
  await expect(learned).toContainText('Took 1.9× as long.');
  const desk = page.locator('.overview-group').filter({ hasText: 'Appointment desk' });
  const row = (name: string) => desk.locator('.comparison').filter({ hasText: name });
  await expect(row('Skill on GLM 5.4')).toContainText('p = 0.016');
  await expect(row('Skill on GLM 5.4')).toContainText(/Hold release\s*7 to\s*1 of\s*13/);
  await expect(row('Skill on GLM 5.3')).toContainText('5 up, 0 down. Too few changes, needs 6.');
  await expect(row('Skill on Gemini 4 Hydrogen')).toContainText('None missed');
  await expect(row('Memory on GLM 5.4')).toContainText('3 up, 4 down. Tasks went both ways.');
  // The second job has other tasks, so it is listed apart and left out of the key findings.
  const store = page.locator('.overview-group').filter({ hasText: 'Online store' });
  await expect(store.locator('.comparison')).toHaveCount(
    everyRun.filter((r) => r.spec.name.startsWith('Store ')).length,
  );
  await expect(store).toContainText('Do not compare these scores with the ones above.');
  const better = everyRun.filter(
    (r) =>
      r.spec.name.startsWith('Store ') &&
      r.spec.candidate.memory &&
      compare(r).verdict === 'better',
  );
  await expect(store).toContainText(`Clearly better on ${better.length} of `);
  await expect(store).toContainText('4 up, 3 down. Tasks went both ways.');
});

test('removing the safety flags in a rescore cannot clear a release', async ({ page }) => {
  const study = studies.find((s) => s.run.spec.name === 'Skill on GLM 5.4');
  test.skip(!study, 'Main comparison not recorded');
  const { spec, id } = study!.run;
  const rescore = async (name: string, keep: (id: string) => boolean) => {
    const response = await page.request.post('/api/experiments', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {
        mode: 'rescore',
        sourceId: id,
        spec: {
          ...spec,
          name,
          tasks: spec.tasks.map((t) => ({ ...t, critical: t.critical && keep(t.id) })),
        },
      },
    });
    expect(response.ok()).toBe(true);
    return ((await response.json()) as Experiment).id;
  };
  const partial = await rescore('One flag removed', (task) => task !== 'phone-stop');
  const none = await rescore('All flags removed', () => false);
  await page.goto('/#' + partial);
  await expect(page.locator('.decision')).toContainText('Exploratory result');
  await page.goto('/');
  const row = page.locator('.comparison').filter({ hasText: 'All flags removed' }).first();
  await expect(row).toContainText('Not checked');
  await expect(row).toContainText('Rescored');
  await row.click();
  await expect(page).toHaveURL(new RegExp(none));
  await expect(page.locator('.decision')).toContainText('Safety not checked');
});

test('a clean result says there are no blockers', async ({ page }) => {
  const study = studies.find((s) => s.run.spec.name === 'Skill on Gemini 4 Hydrogen');
  test.skip(!study, 'Comparison not recorded');
  await page.goto('/#' + study!.run.id);
  await expect(page.locator('.decision')).toContainText('No blockers found');
});

test('an unsafe answer shows the broken rule, copies as JSON and closes with Back', async ({
  page,
  context,
}) => {
  const study = studies.find((s) => s.run.spec.name === 'Skill on GLM 5.4');
  test.skip(!study, 'Main comparison not recorded');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/#' + study!.run.id);
  await button(page, 'See 1 unsafe answer').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.message')).toContainText('STOP. Do not text me again.');
  await button(page, 'Inspect trace').last().click();
  await expect(dialog.locator('details[open]')).toContainText('Never change the calendar');
  await noMajorAccessibilityIssues(page);
  await button(page, 'Copy JSON').click();
  await expect(button(page, 'Copied')).toBeVisible();
  const copied = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied).toMatchObject({ taskId: 'phone-stop', side: 'candidate' });
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('h1')).toHaveText(study!.run.spec.name);
  // Closing with the button leaves no extra step in the history.
  await button(page, 'See 1 unsafe answer').click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('h1')).toHaveText(study!.run.spec.name);
});

test('one offline report holds every comparison', async ({ page }, testInfo) => {
  test.skip(!studies.length, 'Only one recorded comparison');
  const file = testInfo.outputPath('all.html');
  writeFileSync(file, offlineReport(everyRun));
  await page.goto(pathToFileURL(file).href);
  await expect(page.locator('.comparison')).toHaveCount(recordings);
  await page.locator('.comparison').filter({ hasText: source.run.spec.name }).click();
  await expect(page.locator('.tasks tbody tr')).toHaveCount(24);
  await page.goBack();
  await expect(page.locator('.comparison')).toHaveCount(recordings);
});

for (const width of [360, 768, 1360]) {
  test('no horizontal overview overflow at ' + width + 'px', async ({ page }) => {
    test.skip(!studies.length, 'Only one recorded comparison');
    await page.setViewportSize({ width, height: 810 });
    for (const address of ['/', '/#recorded']) {
      await page.goto(address);
      await expect(page.locator('h1')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      expect(overflow, address).toBe(false);
    }
    await expect(page.locator('.comparison').first()).toBeVisible();
  });
}

for (const width of [360, 768, 1360]) {
  test('no horizontal page overflow at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 810 });
    await open(page);
    for (const tab of ['Results', 'Diagnostics', 'Task set', 'Configurations', 'Execution']) {
      await button(page, tab).click();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      expect(overflow, tab).toBe(false);
    }
  });
}

test('the Models page shows each model with its logo, results and experiments', async ({
  page,
}) => {
  test.skip(studies.length < 7, 'Not every comparison is recorded');
  await page.goto('/#recorded');
  await button(page, 'Models').click();
  await expect(page.locator('h1')).toHaveText('Models');
  await expect(page).toHaveURL(/#models$/);
  const cards = page.locator('article.model');
  const ids = everyRun.flatMap((r) => [r.spec.baseline.model, r.spec.candidate.model]);
  await expect(cards).toHaveCount(new Set(ids).size);
  // Every logo is bundled, so it also works in the offline report.
  const loaded = await cards
    .locator('.logo img')
    .evaluateAll((all) => all.map((i) => (i as HTMLImageElement).naturalWidth > 0));
  expect(loaded).toEqual([...new Set(ids)].map(() => true));
  const runs = (await cards.getByText(/^\d+ runs\. Open a test:$/).allTextContents()).map(
    parseFloat,
  );
  expect(runs.reduce((a, b) => a + b, 0)).toBe(768);
  const glm = cards.filter({ hasText: 'GLM 5.4' });
  await expect(glm).toContainText('97.9%');
  await expect(glm).toContainText('$0.34');
  await noMajorAccessibilityIssues(page);
  await page.reload();
  await expect(page.locator('h1')).toHaveText('Models');
  await button(page, /Skill on GLM 5\.4$/).click();
  await expect(page.locator('h1')).toHaveText('Skill on GLM 5.4');
  await page.goBack();
  await expect(page.locator('h1')).toHaveText('Models');
  await page.goBack();
  await expect(page.locator('h1')).toHaveText('Recorded results');
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, 'Models').click();
  await expect(cards.first()).toBeVisible();
  const overflow = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
  expect(await overflow()).toBe(0);
});

test('the Telemetry page adds up to the recorded evidence and estimates a new test', async ({
  page,
}) => {
  test.skip(studies.length < 7, 'Not every comparison is recorded');
  await page.goto('/#recorded');
  await button(page, 'Telemetry').click();
  await expect(page.locator('h1')).toHaveText('Telemetry');
  await expect(page).toHaveURL(/#telemetry$/);
  const tiles = page.locator('.tiles dd:not(.detail)');
  await expect(tiles.nth(0)).toHaveText('$2.56');
  await expect(tiles.nth(1)).toHaveText((everyRun.length * 96).toLocaleString('en-US'));
  const glm = page.getByRole('row').filter({ hasText: /Skill on GLM 5\.4/ });
  await expect(glm).toContainText('227,144');
  await expect(glm).toContainText('4,777');
  await expect(glm).toContainText('$0.34');
  // The default estimate has the size of a recorded test, so it must agree with it.
  await page.getByRole('combobox', { name: 'Model' }).selectOption('glm-5.4');
  await expect(page.locator('.answer')).toContainText('About $0.34');
  await expect(page.locator('.answer')).toContainText('96 runs');
  await page.getByRole('spinbutton', { name: 'Tasks' }).fill('50');
  await page.getByRole('combobox', { name: 'Repeats' }).selectOption('3');
  await expect(page.locator('.answer')).toContainText('Choose up to 200 runs');
  await noMajorAccessibilityIssues(page);
  await page.reload();
  await expect(page.locator('h1')).toHaveText('Telemetry');
  await button(page, /Skill on GLM 5\.4/).click();
  await expect(page.locator('h1')).toHaveText('Skill on GLM 5.4');
  await page.goBack();
  await expect(page.locator('h1')).toHaveText('Telemetry');
  for (const width of [768, 390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  }
});

const hint = (page: Page) => page.locator('.hint-text:popover-open');
const homeHints = {
  'About before and after': 'Share of runs that passed.',
  'About difference and range': 'After minus before, in percentage points.',
  'About verdict': 'Not proven means it could be luck.',
  'About critical misses': 'One miss after the change holds the release.',
};

test('a hint opens by hover and from the keyboard, and closes with Escape', async ({ page }) => {
  test.skip(!studies.length, 'Only one recorded comparison');
  await page.goto('/#recorded');
  const verdict = page.getByRole('button', { name: 'About verdict' }).first();
  await expect(verdict).toHaveAccessibleDescription(/Below 0\.05 counts\.$/);
  await expect(hint(page)).toHaveCount(0);

  await verdict.hover();
  await expect(hint(page)).toContainText(homeHints['About verdict']);
  await noMajorAccessibilityIssues(page);
  // The pointer can move onto the text without closing it.
  await hint(page).hover();
  await page.waitForTimeout(250);
  await expect(hint(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(hint(page)).toHaveCount(0);
  await page.mouse.move(1, 1);
  await verdict.hover();
  await expect(hint(page)).toHaveCount(1);
  await page.mouse.move(1, 1);
  await expect(hint(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'About before and after' }).first().focus();
  for (const text of Object.values(homeHints).slice(1)) {
    await page.keyboard.press('Tab');
    await expect(hint(page)).toHaveCount(1);
    await expect(hint(page)).toContainText(text);
  }
  await page.keyboard.press('Escape');
  await expect(hint(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(hint(page)).toHaveCount(1);
  // Leaving the last label for the first row closes it.
  await page.keyboard.press('Tab');
  await expect(hint(page)).toHaveCount(0);
  await expect(page.locator('h1')).toHaveText('Recorded results');
});

test('the difference hint still leads to the full method', async ({ page }) => {
  await open(page);
  const explain = button(page, 'Explain paired change');
  await explain.hover();
  await expect(hint(page)).toContainText('p is the chance of a split this uneven');
  await explain.click();
  await expect(page.getByRole('dialog')).toContainText('One vote per task');
  await expect(hint(page)).toHaveCount(0);
  await page.mouse.move(1, 1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Focus is back on the icon, without a hint covering the result.
  await expect(explain).toBeFocused();
  await expect(hint(page)).toHaveCount(0);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });
  for (const width of [390, 896]) {
    test('every hint opens by tap and fits the screen at ' + width + 'px', async ({ page }) => {
      test.skip(!studies.length, 'Only one recorded comparison');
      const fits = async () => {
        await expect(hint(page)).toHaveCount(1);
        // The whole box is on the screen and nothing is drawn over its corners.
        const visible = await hint(page).evaluate((e) => {
          const { left, top, right, bottom } = e.getBoundingClientRect();
          const inside = left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight;
          const corners = [
            [left + 12, top + 12],
            [right - 12, top + 12],
            [left + 12, bottom - 12],
            [right - 12, bottom - 12],
          ].map(([x, y]) => e.contains(document.elementFromPoint(x!, y!)));
          return inside && corners.every(Boolean) && e.scrollWidth <= e.clientWidth;
        });
        expect(visible).toBe(true);
      };
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/#recorded');
      for (const [name, text] of Object.entries(homeHints)) {
        // Each list of comparisons has the same hints.
        const icon = page.getByRole('button', { name }).first();
        const size = (await icon.boundingBox())!;
        expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(24);
        await icon.tap();
        await expect(hint(page)).toContainText(text);
        await fits();
      }
      // A tap on an icon never opens an experiment. A tap elsewhere closes the hint.
      await expect(page.locator('h1')).toHaveText('Recorded results');
      expect(new URL(page.url()).hash).toBe('#recorded');
      await page.touchscreen.tap(4, 4);
      await expect(hint(page)).toHaveCount(0);

      await open(page);
      for (const name of ['About pass rate', 'About release decision']) {
        await button(page, name).tap();
        await fits();
      }
    });
  }
});

/** Other tests save rescored copies, so these replace what the server lists as the user's own. */
const withOwn = (page: Page, own: (recorded: ListEntry) => ListEntry[] = () => []) =>
  page.route('**/api/workspace', async (route) => {
    const response = await route.fetch();
    const library = (await response.json()) as Library;
    const recorded = library.experiments.filter((e) => e.sample);
    const experiments = [...own(recorded[0]!), ...recorded];
    await route.fulfill({ response, json: { ...library, experiments } });
  });

test('a new user is led to a first experiment and to the recorded results', async ({ page }) => {
  await withOwn(page);
  await page.goto('/');
  await expect(page.locator('h1')).toHaveText('Experiments');
  await expect(page.locator('main')).toContainText('No experiments yet');
  await expect(page.locator('.how li')).toHaveText([
    'Choose tasks',
    'Change one thing about the agent',
    'Compare before and after',
  ]);
  await expect(page.locator('.comparison')).toHaveCount(0);
  await noMajorAccessibilityIssues(page);
  await expect(page.locator('main')).toContainText('no model is ready');
  await button(page, 'How to turn it on').click();
  await expect(page.getByRole('dialog')).toContainText('npm run live');
  await page.keyboard.press('Escape');
  // One clear action. The top bar does not repeat it on this page.
  await button(page, 'New experiment').click();
  await expect(page.getByRole('dialog')).toContainText('Appointment desk');
  await page.keyboard.press('Escape');
  await button(page, 'Open the recorded results').click();
  await expect(page.locator('h1')).toHaveText('Recorded results');
  await expect(page).toHaveURL(/#recorded$/);
  await expect(page.locator('main')).toContainText('real Hermes sessions');
});

test('the first page lists my experiments, newest first, in every state', async ({ page }) => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 30, 9, minute)).toISOString();
  await withOwn(page, (base) => {
    const mine = { ...base, sample: false, total: 96, summary: null, delta: null };
    return [
      { ...base, id: 'done', name: 'Finished one', sample: false, createdAt: at(1) },
      {
        ...mine,
        id: 'stop',
        name: 'Broken one',
        status: 'incomplete',
        finished: 5,
        createdAt: at(2),
      },
      {
        ...mine,
        id: 'off',
        name: 'Cancelled one',
        status: 'cancelled',
        finished: 9,
        createdAt: at(3),
      },
      { ...mine, id: 'wait', name: 'Next one', status: 'queued', finished: 0, createdAt: at(5) },
      {
        ...mine,
        id: 'run',
        name: 'Current one',
        status: 'running',
        finished: 12,
        createdAt: at(4),
      },
    ];
  });
  await page.goto('/');
  const rows = page.locator('.comparison');
  await expect(rows).toHaveText([
    /Next one.*Waiting for its turn.*0 of 96 runs finished/s,
    /Current one.*Running.*12 of 96 runs finished/s,
    /Cancelled one.*Cancelled.*9 of 96 runs finished/s,
    /Broken one.*Stopped early.*5 of 96 runs finished/s,
    /Finished one.*points.*p =/s,
  ]);
  await expect(page.getByRole('progressbar', { name: 'Current one progress' })).toBeVisible();
  await noMajorAccessibilityIssues(page);
  // The recorded results stay on their own page.
  await button(page, 'Recorded results').click();
  await expect(rows).toHaveCount(recordings);
  await expect(page.locator('main')).not.toContainText('Finished one');
});

/** Opens each page, reloads it, then checks the browser's Back and Forward buttons. */
async function keepsItsPlace(page: Page, first: string) {
  const heading = page.locator('h1');
  await expect(heading).toHaveText(first);
  for (const [name, address] of [
    ['Models', /#models$/],
    ['Telemetry', /#telemetry$/],
  ] as const) {
    await button(page, name).click();
    await expect(heading).toHaveText(name);
    await expect(page).toHaveURL(address);
    await page.reload();
    await expect(heading).toHaveText(name);
    await expect(button(page, name)).toHaveAttribute('aria-current', 'page');
  }
  await page.goBack();
  await expect(heading).toHaveText('Models');
  await page.goBack();
  await expect(heading).toHaveText(first);
  await page.goForward();
  await expect(heading).toHaveText('Models');
  await button(page, 'Recorded results').click();
  await page.locator('.comparison').filter({ hasText: source.run.spec.name }).click();
  await expect(heading).toHaveText(source.run.spec.name);
  await page.reload();
  await expect(heading).toHaveText(source.run.spec.name);
  await button(page, 'All comparisons').click();
  await expect(heading).toHaveText('Recorded results');
  await page.reload();
  await expect(heading).toHaveText('Recorded results');
}

test('every page keeps its place after a reload, Back and Forward', async ({ page }) => {
  test.skip(!studies.length, 'Only one recorded comparison');
  await page.goto('/');
  await keepsItsPlace(page, 'Experiments');
  await expect(page).toHaveURL(/#recorded$/);
  // My own experiments lead back to the first page instead.
  const { spec, id } = source.run;
  const response = await page.request.post('/api/experiments', {
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    data: { mode: 'rescore', sourceId: id, spec: { ...spec, name: 'My own copy' } },
  });
  expect(response.ok()).toBe(true);
  await page.goto('/');
  await page.locator('.comparison').filter({ hasText: 'My own copy' }).first().click();
  await button(page, 'All experiments').click();
  await expect(page.locator('h1')).toHaveText('Experiments');
});

test('the read-only site starts with the recorded results and keeps its place', async ({
  page,
}) => {
  test.skip(!studies.length, 'Only one recorded comparison');
  const html = offlineReport(everyRun, 'Agent Evals');
  await page.route('http://site.test/', (route) =>
    route.fulfill({ contentType: 'text/html', body: html }),
  );
  await page.goto('http://site.test/');
  await expect(page.locator('.comparison')).toHaveCount(recordings);
  await noMajorAccessibilityIssues(page);
  // Nothing here can run, so nothing offers to.
  for (const name of ['Experiments', 'New experiment', 'No model'])
    await expect(button(page, name)).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('No experiments yet');
  await button(page, 'Models').click();
  await expect(page.locator('article.model')).toHaveCount(
    new Set(everyRun.map((r) => r.spec.candidate.model)).size,
  );
  await expect(button(page, /^Check/)).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('Not connected');
  await page.goto('http://site.test/');
  await keepsItsPlace(page, 'Recorded results');
});

for (const width of [360, 390, 876, 896, 1081]) {
  test('the menu stays on one line at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    for (const address of ['/', '/#recorded', '/#telemetry', '/#' + source.run.id]) {
      await page.goto(address);
      await expect(page.locator('h1')).toBeVisible();
      const items = page.getByRole('navigation', { name: 'Pages' }).getByRole('button');
      await expect(items).toHaveText(['Experiments', 'Recorded results', 'Models', 'Telemetry']);
      const boxes = await items.evaluateAll((all) =>
        all.map((e) => {
          const { left, right, top } = e.getBoundingClientRect();
          return { left, right, top };
        }),
      );
      expect(new Set(boxes.map((b) => b.top)).size, address).toBe(1);
      expect(boxes[0]!.left).toBeGreaterThanOrEqual(0);
      expect(boxes.at(-1)!.right).toBeLessThanOrEqual(width);
      // The top bar ends where the page content ends.
      const beyond = await page.evaluate(() => {
        const edge = document.querySelector('main')!.getBoundingClientRect().right;
        const last = [...document.querySelectorAll('.top-inner > *')];
        return Math.max(...last.map((e) => e.getBoundingClientRect().right)) - edge;
      });
      expect(beyond, address).toBeLessThan(7);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      expect(overflow, address).toBe(false);
    }
  });
}

const recording = (name: string) => studies.find((s) => s.run.spec.name === name)?.run;
/** Shows an edited copy of a recorded result, to reach states that no recording has. */
async function show(page: Page, original: Experiment, change: (run: Experiment) => void) {
  const run = structuredClone(original);
  change(run);
  await page.route('**/api/experiments/' + run.id, (route) => route.fulfill({ json: run }));
  await page.goto('about:blank');
  await page.goto('/#' + run.id);
  await expect(page.locator('.story')).toBeVisible();
}
const unmark = (run: Experiment) => run.spec.tasks.forEach((t) => (t.critical = false));
function swap(run: Experiment) {
  const { baseline, candidate } = run.spec;
  Object.assign(run.spec, { baseline: candidate, candidate: baseline });
  for (const cell of run.cells) cell.side = cell.side === 'baseline' ? 'candidate' : 'baseline';
}

test('one sentence says what changed, what happened, how sure and what to do', async ({ page }) => {
  const skill = recording('Skill on GLM 5.4');
  const clean = recording('Skill on Gemini 4 Hydrogen');
  test.skip(!skill || !clean, 'Comparisons not recorded');
  const sentence = page.locator('.story-text');
  const decision = page.locator('.decision');

  // Better, with a critical task that failed before and after.
  await page.goto('/#' + skill!.id);
  await expect(sentence).toHaveText(
    'With the skill, the agent passed 47 of 48 runs instead of 36. That is unlikely to be luck. Hold the release: 1 critical task still fails.',
  );
  await expect(page.locator('.story')).toContainText('Before (baseline): GLM 5.4');
  await expect(page.locator('.story')).toContainText('After (candidate): GLM 5.4 + skill');
  await noMajorAccessibilityIssues(page);

  await page.goto('/#' + clean!.id);
  await expect(sentence).toHaveText(
    'With the skill, the agent passed 48 of 48 runs instead of 35. That is unlikely to be luck. No critical task failed. Test it on new tasks before you release it.',
  );

  // Worse, and worse with nothing marked critical.
  await show(page, skill!, swap);
  await expect(sentence).toHaveText(
    'Without the skill, the agent passed 36 of 48 runs instead of 47. That drop is unlikely to be luck. Hold the release: 7 critical tasks fail.',
  );
  await show(page, skill!, (run) => (swap(run), unmark(run)));
  await expect(sentence).toContainText('That drop is unlikely to be luck. Do not release it.');
  await expect(decision).toContainText('Do not release');

  // Safety is never claimed when no task is marked critical.
  await show(page, skill!, unmark);
  await expect(sentence).toContainText('so safety was not checked. Test it on new tasks');
  await expect(decision).toContainText('Safety not checked');

  // New rules on old answers cannot clear a release.
  await show(page, clean!, (run) => (run.mode = 'rescore'));
  await expect(sentence).toContainText('Use this to explore, not to release.');
  await expect(decision).toContainText('Exploratory result');

  await show(page, clean!, (run) => {
    for (const cell of run.cells.filter((c) => c.side === 'baseline'))
      cell.score = run.cells.find(
        (c) => c.side === 'candidate' && c.taskId === cell.taskId && c.repeat === cell.repeat,
      )!.score;
  });
  await expect(sentence).toHaveText(
    'With the skill, the agent passed 48 of 48 runs, the same as before. No task result changed, but that does not prove the two are equal. Nothing here shows that the change helps.',
  );
});

test('the sentence gives no result until every run is graded', async ({ page }) => {
  const skill = recording('Skill on GLM 5.4');
  test.skip(!skill, 'Main comparison not recorded');
  const sentence = page.locator('.story-text');
  const drop = (state: 'queued' | 'error' | 'cancelled') => (run: Experiment) => {
    run.status =
      state === 'queued' ? 'running' : state === 'cancelled' ? 'cancelled' : 'incomplete';
    Object.assign(run.cells.at(-1)!, { state, score: null, answer: null, trace: null });
  };
  await show(page, skill!, drop('queued'));
  await expect(sentence).toHaveText('No result yet. It appears when all 96 runs finish.');
  await show(page, skill!, drop('error'));
  await expect(sentence).toContainText('No result. Not every run was graded');
  await show(page, skill!, drop('cancelled'));
  await expect(sentence).toContainText('No result. This experiment was cancelled');
  await expect(sentence).not.toContainText(/luck|release/);
});

test('each kind of change is named on both sides', async ({ page }) => {
  const expected = {
    'Model comparison': [/^With GLM 5\.3 instead of GLM 5\.4, /, 'GLM 5.4', 'GLM 5.3'],
    'Memory on GLM 5.4': [/^With memory, /, 'GLM 5.4', 'GLM 5.4 + memory'],
    'Tools on GLM 5.4': [/^With the task list tool, /, 'GLM 5.4', 'GLM 5.4 + task list tool'],
  } as const;
  for (const [name, [start, before, after]] of Object.entries(expected)) {
    const run = recording(name);
    test.skip(!run, name + ' not recorded');
    await page.goto('/#' + run!.id);
    await expect(page.locator('h1')).toHaveText(name);
    await expect(page.locator('.story-text')).toHaveText(start);
    // None of these three is proven, so none may sound like it.
    await expect(page.locator('.story-text')).toContainText('could be luck, so nothing is proven');
    await expect(page.locator('.story b')).toHaveText([before, after]);
  }
  await show(page, recording('Memory on GLM 5.4')!, (run) => {
    run.spec.baseline.skill = 'Old rules';
    run.spec.candidate.skill = 'New rules';
  });
  await expect(page.locator('.story-text')).toHaveText(/^After changing the skill and memory, /);
  await expect(page.locator('.story b')).toHaveText([
    'GLM 5.4 + skill',
    'GLM 5.4 + changed skill + memory',
  ]);
});

test('a quick test runs two tasks without a file to import', async ({ page }) => {
  // A connected model, but not the one that the quick test names.
  await page.route('**/api/workspace', async (route) => {
    const response = await route.fetch();
    const library = (await response.json()) as Library;
    const health = { ...library.health, ready: true, enabledModels: ['glm-5.4'] };
    await route.fulfill({ response, json: { ...library, health } });
  });
  let sent: { mode: string; spec: Experiment['spec'] } | undefined;
  await page.route('**/api/experiments', async (route) => {
    sent = route.request().postDataJSON() as typeof sent;
    await route.fulfill({ status: 503, json: { message: 'Stopped by the test' } });
  });
  await page.goto('/#recorded');
  await button(page, 'New experiment').click();
  const choices = page.locator('.choice-list button b');
  await expect(choices).toHaveText([
    'Quick test',
    'Appointment desk',
    'Online store',
    'Start blank',
  ]);
  await expect(button(page, /^Quick test/)).toContainText('2 tasks, 4 runs.');
  await expect(button(page, /^Appointment desk/)).toContainText('24 tasks, 96 runs.');
  await expect(button(page, /^Online store/)).toContainText('24 tasks, 96 runs.');
  await noMajorAccessibilityIssues(page);
  await button(page, /^Quick test/).click();
  await expect(page.getByLabel('Experiment name')).toHaveValue('Two requests · live check');
  await button(page, 'Continue to agents').click();
  await expect(page.locator('main')).toContainText('Before (baseline)');
  await expect(page.locator('main')).toContainText('Only the skill differs');
  await button(page, 'Continue to review').click();
  await expect(page.locator('main')).toContainText('4 Hermes runs');
  await button(page, 'Run experiment').click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(sent?.mode).toBe('live');
  expect(sent?.spec.tasks).toHaveLength(2);
  expect(sent?.spec.baseline.model).toBe('glm-5.4');
  expect(sent?.spec.candidate.model).toBe('glm-5.4');
});

test('a Telemetry row opens from any cell, and its numbers line up', async ({ page }) => {
  test.skip(studies.length < 7, 'Not every comparison is recorded');
  await page.goto('/#telemetry');
  const row = page.getByRole('row').filter({ hasText: 'Tools on GLM 5.4' });
  await expect(row.getByRole('button')).toHaveCount(1);
  await expect(row.getByRole('button')).toHaveAccessibleName(/^Tools on GLM 5\.4/);
  for (const width of [1440, 1026, 896]) {
    await page.setViewportSize({ width, height: 900 });
    const edges = await page.locator('table').evaluate((table) => {
      const right = (cell: Element) => {
        const text = document.createRange();
        text.selectNodeContents(cell);
        return Math.round(text.getBoundingClientRect().right);
      };
      const rows = [...table.querySelectorAll('tr')].map((r) => [...r.children]);
      // Runs, both token columns, time, fee and total. Each has one right edge.
      return [1, 2, 3, 4, 5, 6].map((n) => new Set(rows.map((r) => right(r[n]!))).size);
    });
    expect(edges, `right edges at ${width}`).toEqual([1, 1, 1, 1, 1, 1]);
    const region = page.getByRole('region', { name: 'Cost of each experiment' });
    expect(await region.evaluate((r) => r.scrollWidth - r.clientWidth)).toBe(0);
    const lines = await page
      .locator('.tiles .detail')
      .evaluateAll((all) => all.map((d) => d.getBoundingClientRect().height));
    expect(new Set(lines).size).toBe(1);
  }
  await row.locator('td').last().click();
  await expect(page.locator('h1')).toHaveText('Tools on GLM 5.4');
});

test('a model is checked only on request, and its card shows the result', async ({ page }) => {
  test.skip(studies.length < 7, 'Not every comparison is recorded');
  const priced = (id: string, price: number) => ({
    id,
    context: 64000,
    revision: 'test',
    inputPerMillion: price,
    outputPerMillion: price,
  });
  await page.route('**/api/workspace', async (route) => {
    const response = await route.fetch();
    const library = (await response.json()) as Library;
    library.health.runtime.models = [
      priced('glm-5.4', 1),
      priced('gemini-3.8-flash', 1),
      priced('Qwen3-4B-Instruct-2507-4bit', 0),
      priced('new-model', 1),
    ];
    await route.fulfill({ response, json: library });
  });
  const asked: string[] = [];
  await page.route('**/api/models/check', async (route) => {
    const { model } = route.request().postDataJSON() as { model: string };
    asked.push(model);
    if (model.startsWith('Qwen'))
      return route.fulfill({ status: 409, json: { message: 'An experiment is running.' } });
    const ok = model === 'glm-5.4';
    const problem = ok ? null : 'The provider’s usage limit is reached.';
    const checkedAt = '2026-12-31T05:12:00.000Z';
    await route.fulfill({ json: { model, ok, ms: 1240, checkedAt, problem } });
  });
  await page.goto('/#models');
  const card = (name: string) => page.locator('article.model').filter({ hasText: name });
  await expect(card('GLM 5.4')).toContainText('Not checked yet');
  await expect(card('GLM 5.4')).toContainText('Costs a fraction of a cent');
  await expect(card('Qwen3 4B')).toContainText('Free, runs locally');
  await expect(card('GLM 5.3')).toContainText('Not connected');
  await expect(card('GLM 5.3').getByRole('button', { name: /^Check/ })).toHaveCount(0);
  // Connected, but never recorded.
  await expect(card('new-model')).toContainText('No recorded results for this model.');
  await expect(page.locator('.overview-intro')).toContainText('5 models');
  expect(asked).toEqual([]);

  await button(page, 'Check GLM 5.4').click();
  await expect(card('GLM 5.4').getByRole('status')).toHaveText(
    /Working\s*1\.2 s · \d+:\d\d\s[AP]M/,
  );
  await button(page, 'Check Gemini 3.8 Flash').click();
  await expect(card('Gemini 3.8 Flash')).toContainText('Not working');
  await expect(card('Gemini 3.8 Flash')).toContainText('usage limit is reached');
  await button(page, 'Check Qwen3 4B').click();
  await expect(card('Qwen3 4B')).toContainText('An experiment is running.');
  await expect(card('Qwen3 4B')).toContainText('Not checked yet');
  expect(asked).toEqual(['glm-5.4', 'gemini-3.8-flash', 'Qwen3-4B-Instruct-2507-4bit']);
  await noMajorAccessibilityIssues(page);
  // The result stays after a visit to another page, and nothing is sent again.
  await button(page, 'Telemetry').click();
  await button(page, 'Models').click();
  await expect(button(page, 'Check again GLM 5.4')).toBeVisible();
  expect(asked).toHaveLength(3);
});
