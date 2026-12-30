<script setup lang="ts">
import { computed } from 'vue';
import type { Cell } from '../shared/contract.js';
import { format, time } from './ui.js';
const props = defineProps<{ cell: Cell }>();
type Node = { title: string; detail: string; tone?: 'ok' | 'risk' };
// Built only from what the adapter observed. Nothing here is inferred.
const nodes = computed<Node[]>(() => {
  const { trace, score, error } = props.cell;
  if (!trace) return [];
  const first = trace.steps[0];
  const loaded = [first?.skillLoaded && 'skill', first?.memoryLoaded && 'memory'].filter(Boolean);
  const list: Node[] = [
    {
      title: 'Fresh session',
      detail: loaded.length ? loaded.join(' and ') + ' loaded' : 'instructions only',
    },
  ];
  for (const step of trace.steps) {
    const tokens = step.usage ? ` · ${format(step.usage.input + step.usage.output)} tokens` : '';
    list.push({ title: 'Model call ' + step.turn, detail: time(step.elapsedMs) + tokens });
    for (const call of step.calls) list.push({ title: 'Tool', detail: call.name });
  }
  if (score) {
    const failed = score.checks.filter((c) => !c.passed).map((c) => c.name);
    list.push({
      title: 'Code check',
      detail: score.pass ? 'passed' : 'failed on ' + failed.join(', '),
      tone: score.pass ? 'ok' : 'risk',
    });
  }
  if (error) list.push({ title: 'Stopped', detail: error.kind + ', not scored', tone: 'risk' });
  return list;
});
// The rest is measured around the model calls: Hermes startup, tools and checks.
const split = computed(() => {
  const { trace, latencyMs } = props.cell;
  if (!trace || latencyMs === null) return null;
  const model = trace.steps.reduce((sum, s) => sum + s.elapsedMs, 0);
  return model <= latencyMs && latencyMs > 0
    ? { model, rest: latencyMs - model, share: (100 * model) / latencyMs }
    : null;
});
</script>
<template>
  <ol class="trace-path" aria-label="Path of this run">
    <li v-for="(node, i) in nodes" :key="i" :class="node.tone">
      <b>{{ node.title }}</b><span>{{ node.detail }}</span>
    </li>
  </ol>
  <div v-if="split" class="time-split">
    <div class="bar"><div :style="{ width: split.share + '%' }" /></div>
    <span
      >Model <b>{{ time(split.model) }}</b> · Everything else <b>{{ time(split.rest) }}</b></span
    >
  </div>
</template>
<style scoped>
.trace-path {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 26px;
  margin: 10px 0 14px;
  padding: 0;
  list-style: none;
}
li {
  position: relative;
  display: grid;
  gap: 2px;
  min-width: 0;
  padding: 9px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #fff;
  font-size: 12.5px;
}
li:not(:last-child)::after {
  content: '→';
  position: absolute;
  right: -20px;
  top: 50%;
  translate: 0 -50%;
  color: var(--muted);
}
li span {
  color: var(--ink-2);
  overflow-wrap: anywhere;
}
.time-split {
  display: grid;
  gap: 7px;
  margin-bottom: 16px;
  font-size: 12.5px;
  color: var(--ink-2);
}
.time-split .bar div {
  background: var(--primary-ink);
}
li.ok {
  border-color: var(--good);
  background: #eef9f5;
}
li.risk {
  border-color: var(--bad);
  background: #fff0f1;
}
</style>
