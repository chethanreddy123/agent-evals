<script setup lang="ts">
import { ref, computed, shallowRef, nextTick, onMounted, onBeforeUnmount } from 'vue';
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  CircleAlert,
  History,
  Download,
  FlaskConical,
  Play,
  Plus,
  Square,
  Activity,
  SlidersHorizontal,
  ListChecks,
  ShoppingBag,
  CalendarDays,
  ChartNoAxesCombined,
  ScanSearch,
  Check,
  RotateCw,
  Copy,
  Cpu,
  Gauge,
  RefreshCw,
  FileText,
  Info,
  Zap,
} from '@lucide/vue';
import type {
  Cell,
  Experiment,
  Library,
  ListEntry,
  RequestSpec,
  Side,
  Spec,
} from '../shared/contract.js';
import { sides, specSchema, unfinishedCells } from '../shared/contract.js';
import { compare, summarize, telemetry } from '../shared/analysis.js';
import { regressionSpec } from '../shared/guard.js';
import { api, busy, dateText, deepCopy, errorText, saveJson, statusLabel } from './ui.js';
import Home from './Home.vue';
import Overview from './Overview.vue';
import Models from './Models.vue';
import TelemetryPage from './Telemetry.vue';
import Results from './Results.vue';
import Diagnostics from './Diagnostics.vue';
import RunDetails from './RunDetails.vue';
import Inspect from './Inspect.vue';
import Builder from './Builder.vue';
import Sheet from './Sheet.vue';
import Method from './Method.vue';
import mark from './mark.svg?inline';
import quickCheck from '../../sample/quick-check.json';
import storeSupport from '../../sample/store-support.json';

const embedded = document.getElementById('recording')?.textContent;
type Recording = { run: Experiment; sha256: string };
const recordings = embedded
  ? (JSON.parse(embedded) as { recordings: Recording[] }).recordings
  : null;
// The same file can be opened from disk or published as a read-only site.
const onWeb = location.protocol.startsWith('http');
const offline = computed(() => recordings?.find((r) => r.run.id === run.value?.id) ?? null);
const entries = computed<ListEntry[]>(
  () =>
    library.value?.experiments ??
    recordings?.map(({ run }) => ({
      id: run.id,
      mode: run.mode,
      name: run.spec.name,
      createdAt: run.createdAt,
      status: run.status,
      tasks: run.spec.tasks.length,
      sample: true,
      finished: run.cells.length,
      total: run.cells.length,
      delta: compare(run).delta,
      summary: summarize(run),
      telemetry: telemetry(run),
    })) ??
    [],
);
const recorded = computed(() => entries.value.filter((e) => e.sample && e.summary));
// A file with one recording opens on that recording.
const hasOverview = computed(() => Boolean(library.value) || recorded.value.length > 1);

type Tab = 'results' | 'tasks' | 'config' | 'execution' | 'diagnostics';
const tabs = [
  { id: 'results', title: 'Results', icon: ChartNoAxesCombined },
  { id: 'diagnostics', title: 'Diagnostics', icon: ScanSearch },
  { id: 'tasks', title: 'Task set', icon: ListChecks },
  { id: 'config', title: 'Configurations', icon: SlidersHorizontal },
  { id: 'execution', title: 'Execution', icon: Activity },
] as const;
/** The pages that are not about one experiment. */
type Page = 'home' | 'recorded' | 'models' | 'telemetry';
// Nothing can run in a file or on the read-only site, so the recorded results come first there.
const recordedPage: Page = recordings ? 'home' : 'recorded';
const pages = [
  ...(recordings ? [] : [{ id: 'home', title: 'Experiments', icon: FlaskConical } as const]),
  { id: recordedPage, title: 'Recorded results', icon: History },
  { id: 'models', title: 'Models', icon: Cpu },
  { id: 'telemetry', title: 'Telemetry', icon: Gauge },
] as const;
const menu = computed(() => pages.filter((p) => p.id === 'home' || recorded.value.length));
const pageOf = (id: string | null): Page => pages.find((p) => p.id === id)?.id ?? 'home';
const page = ref<Page>(pageOf(location.hash.slice(1)));
type Dialog = 'method' | 'new' | 'stop' | 'runtime' | 'inspect' | 'export' | null;
const library = shallowRef<Library>(),
  run = shallowRef<Experiment>(),
  loading = ref(true),
  issue = ref(''),
  submitIssue = ref('');
