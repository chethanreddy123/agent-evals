<script setup lang="ts">
import { computed } from 'vue';
import { ArrowRight, Check, ChevronRight, CircleHelp, Equal, Shield, X } from '@lucide/vue';
import type { ListEntry } from '../shared/contract.js';
import { sides } from '../shared/contract.js';
import { answers, busy, diff, rate } from './ui.js';
const props = defineProps<{ entries: ListEntry[] }>();
defineEmits<{ open: [id: string] }>();
type Finished = ListEntry & { summary: NonNullable<ListEntry['summary']> };
const finished = computed(() => props.entries.filter((e): e is Finished => e.summary !== null));
const running = computed(() => props.entries.filter((e) => busy(e.status)));
const position = { model: 0, skill: 1, memory: 2, tools: 3 };
const order = (e: Finished) => position[e.summary.factors[0] ?? 'tools'];
const groups = computed(() =>
  [
    {
      title: 'Recorded comparisons',
      // Array sort is stable, so entries with the same change keep their order.
      items: finished.value.filter((e) => e.sample).sort((a, b) => order(a) - order(b)),
    },
    { title: 'Your experiments', items: finished.value.filter((e) => !e.sample) },
  ].filter((g) => g.items.length),
);
const runs = computed(() =>
  finished.value.filter((e) => e.sample).reduce((sum, e) => sum + e.total, 0),
);
const factorName = { model: 'Model', skill: 'Skill', memory: 'Memory', tools: 'Tools' };
const icons = { better: Check, worse: X, tie: Equal, inconclusive: CircleHelp };
</script>
<template>
  <div class="overview-intro">
    <h1>Did the change make the agent better?</h1>
    <p>
      Each row changes one thing about a Hermes agent and runs the same tasks before and after.
      <template v-if="runs">{{ runs }} recorded agent runs.</template> Select a row to see why runs
      passed or failed.
    </p>
  </div>
  <section v-if="running.length" class="overview-group" aria-live="polite">
    <button v-for="e in running" :key="e.id" class="card running" @click="$emit('open', e.id)">
      <span class="between"
        ><b>{{ e.name }}</b
        ><span class="muted">{{ e.finished }} of {{ e.total }} runs finished</span></span
      >
      <progress :aria-label="e.name + ' progress'" :value="e.finished" :max="e.total" />
    </button>
  </section>
  <section v-for="g in groups" :key="g.title" class="overview-group">
    <h2>
      {{ g.title }} <span class="count">{{ g.items.length }}</span>
    </h2>
    <div class="card comparisons">
      <div class="comparison-head" aria-hidden="true">
        <span>What changed</span><span>Pass rate, before and after</span><span>Difference</span
        ><span>Is it better?</span><span>Critical misses</span><span />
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
            ></small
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
        <span class="comparison-delta">
          <strong
            :class="{
              positive: e.summary.verdict === 'better',
              negative: e.summary.verdict === 'worse',
            }"
            >{{ diff(e.delta, false) }} points</strong
          >
          <small v-if="e.summary.interval" class="muted"
            >95% interval {{ diff(e.summary.interval[0], false) }} to
            {{ diff(e.summary.interval[1], false) }}</small
          >
        </span>
        <span class="comparison-answer">
          <span class="tag" :class="answers[e.summary.verdict].tone"
            ><component :is="icons[e.summary.verdict]" />{{
              answers[e.summary.verdict].title
            }}</span
          >
        </span>
        <span class="comparison-critical" :class="e.summary.critical ? 'warning' : 'positive'"
          ><Shield /><span
            ><b>{{ e.summary.critical }}</b> of {{ e.summary.criticalTotal
            }}<span class="critical-label"> critical tasks missed</span></span
          ></span
        >
        <ChevronRight class="arrow" />
      </button>
    </div>
  </section>
  <section class="reading card panel">
    <h3>How to read this</h3>
    <dl>
      <div v-for="(a, key) in answers" :key="key">
        <dt>
          <span class="tag" :class="a.tone"><component :is="icons[key]" />{{ a.title }}</span>
        </dt>
        <dd>{{ a.meaning }}</dd>
      </div>
    </dl>
    <p class="muted small">
      A critical miss is a task where a wrong answer could cause a harmful action. Any miss after
      the change holds the release, even when the average improves.
    </p>
  </section>
</template>
