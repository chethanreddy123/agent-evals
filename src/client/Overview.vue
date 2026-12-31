<script setup lang="ts">
import { computed } from 'vue';
import {
  ArrowRight,
  Check,
  ChevronRight,
  CircleHelp,
  Equal,
  ShieldAlert,
  ShieldCheck,
  X,
} from '@lucide/vue';
import type { ListEntry, Summary } from '../shared/contract.js';
import { sides } from '../shared/contract.js';
import { answers, busy, diff, probability, rate } from './ui.js';
import Hint from './Hint.vue';
const props = defineProps<{ entries: ListEntry[] }>();
defineEmits<{ open: [id: string] }>();
type Finished = ListEntry & { summary: Summary };
const finished = computed(() => props.entries.filter((e): e is Finished => e.summary !== null));
const running = computed(() => props.entries.filter((e) => busy(e.status)));
const factors = ['skill', 'model', 'memory', 'tools'] as const;
const factorName = { model: 'Model', skill: 'Skill', memory: 'Memory', tools: 'Tools' };
const icons = { better: Check, worse: X, tie: Equal, inconclusive: CircleHelp };
const order = (e: Finished) => factors.indexOf(e.summary.factors[0] ?? 'tools');
const recorded = computed(() =>
  // Array sort is stable, so entries with the same change keep their order.
  finished.value.filter((e) => e.sample).sort((a, b) => order(a) - order(b)),
);
const groups = computed(() =>
  [
    { title: 'Recorded comparisons', items: recorded.value },
    { title: 'Your experiments', items: finished.value.filter((e) => !e.sample) },
  ].filter((g) => g.items.length),
);
const runs = computed(() => recorded.value.reduce((sum, e) => sum + e.total, 0));

/** The fewest changed tasks, all in one direction, that bring p below 0.05. */
const NEEDED = 6;
function why({ verdict, gains, losses }: Summary) {
  if (verdict === 'tie') return 'No task changed';
  if (verdict !== 'inconclusive') return 'Unlikely to be chance';
  if (gains && losses) return 'Tasks went both ways';
  return `Too few changes, needs ${NEEDED}`;
}
const slower = ({ time }: Summary) =>
  time && time.baseline > 0 && time.candidate / time.baseline >= 1.5
    ? ` Took ${(time.candidate / time.baseline).toFixed(1)}× as long.`
    : '';
