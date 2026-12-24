<script setup lang="ts">
import { computed } from 'vue';
import { ArrowUpRight, Info } from '@lucide/vue';
import type { Experiment, Cell } from '../shared/contract.js';
import { sides } from '../shared/contract.js';
import type { Comparison } from '../shared/analysis.js';
import { diagnose } from '../shared/diagnostics.js';
const props = defineProps<{ run: Experiment; stats: Comparison }>();
const emit = defineEmits<{ inspect: [ids: string[], id: string, repeat: number] }>();
const items = computed(() => (props.run.status === 'complete' ? diagnose(props.stats.rows) : []));
function inspect(cells: Cell[]) {
  const target = cells[0];
  if (target)
    emit(
      'inspect',
      cells.map((c) => c.taskId),
      target.taskId,
      target.repeat,
    );
}
</script>
<template>
  <section class="stack">
    <div class="chunk">
      <h2>Failure patterns</h2>
      <p class="muted">
        Each row counts distinct tasks. A repeated failure counts once. A task can appear in more
        than one row.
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
          >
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
              @click="inspect(item[side])"
            >
              <span class="rate-count">{{ item[side].length }} / {{ item.eligible }}</span
              ><ArrowUpRight />
            </button>
            <span class="quiet" v-else>0 / {{ item.eligible }}</span>
          </div>
        </div>
      </div>
      <p v-if="items.length" class="caption">
        Select a count to inspect the affected tasks. A boolean reversal requires an explicit
        opposite value. A missing field is a separate error.
      </p>
      <p v-else class="muted">No applicable checks.</p>
    </template>
  </section>
</template>
<style scoped>
.breakdown {
  overflow: hidden;
}
.breakdown-row {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr);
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
  background: #fbfbfe;
}
.direction > div:first-child {
  border-left: 2px solid #d9d5fa;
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
@media (max-width: 650px) {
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
