<script setup lang="ts">
import { computed } from 'vue';
import {
  ArrowRight,
  Check,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  Equal,
  Hourglass,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  Square,
  X,
} from '@lucide/vue';
import type { ListEntry, Summary } from '../shared/contract.js';
import { sides } from '../shared/contract.js';
import { answers, busy, dateText, diff, factorName, probability, rate } from './ui.js';
import Hint from './Hint.vue';
/** One row per experiment, finished or not, in the given order. */
const props = defineProps<{ entries: ListEntry[] }>();
defineEmits<{ open: [id: string] }>();
const finished = computed(() => props.entries.filter((e) => e.summary));
const icons = { better: Check, worse: X, tie: Equal, inconclusive: CircleHelp };
const progress = {
  queued: { title: 'Waiting for its turn', tone: 'neutral', icon: Hourglass },
  running: { title: 'Running', tone: 'lilac', icon: RotateCw },
  incomplete: { title: 'Stopped early', tone: 'amber', icon: CircleAlert },
  cancelled: { title: 'Cancelled', tone: 'neutral', icon: Square },
  // A finished experiment always has a summary, so this is only a fallback.
  complete: { title: 'Finished', tone: 'neutral', icon: Check },
};
const models = ({ summary, telemetry }: ListEntry) => {
  const both = summary ?? telemetry;
  return both && ([both.baseline.model, both.candidate.model] as const);
};
/** The fewest changed tasks, all in one direction, that bring p below 0.05. */
const NEEDED = 6;
function why({ verdict, gains, losses }: Summary) {
  if (verdict === 'tie') return 'No task changed';
  if (verdict !== 'inconclusive') return 'Unlikely to be chance';
  if (gains && losses) return 'Tasks went both ways';
  return `Too few changes, needs ${NEEDED}`;
}
// One shared scale, so the ranges can be compared from row to row.
const scale = computed(() => {
  const values = finished.value.flatMap((e) => [...(e.summary?.interval ?? []), e.delta ?? 0]);
  const low = Math.min(-0.1, Math.floor(Math.min(...values) * 10) / 10);
  const high = Math.max(0.1, Math.ceil(Math.max(...values) * 10) / 10);
  return (v: number) => (100 * (v - low)) / (high - low) + '%';
});
</script>
<template>
  <div class="card comparisons">
    <div v-if="finished.length" class="comparison-head">
      <span class="wide-only">What changed</span>
      <Hint label="Before and after"
        >Share of runs that passed. The top bar is before the change, the bottom bar is after.</Hint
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
    <button
      v-for="e in entries"
      :key="e.id"
      class="comparison"
      :class="{ unfinished: !e.summary }"
      @click="$emit('open', e.id)"
    >
      <span class="comparison-name">
        <span class="factors">
          <template v-if="e.summary"
            ><span v-for="f in e.summary.factors" :key="f" class="tag lilac">{{
              factorName[f]
            }}</span></template
          >
          <span v-else class="tag" :class="progress[e.status].tone"
            ><component :is="progress[e.status].icon" :class="{ spin: e.status === 'running' }"
          /></span>
        </span>
        <b>{{ e.name }}</b>
        <small class="muted"
          ><template v-if="models(e)"
            >{{ models(e)![0]
            }}<template v-if="models(e)![0] !== models(e)![1]">
              <ArrowRight class="to" /> {{ models(e)![1] }}</template
            ></template
          ><template v-if="e.mode === 'rescore'"> · Rescored</template
          ><span v-if="!e.sample" class="when">{{ dateText(e.createdAt) }}</span></small
        >
      </span>
      <template v-if="e.summary">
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
              >{{ e.summary.criticalBefore }} <ArrowRight class="to" /><span class="sr-only"
                >to</span
              >
              {{ e.summary.critical }} of {{ e.summary.criticalTotal }}</small
            ></span
          >
        </span>
      </template>
      <span v-else class="comparison-progress">
        <span class="between"
          ><b>{{ progress[e.status].title }}</b
          ><span class="muted">{{ e.finished }} of {{ e.total }} runs finished</span></span
        >
        <progress
          v-if="busy(e.status)"
          :aria-label="e.name + ' progress'"
          :value="e.finished"
          :max="e.total"
        />
        <small v-else class="muted"
          >No verdict without every run. Open it to see what happened.</small
        >
      </span>
      <ChevronRight class="arrow" />
    </button>
  </div>
</template>
