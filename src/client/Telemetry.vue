<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowRight, Calculator, ChevronRight, Info } from '@lucide/vue';
import type { ListEntry, SideTelemetry, Telemetry } from '../shared/contract.js';
import { MAX_CELLS, sides } from '../shared/contract.js';
import { factorName, format, time } from './ui.js';
import { modelName, modelPlace } from './models.js';

const props = defineProps<{ entries: ListEntry[]; limit?: number | null }>();
defineEmits<{ open: [id: string] }>();
type Measured = ListEntry & { telemetry: Telemetry };
const measured = computed(() =>
  props.entries.filter(
    (e): e is Measured =>
      e.telemetry !== null && e.telemetry.baseline.runs + e.telemetry.candidate.runs > 0,
  ),
);
const all = computed(() => measured.value.flatMap((e) => sides.map((s) => e.telemetry[s])));
const add = (list: SideTelemetry[], key: 'runs' | 'calls' | 'input' | 'output' | 'elapsed') =>
  list.reduce((n, s) => n + s[key], 0);
const fees = computed(() => measured.value.reduce((n, e) => n + (e.telemetry.fee ?? 0), 0));
const unpriced = computed(() => measured.value.filter((e) => e.telemetry.fee === null).length);
const usd = (n: number | null) =>
  n === null ? 'No price' : n > 0 && n < 0.01 ? 'Under $0.01' : '$' + n.toFixed(2);
const compact = (n: number) =>
  new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const perThousand = (s: SideTelemetry) =>
  s.fee === null || !s.runs ? null : (s.fee / s.runs) * 1000;
const average = (s: SideTelemetry) => (s.runs ? s.elapsed / s.runs : null);
const changed = (e: Measured) => {
  const [before, after] = [perThousand(e.telemetry.baseline), perThousand(e.telemetry.candidate)];
  if (!before || after === null) return null;
  const percent = Math.round((after / before - 1) * 100);
  return percent === 0 ? 'same' : `${percent > 0 ? '+' : '−'}${Math.abs(percent)}%`;
};

// The estimate reuses the largest skill test of each model, half of its runs with the skill.
const options = computed(() => {
  const list = new Map<string, { runs: number; perRun: number | null; ms: number }>();
  for (const e of measured.value) {
    if (e.summary?.factors.join() !== 'skill') continue;
    const both = sides.map((s) => e.telemetry[s]);
    const runs = add(both, 'runs');
    const { model } = both[0]!;
    if (runs > (list.get(model)?.runs ?? 0))
      list.set(model, {
        runs,
        perRun: e.telemetry.fee === null ? null : e.telemetry.fee / runs,
        ms: add(both, 'elapsed') / runs,
      });
  }
  return new Map([...list].sort(([a], [b]) => modelPlace(a) - modelPlace(b)));
});
const chosen = ref('');
const model = computed({
  get: () => (options.value.has(chosen.value) ? chosen.value : [...options.value.keys()][0]!),
  set: (id) => (chosen.value = id),
});
const tasks = ref(24);
const repeats = ref(2);
const runs = computed(() => tasks.value * repeats.value * 2);
const allowed = computed(
  () => Number.isInteger(tasks.value) && tasks.value > 0 && runs.value <= MAX_CELLS,
);
const estimate = computed(() => {
  const base = options.value.get(model.value);
  if (!base || !allowed.value) return null;
  return {
    fee: base.perRun === null ? null : base.perRun * runs.value,
    minutes: Math.max(1, Math.round((base.ms * runs.value) / 60000)),
  };
});
</script>
<template>
  <div class="overview-intro">
    <h1>Telemetry</h1>
    <p>What the tests cost. Tokens, time and fees are measured on every run.</p>
  </div>
  <dl class="tiles">
    <div class="card">
      <dt>Model fees</dt>
      <dd>{{ usd(fees) }}</dd>
      <dd class="detail">
        {{ measured.length }} experiments{{ unpriced ? `, ${unpriced} without a price` : '' }}
      </dd>
    </div>
    <div class="card">
      <dt>Agent runs</dt>
      <dd>{{ format(add(all, 'runs')) }}</dd>
      <dd class="detail">{{ format(add(all, 'calls')) }} model calls</dd>
    </div>
    <div class="card">
      <dt>Tokens in</dt>
      <dd>{{ compact(add(all, 'input')) }}</dd>
      <dd class="detail">Mostly the agent’s own instructions</dd>
    </div>
    <div class="card">
      <dt>Tokens out</dt>
      <dd>{{ compact(add(all, 'output')) }}</dd>
      <dd class="detail">Answers and reasoning</dd>
    </div>
  </dl>
  <section>
    <h2>Cost by experiment</h2>
    <div class="card scroll" role="region" aria-label="Cost of each experiment" tabindex="0">
      <table>
        <thead>
          <tr>
            <th scope="col">Experiment</th>
            <th scope="col">Runs</th>
            <th scope="col">Tokens in</th>
            <th scope="col">Tokens out</th>
            <th scope="col">Average time per run</th>
            <th scope="col">Fee per 1,000 runs</th>
            <th scope="col">Total fee</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="e in measured" :key="e.id">
            <th scope="row">
              <button class="name" @click="$emit('open', e.id)">
                <span
                  >{{ e.name
                  }}<small
                    >{{
                      e.summary
                        ? e.summary.factors.map((f) => factorName[f]).join(' + ') + ' changed'
                        : `${e.finished} of ${e.total} runs finished`
                    }}
                    · {{ modelName(e.telemetry.baseline.model)
                    }}{{
                      e.telemetry.candidate.model === e.telemetry.baseline.model
                        ? ''
                        : ' to ' + modelName(e.telemetry.candidate.model)
                    }}</small
                  ></span
                ><ChevronRight />
              </button>
            </th>
            <td>{{ e.telemetry.baseline.runs + e.telemetry.candidate.runs }}</td>
            <td>{{ format(e.telemetry.baseline.input + e.telemetry.candidate.input) }}</td>
            <td>{{ format(e.telemetry.baseline.output + e.telemetry.candidate.output) }}</td>
            <td>
              <span class="pair"
                >{{ time(average(e.telemetry.baseline)) }}<ArrowRight aria-label="to" />{{
                  time(average(e.telemetry.candidate))
                }}</span
              >
            </td>
            <td>
              <span v-if="e.telemetry.fee === 0" class="muted">Free, runs locally</span>
              <span v-else-if="e.telemetry.fee === null" class="muted">No price</span>
              <span v-else class="pair"
                >{{ usd(perThousand(e.telemetry.baseline)) }}<ArrowRight aria-label="to" />{{
                  usd(perThousand(e.telemetry.candidate))
                }}<b v-if="changed(e)">{{ changed(e) }}</b></span
              >
            </td>
            <td>
              <strong>{{ usd(e.telemetry.fee) }}</strong>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
  <section v-if="options.size" class="card estimate">
    <h2><Calculator />Estimate your next test</h2>
    <div class="inputs">
      <label
        >Model<select v-model="model">
          <option v-for="id in options.keys()" :key="id" :value="id">{{ modelName(id) }}</option>
        </select></label
      >
      <label>Tasks<input v-model.number="tasks" type="number" min="1" max="50" /></label>
      <label
        >Repeats<select v-model="repeats">
          <option v-for="n in 5" :key="n" :value="n">{{ n }}</option>
        </select></label
      >
      <p class="answer" aria-live="polite">
        <template v-if="estimate"
          ><strong>{{ estimate.fee === 0 ? 'Free' : 'About ' + usd(estimate.fee) }}</strong
          ><span>{{ runs }} runs · about {{ estimate.minutes }} min</span></template
        ><span v-else>Choose up to {{ MAX_CELLS }} runs. Tasks × repeats × 2 agents.</span>
      </p>
    </div>
  </section>
  <p class="notice">
    <Info /><span
      >Fees are measured tokens × the list price stored with each run. They are estimates, not
      invoices. Your server and people’s time are not included.<template v-if="limit">
        Each experiment stops at about ${{ limit.toFixed(2) }}.</template
      ></span
    >
  </p>
