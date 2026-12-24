<script setup lang="ts">
import { Check, X, Minus } from '@lucide/vue';
import { type Comparison, RESAMPLES } from '../shared/analysis.js';
import { diff, probability, format } from './ui.js';
import Sheet from './Sheet.vue';
defineProps<{ s: Comparison }>();
defineEmits<{ close: [] }>();
</script>
<template>
  <Sheet title="How the comparison works" subtitle="Paired analysis" @close="$emit('close')">
    <div class="stack method">
      <div class="three-ways">
        <div>
          <span class="positive"><Check />Improved</span><b>{{ s.gains }}</b>
        </div>
        <div>
          <span class="negative"><X />Regressed</span><b>{{ s.losses }}</b>
        </div>
        <div>
          <span><Minus />Unchanged</span><b>{{ s.ties }}</b>
        </div>
      </div>
      <section class="chunk">
        <h3>One vote per task</h3>
        <p>
          Both agents see the same input. Each answer passes only if every check passes. We average
          repeats within each task and subtract the baseline rate from the candidate rate.
        </p>
        <p>
          We have {{ s.paired }} complete task pairs.
          {{
            s.missing
              ? 'We withhold the overall result until all pairs are complete.'
              : 'The average difference is ' + diff(s.delta) + '.'
          }}
        </p>
      </section>
      <section class="chunk">
        <h3>How large is the change?</h3>
        <p>
          Change is measured in percentage points (pp). On the chart, the small vertical line is
          zero. The dot is the measured change.
        </p>
        <p v-if="s.interval">
          The 95% interval is <strong>{{ diff(s.interval[0]) }} to {{ diff(s.interval[1]) }}</strong
          >. We resample complete tasks with replacement {{ format(RESAMPLES) }} times, keeping each
          task’s two agents and repeats together.
        </p>
        <p v-else>
          {{
            s.missing
              ? 'There are missing pairs.'
              : 'The measured effects show no spread. A bootstrap interval would be misleading.'
          }}
        </p>
        <p>
          This interval describes sensitivity to the task mix. A small, curated suite can miss whole
          classes of failures.
        </p>
      </section>
      <section class="chunk">
        <h3>How consistent is the direction?</h3>
        <p v-if="s.p !== null">
          Of {{ s.gains + s.losses }} tasks that changed, {{ s.gains }} favored the candidate and
          {{ s.losses }} favored the baseline. A two-sided exact sign test gives
          <strong>p {{ s.p < 0.001 ? '' : '= ' }}{{ probability(s.p) }}</strong
          >.
        </p>
        <p>
          Under equal odds of either direction among independent changed tasks, the p-value measures
          how often a split this uneven or more extreme would occur. Ties stay in the average but do
          not vote on direction.
        </p>
      </section>
      <section class="chunk">
        <h3>Would you ship it?</h3>
        <p>
          We call a direction only when p is below 0.05 and the entire interval is on the same side
          of zero. An observed tie cannot establish equivalence. Any critical miss in the candidate
          blocks rollout, even with a higher average.
        </p>
        <p class="muted">
          Treat these results as evidence for this suite. Check a representative holdout and review
          any regressions before changing a live agent.
        </p>
      </section>
    </div>
  </Sheet>
</template>
