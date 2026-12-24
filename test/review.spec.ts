import { test, expect, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import type { Experiment } from '../src/shared/contract.js';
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
  await expect(button(page, 'Review mode')).toBeVisible();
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
  await button(page, /^All /).click();
  const item = page.locator('.row-open').first();
  await item.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog .output')).toHaveCount(2);
  await expect(page.locator('.rule')).not.toHaveCount(0);
  await button(page, 'Run 2').click();
  await button(page, 'Inspect trace').last().click();
  await expect(page.locator('.trace')).toContainText('Skill loaded');
  await button(page, 'Next task').click();
  await expect(page.locator('.trace')).toHaveCount(0);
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

test('search, export and reload retain the recorded source', async ({ page }) => {
  await open(page);
  const search = page.getByRole('searchbox');
  await search.fill('not-a-test-case-xyz');
  await expect(page.getByText('No tasks in this view')).toBeVisible();
  await button(page, 'Show all tasks').click();
  await search.fill('new appointment');
  await expect(page.locator('.tasks tbody tr')).toHaveCount(1);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Export', exact: true }).click();
  const copy = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  expect(copy).toEqual(source);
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
  await expect(
    page.getByText('Saved outputs were evaluated again.', { exact: false }),
  ).toBeVisible();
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
  await button(page, /Use sample tasks/).click();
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