const modal = ref<Dialog>(null),
  tab = ref<Tab>('results');
const draft = shallowRef<{ initial: Spec; sourceId?: string } | null>(null);
const starting = ref(false);
let idempotency = { key: '', body: '' };
const record = ref<{
  ids: string[];
  id: string;
  repeat?: number;
  side?: Side;
  attempts?: Map<string, number>;
}>({
  ids: [],
  id: '',
});
const stats = computed(() => (run.value ? compare(run.value) : null));
const row = computed(() => stats.value?.rows.find((r) => r.task.id === record.value.id));
const isRunning = computed(() => busy(run.value?.status));
const completed = computed(
  () =>
    run.value?.cells.filter(
      (c) => c.state === 'complete' || c.state === 'error' || c.state === 'cancelled',
    ).length ?? 0,
);
const canResume = computed(
  () =>
    Boolean(library.value?.health.ready) &&
    Boolean(run.value) &&
    unfinishedCells(run.value!).length > 0,
);
const stopped = computed(() => {
  if (!run.value || !['incomplete', 'cancelled'].includes(run.value.status)) return null;
  // The last unfinished run says why the whole experiment stopped.
  const reason = run.value.cells.findLast((c) => c.error)?.error?.message;
  const done = run.value.cells.filter((c) => c.state === 'complete').length;
  const graded = `${done} of ${run.value.cells.length} runs are graded.`;
  if (run.value.cells.some((c) => c.error?.kind === 'invalid'))
    return `An agent gave no usable answer, so there is no verdict. ${graded} Edit a copy to test again.`;
  return `${reason ?? 'This experiment stopped early.'} ${graded}`;
});
const highWater = computed(() => run.value?.cells.find((c) => c.state === 'running'));
const sample = computed(
  () => entries.value.find((item) => item.id === run.value?.id)?.sample ?? false,
);
const totalModels = computed(() =>
  run.value?.spec.baseline.model === run.value?.spec.candidate.model
    ? run.value?.spec.baseline.model
    : 'Two models',
);
let timer: number | undefined,
  revision = 0;
