<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowUpRight, Info } from '@lucide/vue';
import type { Experiment, Cell } from '../shared/contract.js';
import { sides } from '../shared/contract.js';
import type { Comparison } from '../shared/analysis.js';
import { diagnose, fieldChecks } from '../shared/diagnostics.js';
const props = defineProps<{ run: Experiment; stats: Comparison }>();
const emit = defineEmits<{ examples: [cells: Cell[]] }>();
const items = computed(() => (props.run.status === 'complete' ? diagnose(props.stats.rows) : []));
const fields = computed(() =>
  props.run.status === 'complete' ? fieldChecks(props.stats.rows) : [],
);
const selected = ref('');
const example = computed(
  () => fields.value.find((x) => x.field === selected.value) ?? fields.value[0],
);
</script>
<template>
  <section class="stack">
    <section class="sensitivity card" v-if="example">
      <div class="scenario">
        <h2>What if only one field counted?</h2>
        <label
          >Score only
          <select
            aria-label="Field to score in isolation"
            :value="example.field"
            @change="selected = ($event.target as HTMLSelectElement).value"
          >
            <option v-for="field in fields" :key="field.field" :value="field.field">
              {{ field.field }}
            </option>
          </select>
        </label>
        <p class="caption">
          Uses the saved answers that need this field. The real scores do not change.
        </p>
      </div>
      <article v-for="side in sides" :key="side" :class="side">
        <h3><span class="dot" />{{ run.spec[side].name }}</h3>
        <div class="measure">
          <span>All checks</span>
          <div class="bar">
            <div
              :class="side"
              :style="{ width: (100 * example[side].full) / example[side].total + '%' }"
            />
          </div>
          <b>{{ example[side].full }} / {{ example[side].total }}</b>
        </div>
        <div class="measure">
          <span>Field only</span>
          <div class="bar">
            <div
              :class="side"
              :style="{ width: (100 * example[side].alone) / example[side].total + '%' }"
            />
          </div>
          <b>{{ example[side].alone }} / {{ example[side].total }}</b>
        </div>
        <button
          v-if="example[side].hidden.length"
          class="text-button small"
          @click="emit('examples', example[side].hidden)"
        >
          Inspect {{ example[side].hidden.length }}
          {{ example[side].hidden.length === 1 ? 'task' : 'tasks' }} with hidden failures
          <span class="sr-only">for {{ run.spec[side].name }}</span
          ><ArrowUpRight />
        </button>
        <p v-else class="caption">No failures hidden on these tasks.</p>
      </article>
    </section>
    <div class="chunk">
      <h2>Failure patterns</h2>
      <p class="muted">
        How many tasks failed each check. A task counts once per row, and can be in several rows.
      </p>
    </div>
    <p v-if="run.status !== 'complete'" class="notice">
      <Info />Complete both sides of every task to compare failure patterns.
    </p>
    <template v-else>
      <div class="card breakdown">
        <div class="breakdown-row labels">
          <b>Check</b
          ><b v-for="side in sides" :key="side"
            ><span class="dot" :class="side" />{{ run.spec[side].name }}</b
          ><b class="delta">Change</b>
        </div>
        <div
          v-for="item in items"
          :key="item.id"
          class="breakdown-row"
          :class="{ direction: item.id.startsWith('flip-') }"
        >
          <div>
            <b>{{ item.title }}</b>
            <p>{{ item.description }}</p>
          </div>
          <div v-for="side in sides" :key="side">
            <button
              v-if="item[side].length"
              :aria-label="
                [
                  run.spec[side].name,
                  item.title,
                  item.description,
                  item[side].length,
                  '/',
                  item.eligible,
                  'tasks',
                ].join(' ')
              "
              @click="emit('examples', item[side])"
            >
              <span class="rate-count">{{ item[side].length }} / {{ item.eligible }}</span
              ><ArrowUpRight />
            </button>
            <span class="quiet" v-else>0 / {{ item.eligible }}</span>
          </div>
          <span
            class="delta"
            :class="
              item.baseline.length > item.candidate.length
                ? 'positive'
                : item.candidate.length > item.baseline.length
                  ? 'negative'
                  : 'muted'
            "
          >
            {{
              item.baseline.length === item.candidate.length
                ? 'No change'
                : Math.abs(item.candidate.length - item.baseline.length) +
                  (item.candidate.length < item.baseline.length ? ' fewer' : ' more')
            }}
          </span>
        </div>
      </div>
      <p v-if="items.length" class="caption">
        Select a number to see its tasks. A missing field counts as missing, not as true or false.
      </p>
      <p v-else class="muted">No applicable checks.</p>
    </template>
  </section>
