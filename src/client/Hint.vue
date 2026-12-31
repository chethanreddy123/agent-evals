<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue';
import { Info } from '@lucide/vue';
/** A label with a small "i" that explains it. The explanation goes in the slot. */
const props = defineProps<{
  label: string;
  /** Replaces "About …" as the name of the button. */
  name?: string;
  /** Runs on click, for a hint that also leads to more detail. */
  action?: () => void;
}>();
const id = useId();
const root = ref<HTMLElement>();
const button = ref<HTMLButtonElement>();
const tip = ref<HTMLElement>();
let timer: number | undefined;
let returning = false;

// A popover sits on top of the page, so a card cannot cut it off. Keep it inside the screen too,
// and open it upwards when there is room, so the numbers it explains stay visible.
function place() {
  const el = tip.value;
  if (!el?.matches(':popover-open')) return;
  const edge = 12;
  const gap = 5;
  const at = button.value!.getBoundingClientRect();
  const room = document.documentElement.clientWidth - el.offsetWidth - edge;
  // Lines the text up with the label.
  const indent = parseFloat(getComputedStyle(el).paddingLeft) + 1;
  const left = Math.max(edge, Math.min(root.value!.getBoundingClientRect().left - indent, room));
  const above = at.top - gap - el.offsetHeight;
  el.style.left = left + window.scrollX + 'px';
  el.style.top = (above < edge ? at.bottom + gap : above) + window.scrollY + 'px';
}
function show() {
  window.clearTimeout(timer);
  tip.value?.togglePopover(true);
  place();
}
function hide() {
  window.clearTimeout(timer);
  tip.value?.togglePopover(false);
}
function enter() {
  returning = false;
  show();
}
// A short delay lets the pointer cross the gap to the text.
function leave() {
  window.clearTimeout(timer);
  timer = window.setTimeout(hide, 120);
}
function focus() {
  if (!returning && button.value!.matches(':focus-visible')) show();
  returning = false;
}
function click() {
  if (!props.action) return show();
  hide();
  // A closing panel gives focus back to this button. That must not open the hint again.
  returning = true;
  props.action();
}
onMounted(() => window.addEventListener('resize', place));
onBeforeUnmount(() => {
  window.clearTimeout(timer);
  window.removeEventListener('resize', place);
});
</script>
<template>
  <span ref="root" class="hint-label"
    >{{ label
    }}<span @mouseenter="enter" @mouseleave="leave">
      <!-- The browser closes an open popover on Escape and on a tap outside this button. -->
      <button
        ref="button"
        type="button"
        class="icon compact"
        :aria-label="name ?? 'About ' + label.toLowerCase()"
        :aria-describedby="id"
        :popovertarget="action ? undefined : id"
        popovertargetaction="show"
        @focus="focus"
        @blur="hide"
        @click="click"
      >
        <Info />
      </button>
      <span :id="id" ref="tip" class="hint-text" role="tooltip" popover="auto"><slot /></span>
    </span>
  </span>
</template>
