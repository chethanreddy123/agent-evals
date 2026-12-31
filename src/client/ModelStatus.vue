<script lang="ts">
import { reactive } from 'vue';
import type { ModelCheck } from '../shared/contract.js';
// Kept while the app is open, so a result is still there after a visit to another page.
const results = reactive(new Map<string, ModelCheck>());
</script>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { CircleCheck, CircleDashed, CircleX, LoaderCircle, Unplug } from '@lucide/vue';
import { api, errorText, time } from './ui.js';

// Nothing is sent until someone selects the button, because hosted models charge for it.
const props = defineProps<{ id: string; name: string; connected: boolean; free: boolean }>();
const checking = ref(false);
const refusal = ref('');
const result = computed(() => results.get(props.id));
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
async function check() {
  checking.value = true;
  refusal.value = '';
  try {
    results.set(props.id, await api.check(props.id));
  } catch (e) {
    refusal.value = errorText(e);
  } finally {
    checking.value = false;
  }
}
</script>
<template>
  <div class="status">
    <p class="state" role="status">
      <template v-if="!connected"><Unplug class="muted" />Not connected</template>
      <template v-else-if="checking"><LoaderCircle class="spin muted" />Checking…</template>
      <template v-else-if="result"
        ><CircleCheck v-if="result.ok" class="positive" /><CircleX v-else class="negative" /><b>{{
          result.ok ? 'Working' : 'Not working'
        }}</b
        ><span class="muted"
          ><template v-if="result.ok">{{ time(result.ms) }} · </template
          >{{ clock(result.checkedAt) }}</span
        ></template
      >
      <template v-else><CircleDashed class="muted" />Not checked yet</template>
    </p>
    <button v-if="connected" class="secondary" :disabled="checking" @click="check">
      {{ result ? 'Check again' : 'Check' }}<span class="sr-only"> {{ name }}</span>
    </button>
    <p v-if="refusal || result?.problem" class="reason" role="alert">
      {{ refusal || result?.problem }}
    </p>
    <p class="caption">
      {{
        !connected
          ? 'Recorded results only.'
          : free
            ? 'Sends one short message. Free, runs locally.'
            : 'Sends one short message. Costs a fraction of a cent.'
      }}
    </p>
  </div>
</template>
<style scoped>
.status {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px 10px;
  padding: 10px 12px;
  border: 1px solid var(--hair);
  border-radius: 10px;
  background: var(--page);
  font-size: 13px;
}
.state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 7px;
  min-height: 32px;
}
.state b {
  font-weight: 600;
}
.secondary {
  min-height: 32px;
  padding: 5px 12px;
  font-size: 13px;
}
.reason,
.caption {
  grid-column: 1 / -1;
}
</style>