function inspect(ids: string[], id: string, repeat?: number, side?: Side) {
  record.value = { ids, id, repeat, side };
  openPanel();
}
// The browser's Back button closes an open run instead of leaving the experiment.
let closing = false;
function openPanel() {
  if (modal.value !== 'inspect') history.pushState({ id: run.value?.id, panel: true }, '');
  modal.value = 'inspect';
}
function closePanel() {
  modal.value = null;
  if (!(history.state as { panel?: boolean } | null)?.panel) return;
  closing = true;
  history.back();
}
function examples(cells: Cell[]) {
  if (!cells.length) return;
  const attempts = new Map(cells.map((c) => [c.taskId, c.repeat] as const));
  record.value = { ids: [...attempts.keys()], id: cells[0]!.taskId, attempts };
  openPanel();
}
function selectExample(id: string) {
  const { ids, attempts } = record.value;
  record.value = { ids, attempts, id };
}
// Moving between the overview and an experiment is a real navigation: Back works,
// and keyboard and screen reader users land on the new page's heading.
function visit(id: string | null, mode: 'push' | 'replace' | 'none') {
  if (mode !== 'none') {
    // An offline file has no origin, so keep its address and store only the state.
    const url = !onWeb ? undefined : id ? '#' + id : location.pathname;
    if (mode === 'push') history.pushState({ id }, '', url);
    else history.replaceState({ id }, '', url);
  }
  window.scrollTo({ top: 0 });
  if (mode !== 'replace')
    void nextTick(() => {
      const heading = document.querySelector<HTMLElement>('main h1');
      heading?.setAttribute('tabindex', '-1');
      heading?.focus({ preventScroll: true });
    });
}
const place = () => (history.state as { id?: string | null } | null)?.id ?? location.hash.slice(1);
function restore() {
  if (closing) {
    closing = false;
    return;
  }
  const id = place();
  if (id && id === run.value?.id && !draft.value) modal.value = null;
  else if (id && entries.value.some((e) => e.id === id)) openEntry(id, 'none');
  else if (hasOverview.value) overview('none', pageOf(id));
}
function display(current: Experiment, move?: 'push' | 'replace' | 'none') {
  run.value = current;
  document.title = current.spec.name + ' · Agent Evals';
  if (move) {
    modal.value = null;
    draft.value = null;
    tab.value = 'results';
    visit(current.id, move);
  }
  if (timer !== undefined) clearTimeout(timer);
  if (busy(current.status)) {
    const v = revision;
    timer = window.setTimeout(() => void poll(current.id, v), 1300);
  }
}
async function poll(id: string, v: number) {
  try {
    const next = await api.run(id);
    if (v !== revision) return;
    issue.value = '';
    display(next);
    if (!busy(next.status)) await refresh();
  } catch (e) {
    if (v !== revision) return;
    issue.value = errorText(e) + ' Reconnecting…';
    timer = window.setTimeout(() => void poll(id, v), 2800);
  }
}
function overview(move: 'push' | 'replace' | 'none' = 'push', to: Page = 'home') {
  page.value = to;
  revision++;
  window.clearTimeout(timer);
  run.value = undefined;
  draft.value = null;
  modal.value = null;
  issue.value = '';
  document.title =
    (to === 'home' ? '' : pages.find((p) => p.id === to)!.title + ' · ') + 'Agent Evals';
  visit(to === 'home' ? null : to, move);
  if (!recordings) void watchOverview(revision);
}
// Keep the list current while anything is still running.
async function watchOverview(v: number) {
  try {
    await refresh();
    if (v !== revision) return;
    issue.value = '';
  } catch (e) {
    if (v !== revision) return;
    issue.value = errorText(e);
  }
  if (issue.value || entries.value.some((e) => busy(e.status)))
    timer = window.setTimeout(() => void watchOverview(v), 3000);
}
function openEntry(id: string, move: 'push' | 'none' = 'push') {
  const saved = recordings?.find((r) => r.run.id === id);
  if (saved) display(saved.run, move);
  else void load(id, move);
}
async function refresh() {
  const x = await api.library();
  library.value = x;
  return x;
}
async function load(target?: string, move: 'push' | 'replace' | 'none' = 'replace') {
  const v = ++revision;
  try {
    issue.value = '';
    const lib = await refresh();
    const id = target ?? lib.experiments.find((e) => e.id === location.hash.slice(1))?.id;
    if (id) {
      const next = await api.run(id);
      if (v === revision) display(next, move);
    } else overview('replace', pageOf(location.hash.slice(1)));
  } catch (e) {
    issue.value = errorText(e);
  } finally {
    loading.value = false;
  }
}
async function openRuntime() {
  modal.value = 'runtime';
  try {
    await refresh();
  } catch (e) {
    issue.value = errorText(e);
  }
}
/** Ready-made task sets, in the order they are offered. Add a new domain here. */
const taskSets = computed(() => {
  if (!library.value) return [];
  const { sample, health } = library.value;
  const quick = specSchema.parse(quickCheck);
  const store = specSchema.parse(storeSupport);
  // Like the appointment sample, they use a connected model when their own is not available.
  const [model] = health.enabledModels;
  for (const set of [quick, store])
    for (const side of sides)
      if (model && !health.enabledModels.includes(set[side].model)) set[side].model = model;
  return [
    {
      title: 'Quick test',
      icon: Zap,
      spec: quick,
      about: 'Good to try it out, too small to prove a change.',
    },
    {
      title: 'Appointment desk',
      icon: CalendarDays,
      spec: sample,
      about: 'Texts about bookings, with and without a skill.',
    },
    {
      title: 'Online store',
      icon: ShoppingBag,
      spec: store,
      about: 'Messages about orders and refunds, with and without a skill.',
    },
  ].map((set) => ({
    ...set,
    size: `${set.spec.tasks.length} tasks, ${set.spec.tasks.length * set.spec.repeats * 2} runs.`,
  }));
});
function edit(mode: 'new' | 'fork' | 'set' | 'rescore' | 'regression', set?: Spec) {
  const lib = library.value!;
  const src = set ?? (mode === 'new' || !run.value ? lib.sample : run.value.spec);
  const spec = deepCopy(mode === 'regression' ? regressionSpec(run.value!)! : src);
  if (mode === 'new') {
    const model = lib.health.enabledModels[0] ?? spec.baseline.model;
    spec.name = '';
    spec.instructions = '';
    spec.repeats = 1;
    spec.tasks = [
      {
        id: 'task-1',
        title: '',
        input: '',
        rationale: '',
        critical: false,
        check: { kind: 'exact', expected: '', ignoreCase: false },
      },
    ];
    spec.baseline = { name: 'Baseline', model, tools: 'none', skill: '', memory: '' };
    spec.candidate = { ...spec.baseline, name: 'Candidate' };
  } else if (mode === 'rescore') spec.name = spec.name.slice(0, 83) + ' · Rescored';
  else if (mode === 'fork') spec.name = spec.name.slice(0, 87) + ' · Copy';
  idempotency = { key: '', body: '' };
  draft.value = { initial: spec, sourceId: mode === 'rescore' ? run.value?.id : undefined };
  modal.value = null;
  submitIssue.value = '';
  window.scrollTo({ top: 0 });
}
async function submit(data: RequestSpec) {
  if (starting.value) return;
  starting.value = true;
  submitIssue.value = '';
  const body = JSON.stringify(data);
  if (body !== idempotency.body) idempotency = { body, key: crypto.randomUUID() };
  try {
    const started = await api.create(data, idempotency.key);
    revision++;
    draft.value = null;
    display(started, 'push');
    try {
      await refresh();
    } catch (e) {
      issue.value = errorText(e);
    }
  } catch (e) {
    submitIssue.value = errorText(e);
  } finally {
    starting.value = false;
  }
}
const resuming = ref(false);
async function resume() {
  if (!run.value || resuming.value) return;
  resuming.value = true;
  try {
    const next = await api.resume(run.value.id);
    revision++;
    issue.value = '';
    display(next);
    await refresh();
  } catch (e) {
    issue.value = errorText(e);
  } finally {
    resuming.value = false;
  }
}
async function cancel() {
  if (!run.value) return;
  try {
    const ended = await api.cancel(run.value.id);
    revision++;
    modal.value = null;
    display(ended);
    await refresh();
  } catch (e) {
    issue.value = errorText(e);
  }
}
onMounted(() => {
  window.addEventListener('popstate', restore);
  if (!recordings) return void load();
  // A reload stays on the same page.
  const id = place();
  const saved = recordings.find((r) => r.run.id === id);
  if (!hasOverview.value) display(recordings[0]!.run);
  else if (saved) display(saved.run, 'replace');
  else overview('replace', pageOf(id));
  loading.value = false;
});
onBeforeUnmount(() => {
  window.removeEventListener('popstate', restore);
  revision++;
  window.clearTimeout(timer);
});
</script>

