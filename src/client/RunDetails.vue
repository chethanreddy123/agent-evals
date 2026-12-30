<script setup lang="ts">
import { computed } from 'vue';
import { ArrowUpRight, Check, Minus, Shield, Download, ChevronDown, X } from '@lucide/vue';
import { type Experiment, sides, changedFactors } from '../shared/contract.js';
import { metrics } from '../shared/analysis.js';
import { time, price, format, expected, oneLine, ruleLabel, saveJson, dateText } from './ui.js';
const props = defineProps<{ view: 'config' | 'tasks' | 'execution'; run: Experiment }>();
defineEmits<{
  inspect: [ids: string[], id: string, repeat?: number, side?: 'baseline' | 'candidate'];
}>();
const changes = computed(() => changedFactors(props.run.spec.baseline, props.run.spec.candidate));
const arm = computed(() => sides.map((side) => ({ side, ...metrics(props.run, side) })));
const wall = computed(() =>
  props.run.endedAt ? Date.parse(props.run.endedAt) - Date.parse(props.run.createdAt) : null,
);
// A provider can offer more models than this experiment used.
const usedModels = computed(() =>
  props.run.runtime.models.filter((m) => sides.some((s) => props.run.spec[s].model === m.id)),
);
const ids = computed(() => props.run.spec.tasks.map((t) => t.id));
</script>
<template>
  <div v-if="view === 'config'" class="stack">
    <div class="between">
      <h2>Agent configurations</h2>
      <span class="tag lilac">{{ changes.length }} changed · {{ changes.join(', ') }}</span>
    </div>
    <div class="two-up">
      <article v-for="k in sides" :key="k" class="card panel config">
        <div class="overline">
          {{ k === 'baseline' ? 'Before the change' : 'After the change' }}
        </div>
        <h3><span :class="k" class="dot" />{{ run.spec[k].name }}</h3>
        <div class="config-body">
          <div class="key-line">
            <b>Model</b><code>{{ run.spec[k].model }}</code>
          </div>
          <div v-for="f in ['skill', 'memory', 'tools'] as const" :key="f" class="setting">
            <div class="between">
              <strong>{{
                f === 'tools' ? 'Tools' : f === 'skill' ? 'Skill' : 'Memory'
              }}</strong><span v-if="changes.includes(f)" class="tag lilac">Changed</span>
            </div>
            <pre v-if="run.spec[k][f] && run.spec[k][f] !== 'none'">{{
              f === 'tools' ? 'todo_list' : run.spec[k][f]
            }}</pre>
            <span v-else class="muted flex"><Minus />Off</span>
          </div>
        </div>
      </article>
    </div>
    <article class="card panel">
      <h3>Shared instructions</h3>
      <pre>{{ run.spec.instructions }}</pre>
    </article>
  </div>
  <div v-else-if="view === 'tasks'" class="stack">
    <div class="between">
      <h2>
        Task set <span class="count">{{ run.spec.tasks.length }}</span>
      </h2>
      <button class="secondary" @click="saveJson('experiment-spec.json', run.spec)">
        <Download />Export definition
      </button>
    </div>
    <div class="card task-definitions">
      <details v-for="(t, i) in run.spec.tasks" :key="t.id">
        <summary>
          <span class="mono dim">{{ String(i + 1).padStart(2, '0') }}</span><span class="task-line"
            ><b>{{ t.title }}</b
            ><small class="muted">{{ oneLine(t.input) }}</small></span
          ><span v-if="t.critical" class="critical-mark"><Shield />Critical</span
          ><span class="tiny">{{ ruleLabel[t.check.kind] }}</span
          ><ChevronDown />
        </summary>
        <div class="definition">
          <h4>Input</h4>
          <pre>{{ t.input }}</pre>
          <h4>Expected response</h4>
          <pre>{{ expected(t.check) }}</pre>
          <p class="caption">
            {{
              t.check.kind === 'json'
                ? t.check.strict
                  ? 'No extra fields allowed'
                  : 'Extra fields allowed'
                : t.check.ignoreCase
                  ? 'Case insensitive'
                  : 'Case sensitive'
            }}
          </p>
          <p v-if="t.rationale">{{ t.rationale }}</p>
          <button class="text-button" @click="$emit('inspect', ids, t.id)">
            Inspect runs <ArrowUpRight />
          </button>
        </div>
      </details>
    </div>
  </div>
  <div v-else class="stack">
    <div class="between">
      <h2>Execution</h2>
      <span class="mono dim">{{ run.cells.length }} runs</span>
    </div>
    <div class="two-up">
      <article v-for="m in arm" :key="m.side" class="card panel config">
        <h3><span class="dot" :class="m.side" />{{ run.spec[m.side].name }}</h3>
        <div class="two-stats">
          <div>
            <span>Median latency</span><b>{{ time(m.median) }}</b>
          </div>
          <div>
            <span>95th percentile</span><b>{{ time(m.p95) }}</b>
          </div>
          <div>
            <span>Input tokens</span><b>{{ format(m.input) }}</b>
            <small v-if="m.cached !== null" class="muted"
              >Includes {{ format(m.cached) }} cached</small
            >
          </div>
          <div>
            <span>Output tokens</span><b>{{ format(m.output) }}</b>
          </div>
        </div>
        <div class="key-line">
          <span>Model fees · {{ m.count }} completed</span><b>{{ price(m.estimated) }}</b>
        </div>
      </article>
    </div>
    <div class="card panel">
      <h3>Runtime</h3>
      <p class="muted" v-if="run.mode === 'rescore'">
        Token and latency measurements come from the original run. No new model calls were made.
      </p>
      <p v-else class="muted">
        Latency includes Hermes startup and inference. Local fees exclude electricity and hardware.
        Failed attempts are excluded from these totals.
      </p>
      <div class="trace-meta">
        <span>Engine</span><b>{{ run.runtime.engine }}</b> <span>Provider</span
        ><b>{{ run.runtime.endpoint }}</b> <span>Start</span><b>{{ dateText(run.createdAt) }}</b>
        <span>Elapsed</span><b>{{ time(wall) }}</b> <span>Settings</span
        ><b
          >Temperature {{ run.runtime.temperature }} · {{ run.runtime.maxTokens }} tokens per call ·
          up to {{ run.runtime.maxCalls }} calls</b
        >
        <template v-if="run.resumedAt?.length"
          ><span>Resumed</span><b>{{ run.resumedAt.map(dateText).join(', ') }}</b></template
        >
        <template v-if="run.replaced && run.replaced.baseline + run.replaced.candidate"
          ><span>Repeated after an error</span
          ><b
            >{{ run.spec.baseline.name }} {{ run.replaced.baseline }}, {{ run.spec.candidate.name }}
            {{ run.replaced.candidate }}</b
          ></template
        >
        <span>Protocol</span><b>{{ run.runtime.protocol }} · {{ run.runtime.grader }}</b>
        <template v-for="m in usedModels" :key="m.id"
          ><span>Model revision</span><code>{{ m.revision }}</code></template
        >
        <span>Spec SHA-256</span><code>{{ run.specHash }}</code>
      </div>
    </div>
    <div class="card execution">
      <h3>Run log</h3>
      <button
        v-for="c in run.cells"
        :key="c.ordinal"
        @click="$emit('inspect', ids, c.taskId, c.repeat, c.side)"
      >
        <span class="dim mono">#{{ c.ordinal }}</span
        ><b>{{ run.spec.tasks.find((t) => t.id === c.taskId)?.title }}</b>
        <span class="arm"><span class="dot" :class="c.side" />{{ run.spec[c.side].name }}</span>
        <span class="tiny">Run {{ c.repeat }}</span
        ><span class="mono">{{ time(c.latencyMs) }}</span>
        <span v-if="c.score" class="tag" :class="c.score.pass ? 'green' : 'red'"
          ><Check v-if="c.score.pass" /><X v-else />{{ c.score.pass ? 'Pass' : 'Fail' }}</span
        ><span v-else class="tag neutral">{{ c.state }}</span>
      </button>
    </div>
  </div>
</template>