</template>
<style scoped>
.tiles {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
  margin: 24px 0 0;
}
.tiles .card {
  padding: 18px 20px;
}
dt {
  color: var(--ink-2);
  font-size: 13.5px;
}
dd {
  margin: 4px 0 2px;
  font-size: 30px;
  font-weight: 660;
  letter-spacing: -0.03em;
}
.tiles .detail {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
  font-weight: 400;
  letter-spacing: 0;
}
section {
  margin-top: 30px;
}
h2 {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 12px;
  font-size: 19px;
}
.scroll {
  overflow-x: auto;
}
table {
  width: 100%;
  min-width: 940px;
  border-collapse: collapse;
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
}
th,
td {
  padding: 12px 14px;
  text-align: left;
  white-space: nowrap;
}
thead th {
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 560;
  background: var(--soft);
}
tbody tr {
  border-top: 1px solid var(--hair);
}
tbody th {
  padding: 4px 6px;
  font-weight: 400;
}
.name {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px;
  border-radius: 8px;
  text-align: left;
  font-size: 14px;
  font-weight: 600;
}
.name:hover {
  background: var(--soft);
}
.name small {
  display: block;
  color: var(--muted);
  font-size: 12.5px;
  font-weight: 420;
}
.name svg {
  width: 15px;
  color: var(--muted);
}
.pair {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.pair svg {
  width: 13px;
  height: 13px;
  color: var(--muted);
}
.pair b {
  margin-left: 4px;
  color: var(--ink-2);
  font-weight: 560;
}
.estimate {
  padding: 20px;
}
.inputs {
  display: grid;
  grid-template-columns: 220px 110px 110px minmax(0, 1fr);
  align-items: end;
  gap: 14px;
}
select,
input {
  height: 42px;
}
.answer {
  display: grid;
  padding-left: 10px;
}
.answer strong {
  font-size: 22px;
}
.answer span {
  color: var(--ink-2);
  font-size: 13.5px;
}
.notice {
  margin-top: 20px;
}
@media (max-width: 860px) {
  .tiles {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .inputs {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .inputs label:first-child,
  .answer {
    grid-column: 1 / -1;
  }
}
</style>
