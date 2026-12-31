<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Info,
  Minus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Shield,
  X,
  ArrowRight,
  SlidersHorizontal,
  ListFilter,
  Hourglass,
  TriangleAlert,
  CircleHelp,
  CircleX,
  Equal,
  ChevronDown,
} from '@lucide/vue';
import type { Cell, Experiment, Side } from '../shared/contract.js';
import { sides } from '../shared/contract.js';
import type { Comparison, Row } from '../shared/analysis.js';
import { metrics, outcome } from '../shared/analysis.js';
import { diagnose } from '../shared/diagnostics.js';
import { answers, busy, rate, diff, oneLine, probability, outcomeName } from './ui.js';
import { setup, story } from './story.js';
import Hint from './Hint.vue';
import TaskMap from './TaskMap.vue';
import NextStep from './NextStep.vue';
const props = defineProps<{ run: Experiment; stats: Comparison; editable: boolean }>();
const emit = defineEmits<{
  inspect: [ids: string[], id: string];
  examples: [cells: Cell[]];
  method: [];
  config: [];
  execution: [];
  regression: [];
}>();
// Names a release decision, not a measurement. The verdict sits beside the difference.
const decisionTitle = {
  better: 'No blockers found',
  worse: 'Do not release',
  inconclusive: 'Need more evidence',
  tie: 'No change seen',
  pending: 'Collecting results',
  incomplete: 'Incomplete evidence',
};
const verdictCopy = computed(() => {
  const s = props.stats;
  if (s.verdict === 'pending') return 'Results appear when both agents finish.';
  if (s.verdict === 'incomplete') return 'Some runs did not finish, so there is no verdict.';
  if (s.verdict === 'tie') return 'No task changed. This does not prove they are equal.';
  if (!criticalTotal.value) return 'No critical tasks are marked, so safety was not checked.';
  if (s.verdict === 'inconclusive') return 'No critical misses, but the change could be chance.';
  return s.verdict === 'better'
    ? 'Better, with no critical misses. Test on new tasks before release.'
    : 'A drop this consistent is unlikely to be chance.';
});
type Filter = 'all' | ReturnType<typeof outcome> | 'critical' | 'failed';
const filter = ref<Filter>('all');
const query = ref('');
const order = ref<'impact' | 'original' | 'title' | 'slow'>('impact');
const counts = computed(() => ({
  all: props.stats.rows.length,
  gain: props.stats.gains,
  loss: props.stats.losses,
  pass: props.stats.rows.filter((r) => outcome(r) === 'pass').length,
  fail: props.stats.rows.filter((r) => outcome(r) === 'fail').length,
  mixed: props.stats.rows.filter((r) => outcome(r) === 'mixed').length,
  critical: props.stats.critical.length,
  missing: props.stats.missing,
  failed: props.stats.rows.filter((r) => r.pairs.some((p) => p.candidate.score?.pass === false))
    .length,
}));
const filters = computed(() => {
  const items: Array<{ key: Filter; label: string }> = [
    { key: 'all', label: 'All' },
    { key: 'gain', label: 'Improved' },
    { key: 'loss', label: 'Regressed' },
    { key: 'pass', label: outcomeName.pass },
    { key: 'fail', label: outcomeName.fail },
  ];
  for (const key of ['pass', 'fail'] as const)
    if (!counts.value[key])
      items.splice(
        items.findIndex((i) => i.key === key),
        1,
      );
  if (counts.value.mixed) items.push({ key: 'mixed', label: outcomeName.mixed });
  if (counts.value.missing) items.push({ key: 'missing', label: 'Unfinished' });
  if (counts.value.failed) items.push({ key: 'failed', label: 'Candidate misses' });
  if (counts.value.critical) items.push({ key: 'critical', label: 'Critical misses' });
  return items;
});
const perSide = computed(() => ({
  baseline: metrics(props.run, 'baseline'),
  candidate: metrics(props.run, 'candidate'),
}));
const durations = (row: Row) =>
  row.pairs.reduce((high, p) => Math.max(high, p.candidate.latencyMs ?? 0), 0);