<template>
  <header class="top">
    <div class="wrap top-inner">
      <button v-if="hasOverview && !draft" class="brand brand-button" @click="overview()">
        <img :src="mark" alt="" width="32" height="32" />Agent Evals
      </button>
      <div v-else class="brand"><img :src="mark" alt="" width="32" height="32" />Agent Evals</div>
      <nav v-if="!draft && hasOverview" class="menu" aria-label="Pages">
        <button
          v-for="p in menu"
          :key="p.id"
          :aria-current="!run && !loading && page === p.id ? 'page' : undefined"
          @click="overview('push', p.id)"
        >
          <component :is="p.icon" />{{ p.title }}
        </button>
      </nav>
      <span v-if="recordings" class="offline"
        ><FileText /> {{ onWeb ? 'Read-only' : 'Offline report' }}</span
      >
      <button v-if="library" class="runtime-btn" @click="openRuntime">
        <span class="led" :class="{ on: library.health.ready }" />{{
          library.health.ready ? 'Hermes ready' : 'No model'
        }}
      </button>
      <!-- The first page has its own, larger button. -->
      <button
        v-if="!draft && library && (run || page !== 'home')"
        class="primary"
        @click="modal = 'new'"
      >
        <Plus /><span>New<span class="long"> experiment</span></span>
      </button>
    </div>
  </header>
  <main class="wrap">
    <section v-if="issue" class="notice problem" role="alert">
      <CircleAlert />{{ issue
      }}<button class="text-button" @click="load(run?.id)"><RefreshCw />Refresh</button>
    </section>
    <div v-if="loading" class="empty">Opening the workspace…</div>
    <Builder
      v-else-if="draft && library"
      :initial="draft.initial"
      :source-id="draft.sourceId"
      :health="library.health"
      :error="submitIssue"
      :starting="starting"
      @cancel="draft = null"
      @clear="submitIssue = ''"
      @start="submit"
    />
    <template v-else-if="run && stats">
      <button
        v-if="hasOverview"
        class="text-button back"
        @click="overview('push', sample ? recordedPage : 'home')"
      >
        <ArrowLeft />{{ sample ? 'All comparisons' : 'All experiments' }}
      </button>
      <div class="heading-row">
        <div class="heading-info">
          <div class="title-row">
            <h1>{{ run.spec.name }}</h1>
            <span
              class="tag"
              :class="run.status === 'complete' ? 'green' : isRunning ? 'lilac' : 'amber'"
            >
              <Check v-if="run.status === 'complete'" /><RotateCw
                v-else-if="isRunning"
                class="spin"
              /><CircleAlert v-else />{{ statusLabel[run.status] }}
            </span>
          </div>
          <div class="subhead">
            <span>{{
              run.mode === 'rescore'
                ? 'Rescored answers'
                : sample || offline
                  ? 'Recorded Hermes experiment'
                  : 'Hermes experiment'
            }}</span>
            <span>{{ run.cells.length }} runs</span>
            <span>{{ totalModels }}</span>
            <span>{{ dateText(run.createdAt) }}</span>
          </div>
        </div>
        <div class="tools">
          <button
            v-if="offline"
            class="secondary"
            @click="saveJson('experiment-' + run.id + '.json', offline)"
          >
            <Download />Evidence JSON
          </button>
          <template v-else>
            <button class="secondary" @click="modal = 'export'"><Download />Export</button>
            <button v-if="isRunning" class="secondary danger" @click="modal = 'stop'">
              <Square />Cancel run
            </button>
            <button
              v-else-if="run.mode === 'live' && run.status === 'complete'"
              class="secondary"
              @click="edit('rescore')"
            >
              <FlaskConical />Rescore
            </button>
            <template v-else>
              <button v-if="canResume" class="primary" :disabled="resuming" @click="resume">
                <Play />Resume
              </button>
              <button class="secondary" @click="edit('fork')"><Copy />Edit a copy</button>
            </template>
          </template>
        </div>
      </div>
      <nav class="tabs" aria-label="Experiment details">
        <button
          v-for="t in tabs"
          :key="t.id"
          @click="tab = t.id"
          :aria-current="tab === t.id ? 'page' : undefined"
        >
          <component :is="t.icon" />{{ t.title }}
        </button>
      </nav>
      <div v-if="isRunning" class="card live">
        <div class="between">
          <strong aria-live="polite">{{
            run.status === 'queued' && !highWater
              ? 'Waiting for its turn'
              : `Running · ${completed} of ${run.cells.length} finished`
          }}</strong><span v-if="highWater"
            >{{ run.spec[highWater.side].name }} ·
            {{ run.spec.tasks.find((t) => t.id === highWater!.taskId)?.title }}</span
          >
        </div>
        <progress aria-label="Experiment completion" :value="completed" :max="run.cells.length" />
      </div>
      <div v-else-if="stopped" class="notice">
        <Info />{{ stopped }}{{ canResume ? ' Resume runs only the rest.' : '' }}
      </div>
      <div v-else-if="run.mode === 'rescore'" class="notice">
        <Info />Same answers, new scoring rules. Rules changed after seeing results are for
        exploring, not for release.
        <button v-if="!offline" class="text-button" @click="openEntry(run.sourceId!)">
          Original experiment <ArrowRight />
        </button>
      </div>
      <Results
        v-if="tab === 'results'"
        :key="run.id"
        :run="run"
        :stats="stats"
        @inspect="inspect"
        @examples="examples"
        @method="modal = 'method'"
        @config="tab = 'config'"
        @execution="tab = 'execution'"
        :editable="Boolean(library)"
        @regression="edit('regression')"
      />
      <Diagnostics
        v-else-if="tab === 'diagnostics'"
        :run="run"
        :stats="stats"
        @examples="examples"
      />
      <RunDetails v-else :view="tab" :run="run" @inspect="inspect" />
    </template>
    <Models
      v-else-if="hasOverview && page === 'models'"
      :entries="entries"
      :connected="library?.health.runtime.models"
      @open="openEntry"
    />
    <TelemetryPage
      v-else-if="hasOverview && page === 'telemetry'"
      :entries="entries"
      :limit="library?.health.ready ? library.health.budgetUsd : undefined"
      @open="openEntry"
    />
    <Overview
      v-else-if="hasOverview && page === recordedPage"
      :entries="entries"
      @open="openEntry"
    />
    <Home
      v-else-if="library"
      :entries="entries"
      :health="library.health"
      :examples="recorded.length > 0"
      @open="openEntry"
      @create="modal = 'new'"
      @connect="openRuntime"
      @recorded="overview('push', 'recorded')"
    />
  </main>
  <Sheet
    v-if="modal === 'new' && library"
    center
    title="New experiment"
    subtitle="Start with a task set"
    @close="modal = null"
  >
    <div class="choice-list">
      <button v-if="run" @click="edit('fork')">
        <Copy /><span
          ><b>Use this experiment</b><small>Edit a copy of {{ run.spec.name }}.</small></span
        ><ChevronRight />
      </button>
      <button v-for="set in taskSets" :key="set.title" @click="edit('set', set.spec)">
        <component :is="set.icon" /><span
          ><b>{{ set.title }}</b
          ><small>{{ set.size }} {{ set.about }}</small></span
        ><ChevronRight />
      </button>
      <button @click="edit('new')">
        <FileText /><span
          ><b>Start blank</b><small>Write your own tasks or import a JSON file.</small></span
        ><ChevronRight />
      </button>
    </div>
    <p v-if="!library.health.ready" class="notice"><Info />{{ library.health.reason }}</p>
  </Sheet>
  <Sheet
    v-if="modal === 'runtime' && library"
    center
    title="Model connection"
    @close="modal = null"
  >
    <div class="stack">
      <div class="notice"><Info />{{ library.health.reason }}</div>
      <section class="chunk">
        <h3>{{ library.health.ready ? library.health.runtime.engine : 'Run new experiments' }}</h3>
        <p v-if="library.health.ready">{{ library.health.runtime.endpoint }}</p>
        <pre v-if="library.health.ready">{{ library.health.enabledModels.join('\n') }}</pre>
        <template v-else
          ><p>
            Stop this server, then start one of these. The first uses a free local model on Apple
            silicon. The second uses hosted models with your own keys.
          </p>
          <pre>