</template>
<style scoped>
.sensitivity {
  display: grid;
  grid-template-columns: 1.2fr 1fr 1fr;
  padding: 22px 0;
}
.sensitivity > * {
  min-width: 0;
  padding: 0 23px;
}
.scenario label,
.sensitivity h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 570;
}
.scenario h2 {
  font-size: 18px;
}
.scenario label {
  margin: 10px 0 7px;
  font-size: 13px;
}
.scenario select {
  width: auto;
  max-width: 60%;
  min-height: 32px;
  padding: 5px 34px 5px 12px;
  font: 500 13px var(--mono);
  color: var(--primary-ink);
}
.sensitivity h3 {
  font-size: 14px;
  margin-bottom: 10px;
}
.sensitivity article {
  border-left: 1px solid var(--hair);
}
.measure {
  display: grid;
  grid-template-columns: 64px minmax(24px, 1fr) auto;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
  color: var(--muted);
  font-size: 12px;
}
.measure b {
  font: 500 12px var(--mono);
  color: var(--ink);
}
.sensitivity article .caption,
.sensitivity article button {
  margin-top: 6px;
}
/* The arrow follows the last word, also when the text takes two lines. */
.sensitivity article button {
  display: inline;
  text-align: left;
}
.sensitivity article button svg {
  display: inline;
  margin-left: 5px;
  vertical-align: -3px;
}
.delta {
  font-size: 13px;
  font-weight: 560;
}
.breakdown {
  overflow: hidden;
}
.breakdown-row {
  display: grid;
  grid-template-columns: minmax(0, 2fr) repeat(2, minmax(0, 1fr)) minmax(0, 0.55fr);
  gap: 18px;
  align-items: center;
  padding: 14px 22px;
}
.breakdown-row + .breakdown-row {
  border-top: 1px solid var(--hair);
}
.labels {
  background: #fafbfc;
  color: var(--muted);
  font-size: 13px;
}
.labels b {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.breakdown p {
  font-size: 13px;
  color: var(--muted);
  margin-top: 2px;
}
.breakdown-row.direction {
  background: #f6faff;
}
.direction > div:first-child {
  border-left: 2px solid #c5def6;
  padding-left: 12px;
}
.direction b {
  font: 500 13px var(--mono);
}
.breakdown-row button,
.quiet {
  font: 500 13px var(--mono);
  font-variant-numeric: tabular-nums;
}
.breakdown-row button {
  padding: 6px 8px;
  margin-left: -8px;
  border-radius: 6px;
  color: var(--primary-ink);
}
.breakdown-row button:hover {
  background: var(--tint);
}
.breakdown-row svg {
  width: 15px;
  height: 15px;
}
.quiet {
  color: var(--muted);
}
@media (max-width: 895px) {
  .sensitivity {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    row-gap: 16px;
  }
  .sensitivity .scenario {
    grid-column: 1/-1;
  }
  .sensitivity > article {
    border: none;
  }
  .sensitivity > article + article {
    border-left: 1px solid var(--hair);
  }
}
@media (max-width: 650px) {
  .sensitivity {
    grid-template-columns: minmax(0, 1fr);
    padding: 16px 0;
  }
  .sensitivity > * {
    padding: 0 16px;
  }
  .sensitivity > article,
  .sensitivity > article + article {
    border: none;
    border-top: 1px solid var(--hair);
    padding-top: 12px;
  }
  .breakdown-row .delta {
    display: none;
  }
  .breakdown-row {
    padding: 12px;
    grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1fr);
    gap: 8px;
  }
  .breakdown-row button,
  .quiet,
  .breakdown-row p,
  .labels {
    font-size: 11px;
  }
  .breakdown-row button {
    padding: 5px 2px;
    margin-left: -2px;
    gap: 3px;
  }
  .breakdown-row button svg,
  .labels .dot {
    display: none;
  }
}
</style>
