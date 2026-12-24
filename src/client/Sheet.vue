<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { X } from '@lucide/vue';
const props = defineProps<{ title: string; subtitle?: string; center?: boolean; wide?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLDialogElement>();
const downOutside = ref(false);
onMounted(() => panel.value?.showModal());
onBeforeUnmount(() => panel.value?.close());
</script>
<template>
  <dialog
    ref="panel"
    :aria-label="props.title"
    class="sheet"
    :class="{ center, wide }"
    @cancel.prevent="emit('close')"
    @pointerdown="downOutside = $event.target === panel"
    @click="downOutside && $event.target === panel && emit('close')"
  >
    <div class="sheet-wrap">
      <header class="sheet-top">
        <div>
          <div v-if="subtitle" class="overline">{{ subtitle }}</div>
          <h2>{{ title }}</h2>
        </div>
        <button type="button" class="icon" aria-label="Close panel" @click="emit('close')">
          <X />
        </button>
      </header>
      <div class="sheet-main"><slot /></div>
      <footer v-if="$slots.actions" class="sheet-actions"><slot name="actions" /></footer>
    </div>
  </dialog>
</template>
