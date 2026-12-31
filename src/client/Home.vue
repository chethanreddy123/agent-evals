<script setup lang="ts">
import { computed } from 'vue';
import { ArrowRight, FlaskConical, Info, Plus } from '@lucide/vue';
import type { Health, ListEntry } from '../shared/contract.js';
import Comparisons from './Comparisons.vue';
const props = defineProps<{ entries: ListEntry[]; health: Health; examples: boolean }>();
defineEmits<{ open: [id: string]; create: []; connect: []; recorded: [] }>();
const mine = computed(() =>
  props.entries
    .filter((e) => !e.sample)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
);
</script>
<template>
  <div class="heading-row home-heading">
    <div class="overview-intro">
      <h1>Experiments</h1>
      <p>Run two versions of an agent on the same tasks, and see if your change helped.</p>
    </div>
    <button v-if="mine.length" class="primary" @click="$emit('create')">
      <Plus />New experiment
    </button>
  </div>
  <div v-if="!health.ready" class="notice home-notice">
    <Info /><span>New experiments cannot run yet, because no model is ready.</span>
    <button class="text-button" @click="$emit('connect')">How to turn it on <ArrowRight /></button>
  </div>
  <section v-if="mine.length" class="overview-group" aria-labelledby="mine-title">
    <h2 id="mine-title">
      Your experiments <span class="count">{{ mine.length }}</span>
    </h2>
    <Comparisons :entries="mine" @open="$emit('open', $event)" />
  </section>
  <section v-else class="card empty first">
    <FlaskConical />
    <h2>No experiments yet</h2>
    <ol class="how">
      <li>Choose tasks</li>
      <li>Change one thing about the agent</li>
      <li>Compare before and after</li>
    </ol>
    <button class="primary" @click="$emit('create')"><Plus />New experiment</button>
  </section>
  <p v-if="examples" class="home-examples" :class="{ centered: !mine.length }">
    Looking for finished examples?
    <button class="text-button" @click="$emit('recorded')">
      Open the recorded results <ArrowRight />
    </button>
  </p>
</template>