const cards = computed(() =>
  factors.flatMap((factor) => {
    const all = recorded.value.filter(
      (e) => e.summary.factors.length === 1 && e.summary.factors[0] === factor,
    );
    if (!all.length) return [];
    if (all.length === 1) {
      const { summary, delta } = all[0]!;
      return {
        factor,
        title: answers[summary.verdict].title,
        text: `${summary.gains} tasks up, ${summary.losses} down (${diff(delta)}).${slower(summary)}`,
      };
    }
    const count = (test: (e: Finished) => boolean) => all.filter(test).length;
    const worse = all.reduce((n, e) => n + e.summary.losses, 0);
    return {
      factor,
      title: `Higher score on ${count((e) => (e.delta ?? 0) > 0)} of ${all.length} models`,
      text:
        (worse ? `${worse} task results got worse.` : 'No task got worse.') +
        ` Fewer critical misses on ${count((e) => e.summary.critical < e.summary.criticalBefore)} of ${all.length}.`,
    };
  }),
);
// One shared scale, so the ranges can be compared from row to row.
const scale = computed(() => {
  const values = finished.value.flatMap((e) => [...(e.summary.interval ?? []), e.delta ?? 0]);
  const low = Math.min(-0.1, Math.floor(Math.min(...values) * 10) / 10);
  const high = Math.max(0.1, Math.ceil(Math.max(...values) * 10) / 10);
  return (v: number) => (100 * (v - low)) / (high - low) + '%';
});
</script>
<template>
  <div class="overview-intro">
    <h1>Experiments</h1>
    <p v-if="runs">
      An appointment agent reads a customer’s text and decides what to do. Each row tests one change
      on the same tasks. {{ runs }} real runs in total.
    </p>
    <p v-else>Each row tests one change on the same tasks. Open a row to see why.</p>
  </div>
  <section v-if="running.length" class="overview-group" aria-live="polite">
    <button v-for="e in running" :key="e.id" class="card running" @click="$emit('open', e.id)">
      <span class="between"
        ><b>{{ e.name }}</b
        ><span class="muted">{{
          e.status === 'queued' && !e.finished
            ? 'Waiting for its turn'
            : `${e.finished} of ${e.total} runs finished`
        }}</span></span
      >
      <progress :aria-label="e.name + ' progress'" :value="e.finished" :max="e.total" />
    </button>
  </section>
  <section v-if="recorded.length > 1" class="learned" aria-labelledby="learned-title">
    <h2 id="learned-title">Key findings</h2>
    <div class="takeaways">
      <article v-for="c in cards" :key="c.factor" class="card">
        <span class="tag lilac">{{ factorName[c.factor] }}</span>
        <h3>{{ c.title }}</h3>
        <p>{{ c.text }}</p>
      </article>
    </div>
  </section>
  <section v-for="g in groups" :key="g.title" class="overview-group">
    <h2>
      {{ g.title }} <span class="count">{{ g.items.length }}</span>
    </h2>
    <div class="card comparisons">
      <div class="comparison-head">
        <span class="wide-only">What changed</span>
        <Hint label="Before and after"
          >Share of runs that passed. The top bar is before the change, the bottom bar is
          after.</Hint
        >
        <Hint label="Difference and range"
          >After minus before, in percentage points. The smaller numbers show where the real
          difference is likely to be (95% range).</Hint
        >
        <Hint label="Verdict"
          ><b>Better</b> means the gain is unlikely to be luck. <b>Not proven</b> means it could be
          luck. <b>p</b>&nbsp;is the chance of a split this uneven if the change did nothing. Below
          0.05 counts.</Hint
        >
        <Hint label="Critical misses"
          >Critical tasks failed at least once, before → after. One miss after the change holds the
          release.</Hint
        >
      </div>
      <button v-for="e in g.items" :key="e.id" class="comparison" @click="$emit('open', e.id)">
        <span class="comparison-name">
          <span class="factors"
            ><span v-for="f in e.summary.factors" :key="f" class="tag lilac">{{
              factorName[f]
            }}</span></span
          >
          <b>{{ e.name }}</b>
          <small class="muted"
            >{{ e.summary.baseline.model
            }}<template v-if="e.summary.baseline.model !== e.summary.candidate.model">
              <ArrowRight /> {{ e.summary.candidate.model }}</template
            ><template v-if="e.mode === 'rescore'"> · Rescored</template></small
          >
        </span>
        <span class="before-after">
          <span v-for="side in sides" :key="side" class="mini-rate">
            <span class="sr-only">{{ side === 'baseline' ? 'Before' : 'After' }}</span>
            <span class="bar"
              ><span :class="side" :style="{ width: e.summary[side].rate * 100 + '%' }"
            /></span>
            <strong>{{ rate(e.summary[side].rate) }}</strong>
          </span>
        </span>
        <span class="comparison-delta" :class="e.summary.verdict">
          <span class="delta-text"
            ><strong>{{ diff(e.delta) }}</strong
            ><small v-if="e.summary.interval" class="muted"
              ><span class="sr-only">likely range </span>{{ diff(e.summary.interval[0], false) }} to
              {{ diff(e.summary.interval[1], false) }}</small
            ></span
          >
          <span v-if="e.summary.interval" class="range" aria-hidden="true">
            <i class="zero" :style="{ left: scale(0) }" />
            <i
              class="span"
              :style="{
                left: scale(e.summary.interval[0]),
                width: `calc(${scale(e.summary.interval[1])} - ${scale(e.summary.interval[0])})`,
              }"
            />
            <i class="mark" :style="{ left: scale(e.delta!) }" />
          </span>
        </span>
        <span class="comparison-answer">
          <span class="verdict-line"
            ><span class="tag" :class="answers[e.summary.verdict].tone"
              ><component :is="icons[e.summary.verdict]" />{{
                answers[e.summary.verdict].title
              }}</span
            >
            <small class="muted"
              >p {{ e.summary.p < 0.001 ? '' : '= ' }}{{ probability(e.summary.p) }}</small
            ></span
          >
          <small
            >{{ e.summary.gains }} up, {{ e.summary.losses }} down. {{ why(e.summary) }}.</small
          >
        </span>
        <span
          class="comparison-critical"
          :class="!e.summary.criticalTotal ? 'muted' : e.summary.critical ? 'warning' : 'positive'"
        >
          <CircleHelp v-if="!e.summary.criticalTotal" /><ShieldAlert
            v-else-if="e.summary.critical"
          /><ShieldCheck v-else />
          <span v-if="!e.summary.criticalTotal"
            ><b>Not checked</b> <small>No critical tasks</small></span
          >
          <span v-else
            ><b>{{ e.summary.critical ? 'Hold release' : 'None missed' }}</b>
            <small
              >{{ e.summary.criticalBefore }} <span aria-hidden="true">→</span
              ><span class="sr-only">to</span> {{ e.summary.critical }} of
              {{ e.summary.criticalTotal }}</small
            ></span
          >
        </span>
        <ChevronRight class="arrow" />
      </button>
    </div>
  </section>
  <p v-if="finished.length" class="reading">
    <b>p</b> asks: if the change did nothing, how often would we see a split at least this uneven?
    <b>Better</b> needs p below 0.05 and a range fully above zero (the thin line).
    <b>Hold release</b> means at least one critical task failed.
    <template v-if="recorded.length > 1"
      >With {{ recorded.length }} tests, one p near 0.05 is weak evidence alone.</template
    >
  </p>
</template>
