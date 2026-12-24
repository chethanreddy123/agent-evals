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
  CircleX,
  ChevronDown,
} from '@lucide/vue';
import type { Experiment, Side } from '../shared/contract.js';
import { sides } from '../shared/contract.js';
import type { Comparison, Row } from '../shared/analysis.js';
import { metrics } from '../shared/analysis.js';
import { busy, rate, diff, oneLine, probability } from './ui.js';
const props = defineProps<{ run: Experiment; stats: Comparison }>();
const emit = defineEmits<{
  inspect: [ids: string[], id: string];
  method: [];
  config: [];
  execution: [];
}>();
const verdictTitle = {
  better: 'Candidate leads',
  worse: 'Baseline leads',
  inconclusive: 'Inconclusive',
  tie: 'Tied on this set',
  pending: 'Collecting results',
  incomplete: 'Incomplete evidence',
};
const verdictCopy = computed(() => {
  const s = props.stats;
  if (s.verdict === 'pending') return 'The comparison will appear when both agents finish.';
  if (s.verdict === 'incomplete')
    return 'Unfinished runs are unscored. Inspect execution before retrying.';
  if (s.verdict === 'tie')
    return 'The agents have the same pass rate on every task. This does not establish equivalence.';
  if (s.verdict === 'inconclusive')
    return 'The observed difference needs more evidence before calling a winner.';
  return s.verdict === 'better'
    ? 'The paired test and the interval favor the candidate. Validate on fresh traffic before release.'
    : 'The paired test and interval favor the baseline. Inspect regressions before shipping.';
});
type Filter = 'all' | 'gain' | 'loss' | 'same' | 'critical' | 'missing' | 'failed';
const filter = ref<Filter>('all');
const query = ref('');
const order = ref<'impact' | 'original' | 'title' | 'slow'>('impact');
const counts = computed(() => ({
  all: props.stats.rows.length,
  gain: props.stats.gains,
  loss: props.stats.losses,
  same: props.stats.ties,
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
    { key: 'same', label: 'Unchanged' },
    { key: 'failed', label: 'Candidate misses' },
    { key: 'critical', label: 'Critical misses' },
  ];
  if (counts.value.missing) items.push({ key: 'missing', label: 'Unfinished' });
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
  const match = query.value.toLowerCase().trim();
  const list = props.stats.rows.filter((r) => {
    if (filter.value === 'critical' && !props.stats.critical.includes(r.task.id)) return false;
    if (filter.value === 'failed' && !r.pairs.some((p) => p.candidate.score?.pass === false))
      return false;
    if (!['all', 'critical', 'failed'].includes(filter.value) && filter.value !== r.outcome)
      return false;
    return [r.task.title, r.task.input, r.task.id].join(' ').toLowerCase().includes(match);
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
const changeName = {
  gain: 'Improved',
  loss: 'Regressed',
  same: 'Unchanged',
  missing: 'Unfinished',
};
const changeIcon = { gain: ArrowUpRight, loss: ArrowDownRight, same: Minus, missing: Hourglass };
const open = (row: Row) =>
  emit(
    'inspect',
    visible.value.map((r) => r.task.id),
    row.task.id,
  );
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
const risk = computed(() => props.stats.critical.length > 0);
</script>

<template>
  <div class="summary card">
    <section class="rates">
      <div class="block-label">
        Pass rate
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
        Paired change
        <button class="icon compact" aria-label="Explain paired change" @click="emit('method')">
          <Info />
        </button>
      </div>
      <div
        class="effect-number"
        :class="{ positive: (stats.delta ?? 0) > 0, negative: (stats.delta ?? 0) < 0 }"
      >
        {{ diff(stats.delta, false) }}<span v-if="stats.delta !== null"> pp</span>
      </div>
      <div v-if="stats.interval" class="interval">
        <div
          class="ci-track"
          role="img"
          :aria-label="
            '95% interval from ' + diff(stats.interval[0]) + ' to ' + diff(stats.interval[1])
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
          <span>95% interval</span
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
        Decision
        <button v-if="stats.p !== null" class="text-button small" @click="emit('method')">
          p {{ stats.p < 0.001 ? '' : '= ' }}{{ probability(stats.p) }} <Info />
        </button>
      </div>
      <h3 class="decision-title">
        <ShieldAlert v-if="risk" class="warning" /><ShieldCheck
          v-else-if="stats.verdict === 'better'"
          class="positive"
        /><CircleX v-else-if="stats.verdict === 'worse'" class="negative" /><Info
          v-else
          class="accent"
        />
        {{ risk && run.status === 'complete' ? 'Hold for review' : verdictTitle[stats.verdict] }}
      </h3>
      <template v-if="risk && run.status === 'complete'">
        <p>
          {{ verdictTitle[stats.verdict] }}. The candidate missed
          {{ stats.critical.length }} critical {{ stats.critical.length === 1 ? 'task' : 'tasks' }}.
        </p>
        <button class="text-button" @click="criticalOnly">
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
  </div>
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
            placeholder="Search tasks"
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
            <th>Change</th>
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
                <span v-else class="tiny">{{
                  r.pairs.some((p) => p[side].error)
                    ? 'Unscored'
                    : r.pairs.some((p) => p[side].state === 'running')
                      ? 'Running'
                      : 'Queued'
                }}</span>
              </div>
            </td>
            <td>
              <span class="outcome" :class="r.outcome"
                ><component :is="changeIcon[r.outcome]" />{{ changeName[r.outcome] }}</span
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
