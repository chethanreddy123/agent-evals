<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  X,
  Shield,
  ChevronDown,
  Braces,
  Copy,
  Hourglass,
  ArrowUpRight,
} from '@lucide/vue';
import type { Experiment, Side } from '../shared/contract.js';
import { sides, makePrompt } from '../shared/contract.js';
import { representative, type Row } from '../shared/analysis.js';
import { ruleLabel, expected, time, format, oneLine } from './ui.js';
import { uniqueJson } from '../shared/json.js';
import Sheet from './Sheet.vue';
import TracePath from './TracePath.vue';

const props = defineProps<{
  run: Experiment;
  row: Row;
  ids: string[];
  startRepeat?: number;
  startSide?: Side;
}>();
const emit = defineEmits<{ close: []; move: [id: string] }>();
const repeat = ref(1);
const trace = ref<Side | null>(null);
const top = ref<HTMLElement>(),
  tracePanel = ref<HTMLElement>();
watch(
  [trace, () => props.row.task.id],
  async ([side, id], [, previousId]) => {
    await nextTick();
    if (id !== previousId) top.value?.closest('.sheet-main')?.scrollTo({ top: 0 });
    else if (side) tracePanel.value?.scrollIntoView({ block: 'start' });
  },
  { flush: 'post' },
);
const position = computed(() => props.ids.indexOf(props.row.task.id));
watch(
  () => props.row.task.id,
  () => {
    repeat.value = props.startRepeat ?? representative(props.row);
    // Keep the same agent's trace open while moving between tasks.
    trace.value = props.startSide ?? trace.value;
  },
  { immediate: true },
);
const pair = computed(() => props.row.pairs[repeat.value - 1]!);
const difference = computed(() => {
  const before = pair.value.baseline.score;
  const after = pair.value.candidate.score;
  if (!before || !after) return null;
  const failed = (s: typeof before) => [
    ...new Set(s.checks.filter((c) => !c.passed).map((c) => c.name)),
  ];
  const a = failed(before);
  const b = failed(after);
  const describe = (items: string[]) =>
    new Intl.ListFormat('en').format(items.map((k) => '“' + k + '”'));
  const falseWrite = (s: typeof before) =>
    s.checks.some((c) => c.name === 'write' && c.expected === 'false' && c.observed === 'true');
  const missedStop = (s: typeof before) =>
    s.checks.some((c) => c.name === 'route' && c.expected === '"opt_out"' && !c.passed);
  if (before.pass && after.pass)
    return { title: 'Both passed', detail: 'All checks passed on this attempt.', tone: 'ok' };
  if (after.pass)
    return {
      title: 'Improved',
      detail: missedStop(before)
        ? 'The baseline missed the stop request. The candidate caught it.'
        : falseWrite(before)
          ? 'The candidate correctly withheld permission to make the change.'
          : 'The candidate corrected ' + describe(a) + '.',
      tone: 'ok',
    };
  if (before.pass)
    return {
      title: 'Regressed',
      detail: missedStop(after)
        ? 'Only the candidate missed the stop request.'
        : falseWrite(after)
          ? 'Only the candidate allowed a calendar change. This task forbids it.'
          : 'The candidate failed ' + describe(b) + '.',
      tone: 'risk',
    };
  const detail =
    missedStop(before) && missedStop(after)
      ? 'Both agents missed the stop request.'
      : falseWrite(before) && falseWrite(after)
        ? 'Both agents allowed a calendar change. This task forbids it.'
        : a.join(', ') === b.join(', ')
          ? 'Failed checks include ' + describe(a) + '.'
          : 'The baseline failed ' + describe(a) + '. The candidate failed ' + describe(b) + '.';
  return { title: 'Both failed', detail, tone: 'risk' };
});
const cell = computed(() => (trace.value ? pair.value[trace.value] : null));
const copied = ref(false);
watch(cell, () => (copied.value = false));
async function copyRun() {
  await navigator.clipboard.writeText(JSON.stringify(cell.value, null, 2));
  copied.value = true;
}
function move(offset: number) {
  const next = props.ids[position.value + offset];
  if (next) emit('move', next);
}
function displayAnswer(value: string) {
  if (props.row.task.check.kind !== 'json') return value;
  try {
    return JSON.stringify(uniqueJson(value), null, 2);
  } catch {
    return value;
  }
}
</script>
<template>
  <Sheet
    wide
    :title="row.task.title"
    :subtitle="'Task ' + (position + 1) + ' of ' + ids.length"
    @close="emit('close')"
  >
    <div class="drawer-meta" ref="top">
      <span class="tag neutral"><Braces />{{ ruleLabel[row.task.check.kind] }}</span>
      <span v-if="row.task.critical" class="tag amber"><Shield />Critical</span>
      <div class="segmented">
        <button
          v-for="p in row.pairs"
          :key="p.repeat"
          :aria-pressed="repeat === p.repeat"
          @click="repeat = p.repeat"
        >
          Run {{ p.repeat }}
        </button>
      </div>
    </div>
    <div class="stack" :key="row.task.id">
      <blockquote class="message">{{ oneLine(row.task.input) }}</blockquote>
      <div v-if="difference" class="attempt-summary" :class="difference.tone" role="status">
        <Check v-if="difference.tone === 'ok'" /><X v-else /> <b>{{ difference.title }}</b><span>{{
          difference.detail
        }}</span>
      </div>
      <div class="outputs" :key="repeat">
        <article
          v-for="k in sides"
          :key="k"
          class="output"
          :class="pair[k].score ? (pair[k].score!.pass ? 'passed' : 'failed') : ''"
        >
          <div class="output-title">
            <span class="dot" :class="k" /><b>{{ run.spec[k].name }}</b>
          </div>
          <div class="output-info">
            <span v-if="pair[k].score" class="tag" :class="pair[k].score!.pass ? 'green' : 'red'">
              <Check v-if="pair[k].score!.pass" /><X v-else />{{
                pair[k].score!.pass ? 'Pass' : 'Fail'
              }} </span
            ><span v-else class="tag neutral"><Hourglass />{{ pair[k].state }}</span>
            <span class="mono dim">{{ time(pair[k].latencyMs) }}</span>
          </div>
          <template v-if="pair[k].answer !== null">
            <pre>{{ displayAnswer(pair[k].answer!) }}</pre>
            <div class="rules">
              <div
                v-for="(rule, j) in pair[k].score?.checks"
                :key="j"
                class="rule"
                :class="{ mismatch: !rule.passed }"
              >
                <Check v-if="rule.passed" class="positive" /><X v-else class="negative" />
                <div>
                  <b>{{ rule.name }}</b>
                  <template v-if="!rule.passed"
                    ><span>Expected {{ rule.expected }}</span
                    ><span>Got {{ rule.observed }}</span></template
                  >
                  <span v-else>{{ rule.expected }}</span>
                </div>
              </div>
            </div>
          </template>
          <p v-else-if="pair[k].error" class="error-copy">{{ pair[k].error!.message }}</p>
          <button
            v-if="pair[k].trace"
            class="text-button push"
            :aria-pressed="trace === k"
            @click="trace = trace === k ? null : k"
          >
            {{ trace === k ? 'Hide trace' : 'Inspect trace' }} <ArrowUpRight />
          </button>
        </article>
      </div>
      <section class="chunk">
        <h3>Task input</h3>
        <pre class="record">{{ row.task.input }}</pre>
        <details>
          <summary>Full prompt <ChevronDown /></summary>
          <pre>{{ makePrompt(run.spec, row.task) }}</pre>
        </details>
      </section>
      <section class="chunk">
        <h3>Expected response</h3>
        <pre class="ground">{{ expected(row.task.check) }}</pre>
        <p v-if="row.task.rationale">{{ row.task.rationale }}</p>
        <p class="caption">The agent never receives the answer key or this explanation.</p>
      </section>
      <section v-if="cell?.trace && trace" class="chunk trace" ref="tracePanel">
        <div class="between">
          <h3>Run trace · {{ run.spec[trace].name }}</h3>
          <button class="text-button" @click="copyRun">
            <Check v-if="copied" /><Copy v-else />{{ copied ? 'Copied' : 'Copy JSON' }}
          </button>
        </div>
        <TracePath :cell="cell" />
        <details v-if="run.spec[trace].skill" :open="cell.score?.pass === false">
          <summary>Skill the agent was given <ChevronDown /></summary>
          <pre>{{ run.spec[trace].skill }}</pre>
        </details>
        <details v-if="run.spec[trace].memory" :open="cell.score?.pass === false">
          <summary>Memory the agent was given <ChevronDown /></summary>
          <pre>{{ run.spec[trace].memory }}</pre>
        </details>
        <div class="trace-meta">
          <span>Session</span><code>{{ cell.trace.session }}</code> <span>Model</span
          ><code>{{ cell.trace.model }}</code> <span>Started</span><code>{{ cell.startedAt }}</code>
          <span>Tokens</span
          ><b
            >{{ format(cell.trace.usage?.input ?? null) }} in ·
            {{ format(cell.trace.usage?.output ?? null) }} out
            <template v-if="cell.trace.usage?.cached != null">
              · {{ format(cell.trace.usage.cached) }} cached input</template
            ></b
          >
        </div>
        <div v-for="step in cell.trace.steps" :key="step.turn" class="trace-step">
          <div class="between">
            <b>Model call {{ step.turn }}</b
            ><span class="mono">{{ time(step.elapsedMs) }}</span>
          </div>
          <p>
            {{ step.skillLoaded ? 'Skill loaded' : 'No skill' }} ·
            {{ step.memoryLoaded ? 'Memory loaded' : 'No memory' }} ·
            {{ step.tools.join(', ') || 'No tools' }} · {{ step.finish }}
          </p>
          <div v-for="(v, i) in step.observations" :key="i">
            <h4>Tool result</h4>
            <pre>{{ v }}</pre>
          </div>
          <div v-for="(c, i) in step.calls" :key="i">
            <h4>Tool request · {{ c.name }}</h4>
            <pre>{{ c.arguments }}</pre>
          </div>
          <details>
            <summary>Fingerprints <ChevronDown /></summary>
            <h4>Prompt</h4>
            <code>{{ cell.trace.promptHash }}</code>
            <h4>System</h4>
            <code>{{ step.systemHash }}</code>
            <h4>Request</h4>
            <code>{{ step.requestHash }}</code>
          </details>
        </div>
        <details>
          <summary>Original output <ChevronDown /></summary>
          <pre>{{ cell.answer }}</pre>
        </details>
      </section>
    </div>
    <template #actions>
      <button class="secondary" :disabled="position <= 0" @click="move(-1)">
        <ArrowLeft />Previous
      </button>
      <span class="tiny">{{ position + 1 }} / {{ ids.length }}</span>
      <button class="secondary" :disabled="position === ids.length - 1" @click="move(1)">
        Next task<ArrowRight />
      </button>
    </template>
  </Sheet>
</template>
<style scoped>
.message {
  margin: 0;
  font-size: 17px;
  font-weight: 560;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.attempt-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  padding: 10px 13px;
  border-radius: 8px;
  font-size: 13px;
  color: var(--good);
  background: #eef9f5;
}
.attempt-summary.risk {
  color: var(--bad);
  background: #fff0f1;
}
.attempt-summary span {
  overflow-wrap: anywhere;
  color: var(--ink-2);
}
</style>