npm run live
npm run cloud</pre>
        </template>
        <p>
          Results are stored on this device. Hosted models receive the prompts you run, so use
          synthetic data.
        </p>
      </section>
    </div>
    <template #actions
      ><button class="secondary" @click="openRuntime">
        <RefreshCw />Check connection
      </button></template
    >
  </Sheet>
  <Sheet v-if="modal === 'stop'" center title="Cancel this experiment?" @close="modal = null">
    <p>
      Completed runs will remain available. Remaining runs will be unscored and the final comparison
      will be withheld.
    </p>
    <template #actions
      ><button class="secondary" @click="modal = null">Keep running</button
      ><button class="primary" @click="cancel">Cancel experiment</button></template
    >
  </Sheet>
  <Sheet v-if="modal === 'export' && run" center title="Export experiment" @close="modal = null">
    <div class="choice-list">
      <a v-if="run.status === 'complete'" :href="'/api/experiments/' + run.id + '/report'" download>
        <FileText /><span
          ><b>Interactive report</b
          ><small>Open the HTML file in a browser. No server or installation needed.</small></span
        ><Download />
      </a>
      <a :href="'/api/experiments/' + run.id + '/export'" download>
        <ListChecks /><span
          ><b>Evidence JSON</b
          ><small
            >All {{ run.cells.length }} runs, grading rules and a SHA-256 checksum.</small
          ></span
        ><Download />
      </a>
    </div>
    <p class="notice">
      <Info />Exports include inputs, configurations, answers and traces. Check for private data
      before sharing.
    </p>
  </Sheet>
  <Method v-if="modal === 'method' && stats" :s="stats" @close="modal = null" />
  <Inspect
    v-if="modal === 'inspect' && run && row"
    :row="row"
    :run="run"
    :ids="record.ids"
    :start-side="record.side"
    :start-repeat="record.attempts?.get(record.id) ?? record.repeat"
    @close="closePanel"
    @move="selectExample"
  />
</template>
