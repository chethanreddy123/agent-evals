<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, X, Minus, ArrowUpRight } from '@lucide/vue';
import { outcome, type Row } from '../shared/analysis.js';
import { sides, type Spec } from '../shared/contract.js';
import { outcomeName } from './ui.js';

const props = defineProps<{ rows: Row[]; spec: Spec }>();
defineEmits<{ inspect: [ids: string[], id: string] }>();
const index = ref(0);
const hover = ref<number>();
const focus = ref<number>();
const preview = computed(() => props.rows[hover.value ?? focus.value ?? -1]);
const buttons = ref<HTMLElement>();
function key(e: KeyboardEvent, i: number) {
  const last = props.rows.length - 1;
  const next = {
    ArrowRight: Math.min(last, i + 1),
    ArrowLeft: Math.max(0, i - 1),
    Home: 0,
    End: last,
  }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  hover.value = undefined;
  buttons.value?.querySelectorAll('button')[next]?.focus();
}
const scoreLabel = (r: Row) =>
  [
    r.task.title,
    outcomeName[outcome(r)],
    ...sides.map(
      (k) =>
        props.spec[k].name +
        ' ' +
        r.pairs.filter((p) => p[k].score?.pass).length +
        ' of ' +
        r.pairs.length,
    ),
  ].join(', ');
</script>
<template>
  <div class="map" role="region" aria-label="Passes and failures in task order">
    <div
      class="track"
      role="group"
      aria-label="Select a task. Use left and right arrows to move between tasks."
    >
      <div class="keys">
        <span v-for="k in sides" :key="k" :title="spec[k].name"
          ><i class="dot" :class="k" />{{ spec[k].name }}</span
        >
      </div>
      <div ref="buttons" class="matrix" @mouseleave="hover = undefined">
        <button
          v-for="(r, i) in rows"
          :key="r.task.id"
          :aria-label="'Inspect task ' + (i + 1) + ', ' + scoreLabel(r)"
          :tabindex="index === i ? 0 : -1"
          @focus="
            index = i;
            focus = i;
          "
          @blur="focus = undefined"
          @mouseenter="hover = i"
          @keydown="key($event, i)"
          @click="
            $emit(
              'inspect',
              rows.map((v) => v.task.id),
              r.task.id,
            )
          "
        >
          <span
            v-for="k in sides"
            :key="k"
            :class="r[k] === 1 ? 'ok' : r[k] === 0 ? 'miss' : 'partial'"
          >
            <Check v-if="r[k] === 1" /><X v-else-if="r[k] === 0" /><Minus v-else />
          </span>
        </button>
      </div>
    </div>
    <div class="hint">
      <template v-if="preview"
        ><b>{{ preview.task.title }}</b
        ><span> · {{ outcomeName[outcome(preview)] }}</span
        ><ArrowUpRight
      /></template>
      <template v-else>
        <span>One column per task. Select one to see both answers.</span>
        <span class="key-note"
          ><Check class="positive" />All runs passed<X class="negative" />All failed<template
            v-if="rows.some((r) => sides.some((k) => r[k] !== 1 && r[k] !== 0))"
            ><Minus class="some" />Some failed</template
          ></span
        >
      </template>
    </div>
  </div>
</template>
<style scoped>
.map {
  grid-column: 1/-1;
  border-top: 1px solid var(--hair);
  margin-top: 20px;
  padding: 15px clamp(19px, 2.1vw, 31px) 0;
}
.track {
  display: grid;
  grid-template-columns: minmax(118px, 13%) minmax(0, 1fr);
  align-items: center;
  gap: 10px;
}
.keys,
button {
  display: grid;
  gap: 4px;
  grid-template-rows: repeat(2, 20px);
}
.keys span {
  min-width: 0;
  display: block;
  line-height: 21px;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow: hidden;
  font-weight: 540;
  color: var(--ink-2);
  font-size: 12px;
}
.keys .dot {
  margin-right: 7px;
}
.matrix {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(26px, 1fr);
  overflow-x: auto;
  gap: 4px;
  scrollbar-width: thin;
  padding: 4px;
}
button {
  justify-content: stretch;
  position: relative;
  border-radius: 5px;
}
button:hover,
button:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 1px;
}
button span {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  border-radius: 4px;
}
button span.ok {
  color: #097456;
  background: #d3f2e7;
}
button span.miss {
  color: #bd304c;
  background: #ffe1e5;
}
button span.partial {
  color: #8a4b05;
  background: #fdeccb;
}
svg {
  width: 14px;
  height: 14px;
  stroke-width: 2.5;
}
.hint,
.key-note {
  display: flex;
  align-items: center;
  gap: 5px;
}
.hint {
  min-height: 19px;
  font-size: 12px;
  color: var(--muted);
  margin-top: 6px;
}
.hint b {
  color: var(--ink-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hint span {
  flex-shrink: 0;
}
.key-note {
  margin-left: auto;
}
.key-note .some {
  color: #8a4b05;
}
.key-note svg {
  margin-left: 9px;
}
@media (max-width: 900px) {
  .map {
    padding: 13px 19px 0;
  }
  .key-note {
    display: none;
  }
}
/* From here on the summary has its own space between rows. */
@media (max-width: 875px) {
  .map {
    margin-top: 0;
  }
}
@media (max-width: 680px) {
  .map {
    display: none;
  }
}
</style>
