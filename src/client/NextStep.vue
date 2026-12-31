<script setup lang="ts">
import { computed } from 'vue';
import { ArrowRight, ListChecks, ShieldAlert, ShieldCheck } from '@lucide/vue';
import type { Experiment } from '../shared/contract.js';
import { sides } from '../shared/contract.js';
import { previewGuard, regressionSpec } from '../shared/guard.js';
const props = defineProps<{ run: Experiment; editable: boolean }>();
const emit = defineEmits<{ regression: [] }>();
const guard = computed(() => previewGuard(props.run));
const regression = computed(() => regressionSpec(props.run));
</script>
<template>
  <section v-if="guard && guard.criticalBefore" class="card next-step" aria-label="Next step">
    <div>
      <h2>Would one rule in code fix it?</h2>
      <p>
        The rule: never change the calendar when the agent chose to stop messages, ask staff or only
        inform.
      </p>
      <p class="caption">
        Preview on saved answers. We chose this rule after seeing the failure, so test it on new
        tasks.
      </p>
    </div>
    <dl>
      <div v-for="side in sides" :key="side">
        <dt><span class="dot" :class="side" />{{ run.spec[side].name }} passes</dt>
        <dd>
          {{ guard[side].before }} <ArrowRight aria-label="to" /> <b>{{ guard[side].after }}</b>
          <small>of {{ guard[side].total }}</small>
        </dd>
      </div>
      <div>
        <dt>Critical tasks missed</dt>
        <dd>
          {{ guard.criticalBefore }} <ArrowRight aria-label="to" />
          <b>{{ guard.criticalAfter }}</b>
        </dd>
      </div>
    </dl>
    <div class="outcome-note">
      <p v-if="guard.criticalAfter" class="flex">
        <ShieldAlert class="warning" /><span
          ><b>{{ guard.criticalAfter < guard.criticalBefore ? 'Partly.' : 'No.' }} Still hold.</b>
          The rule cannot fix a wrong route.</span
        >
      </p>
      <p v-else class="flex">
        <ShieldCheck class="positive" /><span
          ><b>Yes, on these saved answers.</b> No critical misses left.</span
        >
      </p>
      <button v-if="editable && regression" class="secondary" @click="emit('regression')">
        <ListChecks />Build retest set · {{ regression.tasks.length }}
        {{ regression.tasks.length === 1 ? 'task' : 'tasks' }}
      </button>
      <p v-if="editable && regression" class="caption">
        Every task either agent missed. Use it to catch repeats, not to judge better or worse.
      </p>
    </div>
  </section>
</template>
<style scoped>
.next-step {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 1fr);
  gap: 28px;
  align-items: center;
  margin-top: 18px;
  padding: 22px 24px;
}
h2 {
  font-size: 18px;
}
p {
  margin-top: 8px;
  font-size: 14px;
  line-height: 1.5;
}
dl {
  display: grid;
  gap: 10px;
  margin: 0;
}
dl > div {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
dt {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 13px;
  color: var(--ink-2);
}
dd {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  white-space: nowrap;
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}
dd svg {
  width: 13px;
  height: 13px;
  color: var(--muted);
}
dd small {
  color: var(--muted);
}
.outcome-note {
  display: grid;
  justify-items: start;
  gap: 10px;
}
.outcome-note p {
  align-items: flex-start;
  gap: 8px;
  margin: 0;
}
.outcome-note p svg {
  flex: none;
  width: 18px;
  height: 18px;
  margin-top: 2px;
}
@media (max-width: 895px) {
  .next-step {
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
    padding: 18px 16px;
  }
}
</style>