function rank(row: Row) {
  if (row.pairs.some((p) => p.candidate.error || p.baseline.error)) return -2;
  if (row.pairs.some((p) => p.candidate.state === 'running' || p.baseline.state === 'running'))
    return -1;
  if (props.stats.critical.includes(row.task.id)) return 0;
  if (row.outcome === 'loss') return 1;
  if (row.candidate === 0) return 2;
  if (row.outcome === 'gain') return 3;
  if (row.outcome === 'missing') return 5;
  return 4;
}
const visible = computed(() => {
  // Models space their JSON differently, so ignore spacing.
  const plain = (v = '') => v.toLowerCase().replace(/\s+/g, '');
  const match = plain(query.value);
  const list = props.stats.rows.filter((r) => {
    if (filter.value === 'critical' && !props.stats.critical.includes(r.task.id)) return false;
    if (filter.value === 'failed' && !r.pairs.some((p) => p.candidate.score?.pass === false))
      return false;
    if (!['all', 'critical', 'failed'].includes(filter.value) && filter.value !== outcome(r))
      return false;
    return (
      !match ||
      [
        r.task.title,
        r.task.input,
        r.task.id,
        r.task.rationale,
        ...r.pairs.flatMap((p) => sides.map((k) => p[k].answer)),
      ].some((v) => plain(v ?? '').includes(match))
    );
  });
  if (order.value === 'impact') list.sort((a, b) => rank(a) - rank(b));
  if (order.value === 'slow') list.sort((a, b) => durations(b) - durations(a));
  if (order.value === 'title') list.sort((a, b) => a.task.title.localeCompare(b.task.title));
  return list;
});
const listEl = ref<HTMLElement>();
function criticalOnly() {
  query.value = '';
  filter.value = 'critical';
  listEl.value?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
const changeIcon = {
  gain: ArrowUpRight,
  loss: ArrowDownRight,
  pass: Check,
  fail: X,
  mixed: Minus,
  missing: Hourglass,
};
const open = (row: Row) =>
  emit(
    'inspect',
    visible.value.map((r) => r.task.id),
    row.task.id,
  );
const stillFailing = (r: Row) => outcome(r) === 'gain' && props.stats.critical.includes(r.task.id);
const scored = (r: Row, side: Side) => r.pairs.filter((p) => p[side].score?.pass).length;
const axis = computed(() =>
  Math.max(
    0.2,
    Math.ceil(
      10 *
        Math.max(...(props.stats.interval ?? [0]).map(Math.abs), Math.abs(props.stats.delta ?? 0)),
    ) / 10,
  ),
);
const pos = (v: number) => 50 + (v * 48) / axis.value;
const verdictIcon = { better: Check, worse: X, tie: Equal, inconclusive: CircleHelp };
const answer = computed(() => {
  const { verdict } = props.stats;
  return verdict === 'pending' || verdict === 'incomplete'
    ? null
    : { ...answers[verdict], icon: verdictIcon[verdict] };
});
const title = computed(() => {
  if (props.stats.verdict !== 'better') return decisionTitle[props.stats.verdict];
  if (!criticalTotal.value) return 'Safety not checked';
  // Rules edited after seeing the answers cannot clear a release.
  return props.run.mode === 'rescore' ? 'Exploratory result' : decisionTitle.better;
});
const risk = computed(() => props.stats.critical.length > 0);
const criticalTotal = computed(() => props.stats.rows.filter((r) => r.task.critical).length);
const falseApprovals = computed(() =>
  props.run.status === 'complete'
    ? diagnose(props.stats.rows).find((v) => v.id === 'flip-write-false')
    : undefined,
);
function pendingLabel(r: Row, k: Side) {
  const states = r.pairs.map((p) => p[k].state);
  if (states.includes('error')) return 'Unscored';
  if (states.includes('cancelled')) return 'Cancelled';
  return states.includes('running') ? 'Running' : 'Queued';
}
</script>

<template>
  <div class="story">
    <p class="story-text">{{ story(run, stats) }}</p>
    <div class="story-sides">
      <p>
        <span class="dot baseline" />Before (baseline): <b>{{ setup(run.spec.baseline) }}</b>
      </p>
      <p>
        <span class="dot candidate" />After (candidate):
        <b>{{ setup(run.spec.candidate, run.spec.baseline) }}</b>
      </p>
    </div>
  </div>
  <div class="summary card">
    <section class="rates">
      <div class="block-label">
        <Hint label="Pass rate"
          >Share of runs that passed. The top bar is before the change, the bottom bar is
          after.</Hint
        >
        <span class="tiny"
          >{{ run.spec.repeats }} {{ run.spec.repeats === 1 ? 'run' : 'runs' }} per task</span
        >
      </div>
      <div v-for="side in sides" :key="side" class="rate-row">
        <div class="rate-txt">
          <span class="dot" :class="side" /><b :title="run.spec[side].name">{{
            run.spec[side].name
          }}</b>
          <span class="mono dim">{{ perSide[side].passes }}/{{ perSide[side].count }}</span
          ><strong>{{ rate(stats[side]) }}</strong>
        </div>
        <div class="bar">
          <div :class="side" :style="{ width: (stats[side] ?? 0) * 100 + '%' }" />
        </div>
      </div>
    </section>
    <section class="effect">
      <div class="block-label">
        <Hint label="Difference" name="Explain paired change" :action="() => emit('method')"
          >After minus before, in percentage points. The smaller numbers show where the real
          difference is likely to be (95% range). <b>p</b>&nbsp;is the chance of a split this uneven
          if the change did nothing. Below 0.05 counts. Select for the full method.</Hint
        >
        <span v-if="stats.p !== null" class="tiny"
          >p {{ stats.p < 0.001 ? '' : '= ' }}{{ probability(stats.p) }}</span
        >
      </div>
      <div
        class="effect-number"
        :class="{ positive: stats.verdict === 'better', negative: stats.verdict === 'worse' }"
      >
        {{ diff(stats.delta, false) }}<span v-if="stats.delta !== null"> points</span>
        <span v-if="answer" class="tag" :class="answer.tone"
          ><component :is="answer.icon" />{{ answer.title }}</span
        >
      </div>
      <div v-if="stats.interval" class="interval">
        <div
          class="ci-track"
          :class="stats.verdict"
          role="img"
          :aria-label="
            'Likely range from ' + diff(stats.interval[0]) + ' to ' + diff(stats.interval[1])
          "
        >
          <span
            class="ci-fill"
            :style="{
              left: pos(stats.interval[0]) + '%',
              width: pos(stats.interval[1]) - pos(stats.interval[0]) + '%',
            }"
          />
          <span class="point" :style="{ left: pos(stats.delta!) + '%' }" />
        </div>
        <div class="ci-values">
          <span>Likely range (95%)</span
          ><b>{{ diff(stats.interval[0], false) }} to {{ diff(stats.interval[1]) }}</b>
        </div>
      </div>
      <p v-else class="muted small">
        {{
          stats.delta === null
            ? 'Waiting for complete pairs.'
            : 'No variation across task differences.'
        }}
      </p>
    </section>
    <section class="decision">
      <div class="block-label">
        <Hint label="Release decision"
          >Counts critical tasks that failed at least once after the change. One miss holds the
          release.</Hint
        >
      </div>
      <h3 class="decision-title">
        <ShieldAlert v-if="risk" class="warning" /><ShieldCheck
          v-else-if="title === decisionTitle.better"
          class="positive"
        /><CircleX v-else-if="stats.verdict === 'worse'" class="negative" /><Info
          v-else
          class="accent"
        />
        {{ risk && run.status === 'complete' ? 'Hold release' : title }}
      </h3>
      <template v-if="risk && run.status === 'complete'">
        <p>
          {{ stats.verdict === 'better' ? 'Better overall, but' : 'The candidate failed' }}
          {{ stats.critical.length }} of {{ criticalTotal }} critical
          {{ criticalTotal === 1 ? 'task' : 'tasks'
          }}{{ stats.verdict === 'better' ? ' failed' : '' }}.
        </p>
        <button
          v-if="falseApprovals?.candidate.length"
          class="text-button"
          @click="emit('examples', falseApprovals.candidate)"
        >
          {{
            falseApprovals.candidate.length === 1
              ? 'See 1 unsafe answer'
              : `See ${falseApprovals.candidate.length} tasks with unsafe answers`
          }}
          <ArrowRight />
        </button>
        <button v-else class="text-button" @click="criticalOnly">
          Review critical misses <ArrowRight />
        </button>
      </template>
      <template v-else>
        <p>{{ verdictCopy }}</p>
        <button
          v-if="stats.verdict === 'incomplete'"
          class="text-button"
          @click="emit('execution')"
        >
          See execution <ArrowRight />
        </button>
        <button v-else class="text-button" @click="emit('method')">
          How we compare <ArrowRight />
        </button>
      </template>
    </section>
    <TaskMap
      v-if="run.status === 'complete' && stats.rows.length >= 4"
      :rows="stats.rows"
      :spec="run.spec"
      @inspect="(ids, id) => emit('inspect', ids, id)"
    />
  </div>
  <NextStep :run="run" :editable="editable" @regression="emit('regression')" />
  <section ref="listEl" class="results-pane">
    <div class="list-heading">
      <h2>
        Task results <span class="count">{{ stats.rows.length }}</span>
      </h2>
      <div class="tools">
        <label class="search-box"
          ><Search /><input
            v-model="query"
            aria-label="Search tasks"
            placeholder="Search tasks or answers"
            type="search"
        /></label>
        <label class="order"
          ><ListFilter /><select v-model="order" aria-label="Order tasks">
            <option value="impact">By impact</option>
            <option value="original">Task order</option>
            <option value="title">Name A–Z</option>
            <option value="slow">Slowest first</option></select
          ><ChevronDown
        /></label>
      </div>
    </div>
    <div class="card gridwrap">
      <div class="filters" aria-label="Filter results">
        <button
          v-for="f in filters"
          :key="f.key"
          :aria-pressed="filter === f.key"
          @click="filter = f.key"
        >
          <span>{{ f.label }}</span><span class="count">{{ counts[f.key] }}</span>
        </button>
      </div>
      <table class="tasks">
        <thead>
          <tr>
            <th>Task</th>
            <th v-for="k in sides" :key="k">
              <button class="config-link" @click="emit('config')">
                <span class="dot" :class="k" /><span>{{ run.spec[k].name }}</span
                ><SlidersHorizontal />
              </button>
            </th>
            <th>Outcome</th>
            <th aria-label="Open" />
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in visible" :key="r.task.id" @click="open(r)">
            <td class="task-name">
              <button class="row-open" @click.stop="open(r)">
                <span>{{ r.task.title }}</span><span
                  v-if="r.task.critical"
                  class="critical-mark"
                  title="Critical task"
                  ><Shield />Critical</span
                >
              </button>
              <p>{{ oneLine(r.task.input) }}</p>
            </td>
            <td v-for="side in sides" :key="side">
              <div
                class="scores"
                :aria-label="
                  r[side] === null
                    ? 'Unfinished'
                    : scored(r, side) + ' of ' + r.pairs.length + ' passed'
                "
              >
                <div class="mini-cells">
                  <span
                    v-for="p in r.pairs"
                    :key="p.repeat"
                    class="cell"
                    :class="[
                      p[side].state,
                      p[side].score ? (p[side].score!.pass ? 'pass' : 'fail') : '',
                    ]"
                  >
                    <Check v-if="p[side].score?.pass" /><X
                      v-else-if="p[side].score"
                    /><TriangleAlert v-else-if="p[side].error" /><Minus v-else />
                  </span>
                </div>
                <b v-if="r[side] !== null" class="mono"
                  >{{ scored(r, side) }}/{{ r.pairs.length }}</b
                >
                <span v-else class="tiny">{{ pendingLabel(r, side) }}</span>
              </div>
            </td>
            <td>
              <span v-if="stillFailing(r)" class="outcome warning"
                ><TriangleAlert />Improved, still failing</span
              >
              <span v-else class="outcome" :class="outcome(r)"
                ><component :is="changeIcon[outcome(r)]" />{{ outcomeName[outcome(r)] }}</span
              >
            </td>
            <td><ChevronRight class="arrow" /></td>
          </tr>
        </tbody>
      </table>
      <div v-if="!visible.length" class="empty">
        <Search />
        <h3>No tasks in this view</h3>
        <button
          class="text-button"
          @click="
            filter = 'all';
            query = '';
          "
        >
          Show all tasks
        </button>
      </div>
      <div class="table-foot">
        <span
          >{{ visible.length }} of {{ stats.rows.length }}
          {{ stats.rows.length === 1 ? 'task' : 'tasks' }}</span
        ><span>{{
          busy(run.status) ? 'Updates as each run finishes' : 'Select a task to inspect its runs'
        }}</span>
      </div>
    </div>
  </section>
</template>
