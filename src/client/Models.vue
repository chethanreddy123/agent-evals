<script setup lang="ts">
import { computed } from 'vue';
import { ArrowRight, ChevronRight, Cpu, Scale } from '@lucide/vue';
import type { ListEntry, ModelRate, Summary } from '../shared/contract.js';
import { sides } from '../shared/contract.js';
import { answers, factorName, rate, time } from './ui.js';
import { isStore, known, modelPlace } from './models.js';
import ModelStatus from './ModelStatus.vue';

/** Without `connected`, this is the read-only site or the offline file, which cannot check. */
const props = defineProps<{ entries: ListEntry[]; connected?: ModelRate[] }>();
defineEmits<{ open: [id: string] }>();
type Finished = ListEntry & { summary: Summary };
const factors = ['skill', 'model', 'memory', 'tools'];
const first = (e: Finished) => factors.indexOf(e.summary.factors[0] ?? 'tools');
// Scores are compared on the same tasks only, so online store tests are links without a score.
const recorded = computed(() =>
  props.entries.filter((e): e is Finished => e.sample && e.summary !== null),
);
const usedBy = (id: string, store: boolean) =>
  recorded.value
    .filter((e) => isStore(e) === store && sides.some((s) => e.summary[s].model === id))
    .sort((a, b) => first(a) - first(b));
