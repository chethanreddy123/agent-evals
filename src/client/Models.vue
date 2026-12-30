<script setup lang="ts">
import { computed } from 'vue';
import { ArrowRight, ChevronRight, Cpu, Scale } from '@lucide/vue';
import type { ListEntry, Summary } from '../shared/contract.js';
import { sides } from '../shared/contract.js';
import { answers, rate, time } from './ui.js';
import zai from './logos/zai.svg?inline';
import gemini from './logos/gemini.svg?inline';
import qwen from './logos/qwen.svg?inline';

const props = defineProps<{ entries: ListEntry[] }>();
defineEmits<{ open: [id: string] }>();
type Finished = ListEntry & { summary: Summary };
const known: Record<string, { name: string; maker: string; logo: string; local?: boolean }> = {
  'glm-5.4': { name: 'GLM 5.4', maker: 'Z.ai', logo: zai },
  'glm-5.3': { name: 'GLM 5.3', maker: 'Z.ai', logo: zai },
  'gemini-4-hydrogen': { name: 'Gemini 4 Hydrogen', maker: 'Google', logo: gemini },
  'gemini-3.8-flash': { name: 'Gemini 3.8 Flash', maker: 'Google', logo: gemini },
  'Qwen3-4B-Instruct-2507-4bit': {
    name: 'Qwen3 4B',
    maker: 'Alibaba Cloud',
    logo: qwen,
    local: true,
  },
};
const factorName = { model: 'Model', skill: 'Skill', memory: 'Memory', tools: 'Tools' };
const factors = ['skill', 'model', 'memory', 'tools'];
const first = (e: Finished) => factors.indexOf(e.summary.factors[0] ?? 'tools');
const recorded = computed(() =>
  props.entries.filter((e): e is Finished => e.sample && e.summary !== null),
);
const models = computed(() => {
  const order = Object.keys(known);
  const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  const ids = new Set(recorded.value.flatMap((e) => sides.map((s) => e.summary[s].model)));
  return [...ids]
    .sort((a, b) => place(a) - place(b))
    .map((id) => {
      const used = recorded.value
        .filter((e) => sides.some((s) => e.summary[s].model === id))
        .sort((a, b) => first(a) - first(b));
      return {
        id,
        info: known[id],
        used,
        // Half of a model comparison belongs to each model.
        runs: used.reduce(
          (n, e) => n + (e.total * sides.filter((s) => e.summary[s].model === id).length) / 2,
          0,
        ),
        skill: used.find((e) => e.summary.factors.join() === 'skill'),
      };
    });
});
const tested = computed(() => models.value.filter((m) => m.skill));
const improved = computed(() => tested.value.filter((m) => (m.skill!.delta ?? 0) > 0).length);
const fee = (n: number | null) => (n === null ? 'Unpriced' : n === 0 ? '$0' : '$' + n.toFixed(2));
</script>
<template>
  <div class="overview-intro">
    <h1>Models we tested</h1>
    <p>
      Same tasks, same skill, {{ models.length }} models.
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
            <dt>Is it better?</dt>
            <dd>
              <span class="tag" :class="answers[m.skill.summary.verdict].tone">{{
                answers[m.skill.summary.verdict].title
              }}</span>
            </dd>
          </div>
          <div>
            <dt>Critical misses</dt>
            <dd :class="m.skill.summary.critical ? 'warning' : 'positive'">
              {{ m.skill.summary.criticalBefore }} <ArrowRight aria-label="to" />
              {{ m.skill.summary.critical }} of {{ m.skill.summary.criticalTotal }}
            </dd>
          </div>
          <div v-if="m.skill.summary.time">
            <dt>Time per run</dt>
            <dd>
              {{ time(m.skill.summary.time.baseline) }} <ArrowRight aria-label="to" />
              {{ time(m.skill.summary.time.candidate) }}
            </dd>
          </div>
          <div>
            <dt>Model fees, {{ m.skill.total }} runs</dt>
            <dd>{{ fee(m.skill.summary.fee) }}</dd>
          </div>
        </dl>
      </template>
      <footer>
        <span class="muted">{{ m.runs }} runs. Open a test:</span>
        <div>
          <button v-for="e in m.used" :key="e.id" class="text-button" @click="$emit('open', e.id)">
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
  gap: 4px;
  margin: 0;
  font-weight: 600;
}
dd svg {
  width: 13px;
  height: 13px;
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
