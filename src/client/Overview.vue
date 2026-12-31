<script setup lang="ts">
import { computed } from 'vue';
import type { ListEntry, Summary } from '../shared/contract.js';
import { sides } from '../shared/contract.js';
import { answers, diff, factorName, format } from './ui.js';
import { isStore, modelPlace } from './models.js';
import Comparisons from './Comparisons.vue';
const props = defineProps<{ entries: ListEntry[] }>();
defineEmits<{ open: [id: string] }>();
type Finished = ListEntry & { summary: Summary };
const factors = ['skill', 'model', 'memory', 'tools'] as const;
const order = (e: Finished) => factors.indexOf(e.summary.factors[0] ?? 'tools');
const recorded = computed(() =>
  // Array sort is stable, so entries with the same change keep their order.
  props.entries
    .filter((e): e is Finished => e.sample && e.summary !== null)
    .sort((a, b) => order(a) - order(b)),
);
// Different tasks give different scores, so the two jobs are never added up.
const desk = computed(() => recorded.value.filter((e) => !isStore(e)));
const store = computed(() => {
  const place = (e: Finished) => modelPlace(e.summary.candidate.model);
  return recorded.value.filter(isStore).sort((a, b) => order(a) - order(b) || place(a) - place(b));
});
const storeModels = computed(
  () => new Set(store.value.flatMap((e) => sides.map((s) => e.summary[s].model))).size,
);
const runs = computed(() => recorded.value.reduce((sum, e) => sum + e.total, 0));
const slower = ({ time }: Summary) =>
  time && time.baseline > 0 && time.candidate / time.baseline >= 1.5
    ? ` Took ${(time.candidate / time.baseline).toFixed(1)}× as long.`
    : '';
const findings = (entries: Finished[], title: (all: Finished[]) => string) =>
  factors.flatMap((factor) => {
    const all = entries.filter(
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
      title: title(all),
      text:
        (worse ? `${worse} task results got worse.` : 'No task got worse.') +
        ` Fewer critical misses on ${count((e) => e.summary.critical < e.summary.criticalBefore)} of ${all.length}.`,
    };
  });
const cards = computed(() =>
  findings(desk.value, (all) => {
    const higher = all.filter((e) => (e.delta ?? 0) > 0).length;
    return `Higher score on ${higher} of ${all.length} models`;
  }),
);
const storeCards = computed(() =>
  findings(store.value, (all) => {
    const better = all.filter((e) => e.summary.verdict === 'better').length;
    return better
      ? `Clearly better on ${better} of ${all.length} models`
      : `No clear gain on any of ${all.length} models`;
  }),
);
</script>
<template>
  <div class="overview-intro">
    <h1>Recorded results</h1>
    <p>
      {{ recorded.length }} comparisons that ran earlier with real Hermes sessions,
      {{ format(runs) }} runs in total. Each tests one change to an agent, and is kept here as an
      example and as evidence.
    </p>
  </div>
  <section v-if="desk.length > 1" class="learned" aria-labelledby="learned-title">
    <h2 id="learned-title">Key findings</h2>
    <p v-if="store.length" class="group-note">
      From the {{ desk.length }} appointment desk comparisons.
    </p>
    <div class="takeaways">
      <article v-for="c in cards" :key="c.factor" class="card">
        <span class="tag lilac">{{ factorName[c.factor] }}</span>
        <h3>{{ c.title }}</h3>
        <p>{{ c.text }}</p>
      </article>
    </div>
  </section>
  <section class="overview-group">
    <h2>
      Appointment desk <span class="count">{{ desk.length }}</span>
    </h2>
    <Comparisons :entries="desk" @open="$emit('open', $event)" />
  </section>
  <section v-if="store.length" class="overview-group">
    <h2>
      Online store <span class="count">{{ store.length }}</span>
    </h2>
    <p class="group-note">
      A second job with its own 24 tasks per test, on
      {{ storeModels === 1 ? 'the small local model' : storeModels + ' models' }}. Do not compare
      these scores with the ones above.
    </p>
    <div class="takeaways pair">
      <article v-for="c in storeCards" :key="c.factor" class="card">
        <span class="tag lilac">{{ factorName[c.factor] }}</span>
        <h3>{{ c.title }}</h3>
        <p>{{ c.text }}</p>
      </article>
    </div>
    <Comparisons :entries="store" @open="$emit('open', $event)" />
  </section>
  <p class="reading">
    <b>p</b> asks: if the change did nothing, how often would we see a split at least this uneven?
    <b>Better</b> needs p below 0.05 and a range fully above zero (the thin line).
    <b>Hold release</b> means at least one critical task failed.
    <template v-if="recorded.length > 1"
      >With {{ recorded.length }} tests, one p near 0.05 is weak evidence alone.</template
    >
  </p>
</template>