const models = computed(() => {
  const ids = new Set(recorded.value.flatMap((e) => sides.map((s) => e.summary[s].model)));
  for (const { id } of props.connected ?? []) ids.add(id);
  // Models with results come first, then those tested on the online store only.
  const group = (id: string) => (usedBy(id, false).length ? 0 : usedBy(id, true).length ? 1 : 2);
  return [...ids]
    .sort((a, b) => group(a) - group(b) || modelPlace(a) - modelPlace(b))
    .map((id) => {
      const used = usedBy(id, false);
      return {
        id,
        info: known[id],
        rate: props.connected?.find((c) => c.id === id),
        used,
        store: usedBy(id, true),
        // Half of a model comparison belongs to each model.
        runs: used.reduce(
          (n, e) => n + (e.total * sides.filter((s) => e.summary[s].model === id).length) / 2,
          0,
        ),
        skill: used.find((e) => e.summary.factors.join() === 'skill'),
      };
    });
});
const compared = computed(() => models.value.filter((m) => m.used.length).length);
const tested = computed(() => models.value.filter((m) => m.skill));
const improved = computed(() => tested.value.filter((m) => (m.skill!.delta ?? 0) > 0).length);
const fee = (n: number | null) => (n === null ? 'Unpriced' : n === 0 ? '$0' : '$' + n.toFixed(2));
</script>
<template>
  <div class="overview-intro">
    <h1>Models</h1>
    <p>
      Same tasks, same skill, {{ compared }} models.
      <template v-if="tested.length"
        >The skill raised the score on {{ improved }} of {{ tested.length }}.</template
      >
    </p>
  </div>
  <div class="models">
    <article v-for="m in models" :key="m.id" class="card model">
      <header>
        <span class="logo"
          ><img v-if="m.info" :src="m.info.logo" alt="" width="28" height="28" /><Cpu v-else
        /></span>
        <div>
          <h2>{{ m.info?.name ?? m.id }}</h2>
          <p v-if="m.info" class="muted">
            {{ m.info.maker }} · {{ m.info.local ? 'runs on this laptop' : 'hosted API' }}
          </p>
        </div>
      </header>
      <ModelStatus
        v-if="connected"
        :id="m.id"
        :name="m.info?.name ?? m.id"
        :connected="Boolean(m.rate)"
        :free="m.rate?.inputPerMillion === 0"
      />
      <template v-if="m.skill">
        <div class="scores">
          <span v-for="side in sides" :key="side" class="mini-rate">
            <span>{{ side === 'baseline' ? 'Without skill' : 'With skill' }}</span>
            <span class="bar"
              ><span :class="side" :style="{ width: m.skill.summary[side].rate * 100 + '%' }"
            /></span>
            <strong>{{ rate(m.skill.summary[side].rate) }}</strong>
          </span>
        </div>
        <dl>
          <div>
            <dt>Verdict</dt>
            <dd>
              <span class="tag" :class="answers[m.skill.summary.verdict].tone">{{
                answers[m.skill.summary.verdict].title
              }}</span>
            </dd>
          </div>
          <div>
            <dt>Critical misses</dt>
            <dd :class="m.skill.summary.critical ? 'warning' : 'positive'">
              {{ m.skill.summary.criticalBefore }} <ArrowRight class="to" aria-label="to" />
              {{ m.skill.summary.critical }} of {{ m.skill.summary.criticalTotal }}
            </dd>
          </div>
          <div v-if="m.skill.summary.time">
            <dt>Time per run</dt>
            <dd>
              {{ time(m.skill.summary.time.baseline) }} <ArrowRight class="to" aria-label="to" />
              {{ time(m.skill.summary.time.candidate) }}
            </dd>
          </div>
          <div>
            <dt>Model fees, {{ m.skill.total }} runs</dt>
            <dd>{{ fee(m.skill.summary.fee) }}</dd>
          </div>
        </dl>
      </template>
      <p v-if="!m.used.length" class="muted">
        {{
          m.store.length
            ? 'Tested on the online store only.'
            : 'No recorded results for this model.'
        }}
      </p>
      <footer v-if="m.used.length">
        <span class="muted">{{ m.runs }} runs. Open a test:</span>
        <div>
          <button v-for="e in m.used" :key="e.id" class="text-button" @click="$emit('open', e.id)">
            {{ e.summary.factors.map((f) => factorName[f]).join(' + ')
            }}<span class="sr-only">: {{ e.name }}</span
            ><ChevronRight />
          </button>
        </div>
      </footer>
      <footer v-if="m.store.length">
        <span class="muted">Online store, other tasks:</span>
        <div>
          <button v-for="e in m.store" :key="e.id" class="text-button" @click="$emit('open', e.id)">
            {{ e.summary.factors.map((f) => factorName[f]).join(' + ')
            }}<span class="sr-only">: {{ e.name }}</span
            ><ChevronRight />
          </button>
        </div>
      </footer>
    </article>
    <aside class="card model reading-card">
      <header>
        <span class="logo"><Scale /></span>
        <h2>How to compare</h2>
      </header>
      <p>
        <b>Fair:</b> the same model with and without the skill. Both agents ran in the same
        experiment.
      </p>
      <p>
        <b>Only a hint:</b> one model against another. Those scores come from separate runs, and
        speed depends on what else was running.
      </p>
    </aside>
  </div>
</template>
<style scoped>
.models {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  margin-top: 24px;
}
.model {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 20px;
  font-variant-numeric: tabular-nums;
}
header {
  display: flex;
  align-items: center;
  gap: 13px;
}
h2 {
  font-size: 18px;
}
header p {
  font-size: 13px;
}
.logo {
  display: grid;
  place-items: center;
  flex: none;
  width: 48px;
  height: 48px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fff;
}
.scores {
  display: grid;
  gap: 8px;
}
.mini-rate {
  grid-template-columns: 84px minmax(0, 1fr) 48px;
}
dl {
  display: grid;
  margin: 0;
  font-size: 13.5px;
}
dl > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 36px;
  border-top: 1px solid var(--hair);
}
dt {
  color: var(--ink-2);
}
dd {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  font-weight: 600;
}
footer {
  display: grid;
  gap: 6px;
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid var(--hair);
  font-size: 13px;
}
footer div {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
}
.reading-card {
  background: var(--soft);
  gap: 14px;
}
.reading-card p {
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink-2);
}
@media (max-width: 1080px) {
  .models {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 680px) {
  .models {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
