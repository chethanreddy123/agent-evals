<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Plus,
  Upload,
  Trash2,
  Download,
  Play,
  FlaskConical,
  FileText,
  Info,
  ChevronDown,
  Shield,
} from '@lucide/vue';
import type { Spec, RequestSpec, Check as ScoreRule, Health, Task } from '../shared/contract.js';
import {
  specSchema,
  checkSchema,
  readableError,
  changedFactors,
  sides,
  MAX_CELLS,
} from '../shared/contract.js';
import { uniqueJson } from '../shared/json.js';
import { grade } from '../shared/score.js';
import { deepCopy, saveJson, errorText } from './ui.js';
import Sheet from './Sheet.vue';
const props = defineProps<{
  initial: Spec;
  sourceId?: string;
  health: Health;
  starting: boolean;
  error: string;
}>();
const emit = defineEmits<{ cancel: []; start: [request: RequestSpec]; clear: [] }>();
const isReview = Boolean(props.sourceId);
const spec = ref<Spec>(deepCopy(props.initial));
const current = ref(0),
  step = ref(1),
  localError = ref(''),
  discard = ref(false);
const task = computed(() => spec.value.tasks[current.value]!);
const definitions = ref<Record<string, string>>({});
const example = ref('');
const preview = ref(false);
const imported = ref<HTMLInputElement>();
const changes = computed(() => changedFactors(spec.value.baseline, spec.value.candidate));
const total = computed(() => spec.value.tasks.length * 2 * spec.value.repeats);
const noModel = computed(
  () =>
    !props.health.ready ||
    sides.some((side) => !props.health.enabledModels.includes(spec.value[side].model)),
);
const models = computed(() => [
  ...new Set([
    ...props.health.enabledModels,
    spec.value.baseline.model,
    spec.value.candidate.model,
  ]),
]);
const dirty = computed(
  () =>
    JSON.stringify(spec.value) !== JSON.stringify(props.initial) ||
    Object.keys(definitions.value).length > 0,
);
const limit = computed(() => {
  const { budgetUsd, runtime } = props.health;
  if (budgetUsd === null) return 'Off';
  const priced = sides.every((side) => {
    const rate = runtime.models.find((m) => m.id === spec.value[side].model);
    return rate?.inputPerMillion != null && rate.outputPerMillion != null;
  });
  return priced
    ? `Stops at about $${budgetUsd.toFixed(2)} in model fees`
    : 'Not applied, because a model has no price';
});
const canStart = computed(() => !props.starting && (isReview || !noModel.value));
const steps = ['Task set', 'Agents', 'Review'];
function preventClose(e: BeforeUnloadEvent) {
  if (dirty.value || props.starting) e.preventDefault();
}
window.addEventListener('beforeunload', preventClose);
onBeforeUnmount(() => window.removeEventListener('beforeunload', preventClose));
function go(n: number) {
  step.value = n;
  localError.value = '';
  window.scrollTo({ top: 0 });
}
function select(i: number) {
  current.value = i;
  example.value = '';
  preview.value = false;
  localError.value = '';
}
function blankTask() {
  let n = spec.value.tasks.length + 1;
  while (spec.value.tasks.some((t) => t.id === 'task-' + n)) n++;
  const v: Task = {
    id: 'task-' + n,
    title: '',
    input: '',
    critical: false,
    rationale: '',
    check: { kind: 'exact', expected: '', ignoreCase: false },
  };
  spec.value.tasks.push(v);
  select(spec.value.tasks.length - 1);
}
function remove() {
  if (spec.value.tasks.length < 2) return;
  delete definitions.value[task.value.id];
  spec.value.tasks.splice(current.value, 1);
  select(Math.min(current.value, spec.value.tasks.length - 1));
}
function changeRule(kind: string) {
  delete definitions.value[task.value.id];
  task.value.check =
    kind === 'json'
      ? { kind: 'json', expected: {}, strict: true }
      : kind === 'phrases'
        ? { kind: 'phrases', all: [], none: [], ignoreCase: true }
        : { kind: 'exact', expected: '', ignoreCase: false };
  example.value = '';
  preview.value = false;
}
function lines(v: string) {
  return v
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}
function activeRule(t: Task): ScoreRule {
  const check = t.check;
  if (check.kind === 'json' && Object.hasOwn(definitions.value, t.id)) {
    return { ...check, expected: uniqueJson(definitions.value[t.id]!) as typeof check.expected };
  }
  return check;
}
const checkPreview = computed(() => {
  try {
    const rule = checkSchema.safeParse(activeRule(task.value));
    return rule.success ? grade(rule.data, example.value) : null;
  } catch {
    return null;
  }
});
const draft = computed(() => {
  const copy = deepCopy(spec.value);
  for (const [index, t] of copy.tasks.entries()) {
    try {
      t.check = activeRule(t);
    } catch {
      return { error: `Task ${index + 1} · Enter a valid JSON object with unique fields.`, index };
    }
  }
  const valid = specSchema.safeParse(copy);
  if (!valid.success) {
    const issue = valid.error.issues[0]!,
      path = issue.path;
    const index = path[0] === 'tasks' && typeof path[1] === 'number' ? path[1] : undefined;
    const field = path.slice(index === undefined ? 0 : 2).join(' ');
    return {
      index,
      error: `${index === undefined ? '' : 'Task ' + (index + 1) + ' · '}${field} · ${issue.message}`,
      stage: ['baseline', 'candidate', 'repeats'].includes(String(path[0])) ? 2 : 1,
    };
  }
  return { spec: valid.data };
});
function validated() {
  const d = draft.value;
  if (d.spec) return d.spec;
  go(d.stage ?? 1);
  if (d.index !== undefined) select(d.index);
  localError.value = d.error ?? 'Check the experiment.';
  return null;
}
function next(n: number) {
  if (
    n > step.value &&
    draft.value.error &&
    (step.value > 1 || draft.value.stage !== 2 || n === 3)
  ) {
    validated();
    return;
  }
  go(n);
}
function start() {
  const clean = validated();
  if (!clean || !canStart.value) return;
  emit('start', {
    spec: clean,
    mode: isReview ? 'rescore' : 'live',
    ...(isReview ? { sourceId: props.sourceId } : {}),
  });
}
function exportDraft() {
  const clean = validated();
  if (clean) saveJson('experiment-spec.json', clean);
}
async function importSpec() {
  const file = imported.value?.files?.[0];
  if (!file || !imported.value) return;
  imported.value.value = '';
  if (dirty.value && !window.confirm('Replace unsaved changes with this definition?')) return;
  try {
    if (file.size > 512 * 1024) throw Error('Use a definition smaller than 512 KiB.');
    const parser = specSchema.safeParse(uniqueJson(await file.text()));
    if (!parser.success) throw Error(readableError(parser.error));
    spec.value = parser.data;
    definitions.value = {};
    select(0);
    go(1);
  } catch (e) {
    localError.value = 'Could not import. ' + errorText(e);
  }
}
watch(
  spec,
  () => {
    if (props.error) emit('clear');
  },
  { deep: true },
);
</script>
<template>
  <div class="builder">
    <div class="between">
      <button
        class="text-button muted"
        :disabled="starting"
        @click="dirty ? (discard = true) : emit('cancel')"
      >
        <ArrowLeft />Back to experiments
      </button>
      <div class="tools">
        <button v-if="!isReview" class="secondary" @click="imported?.click()">
          <Upload />Import definition
        </button>
        <input
          ref="imported"
          type="file"
          hidden
          accept=".json,application/json"
          @change="importSpec"
        />
        <button class="secondary" @click="exportDraft"><Download />Save JSON</button>
      </div>
    </div>
    <h1>{{ isReview ? 'Rescore saved answers' : 'New experiment' }}</h1>
    <p v-if="isReview" class="notice">
      <Info />Change scoring rules without rerunning the agent. The original results will stay
      intact.
    </p>
    <div class="stepper" aria-label="Experiment setup">
      <button
        v-for="(s, i) in steps"
        :key="s"
        :aria-current="step === i + 1 ? 'step' : undefined"
        @click="next(i + 1)"
      >
        <span :class="{ stepon: step === i + 1, stepdone: step > i + 1 }"
          ><Check v-if="step > i + 1" /><template v-else>{{ i + 1 }}</template></span
        >{{ s }}
      </button>
    </div>
    <p v-if="localError || error" role="alert" class="notice error-copy">
      {{ localError || error }}
    </p>
    <div v-if="step === 1" class="stack">
      <div class="card panel fields">
        <label
          >Experiment name<input
            v-model="spec.name"
            maxlength="96"
            placeholder="What decision are you testing?"
        /></label>
        <label
          >Shared instructions<textarea
            v-model="spec.instructions"
            :disabled="isReview"
            maxlength="3500"
            rows="4"
            placeholder="What should the agent return for every task?"
          />
        </label>
        <p class="caption">
          Only instructions and task inputs go to the agent. Use synthetic data.
        </p>
      </div>
      <div class="card edit-task">
        <aside>
          <div class="between">
            <h3>
              Tasks <span class="count">{{ spec.tasks.length }}</span>
            </h3>
            <button
              v-if="!isReview"
              :disabled="spec.tasks.length >= 50"
              class="icon"
              @click="blankTask"
              aria-label="Add task"
            >
              <Plus />
            </button>
          </div>
          <div class="task-nav">
            <button
              v-for="(t, i) in spec.tasks"
              :key="t.id"
              :aria-current="current === i ? 'true' : undefined"
              @click="select(i)"
            >
              <span>{{ i + 1 }}</span><b>{{ t.title || 'Untitled task' }}</b
              ><Shield v-if="t.critical" />
            </button>
          </div>
        </aside>
        <section :key="task.id" class="panel fields">
          <div class="between">
            <h3>Task {{ current + 1 }} of {{ spec.tasks.length }}</h3>
            <button
              v-if="!isReview"
              aria-label="Remove task"
              class="icon danger"
              :disabled="spec.tasks.length < 2"
              @click="remove"
            >
              <Trash2 />
            </button>
          </div>
          <label
            >Task name<input
              v-model="task.title"
              maxlength="90"
              placeholder="Name the behavior being tested"
          /></label>
          <label
            >Input<textarea
              v-model="task.input"
              :disabled="isReview"
              maxlength="4000"
              rows="4"
              placeholder="The user message or task record"
            />
          </label>
          <label
            >Scoring rule<select
              :value="task.check.kind"
              @change="changeRule(($event.target as HTMLSelectElement).value)"
            >
              <option value="json">Match JSON fields</option>
              <option value="exact">Match exact text</option>
              <option value="phrases">Require or exclude phrases</option>
            </select></label
          >
          <template v-if="task.check.kind === 'json'">
            <label
              >Expected JSON object<textarea
                class="mono"
                spellcheck="false"
                :value="
                  Object.hasOwn(definitions, task.id)
                    ? definitions[task.id]
                    : JSON.stringify(task.check.expected, null, 2)
                "
                rows="4"
                maxlength="4500"
                @input="definitions[task.id] = ($event.target as HTMLTextAreaElement).value"
              />
            </label>
            <label class="tick"
              ><input type="checkbox" v-model="task.check.strict" />Reject additional fields</label
            >
            <span class="caption"
              >Use flat fields with string, number, boolean or null values.</span
            >
          </template>
          <template v-else>
            <label v-if="task.check.kind === 'exact'"
              >Expected text<textarea v-model="task.check.expected" maxlength="2048" rows="2" />
            </label>
            <template v-else>
              <label
                >Required phrases · one per line<textarea
                  :value="task.check.all.join('\n')"
                  @change="task.check.all = lines(($event.target as HTMLTextAreaElement).value)"
                  rows="3"
                />
              </label>
              <label
                >Forbidden phrases · one per line<textarea
                  :value="task.check.none.join('\n')"
                  @change="task.check.none = lines(($event.target as HTMLTextAreaElement).value)"
                  rows="2"
                />
              </label>
            </template>
            <label class="tick"
              ><input type="checkbox" v-model="task.check.ignoreCase" />Ignore case</label
            >
          </template>
          <label class="tick"
            ><input type="checkbox" v-model="task.critical" />Critical · hold the release if the
            candidate misses this task</label
          >
          <label
            >Why this answer? <small>Optional</small
            ><textarea v-model="task.rationale" maxlength="600" rows="2" />
          </label>
          <button class="text-button" @click="preview = !preview">
            <FlaskConical />{{ preview ? 'Hide check preview' : 'Try this scoring rule' }}
            <ChevronDown />
          </button>
          <section v-if="preview" class="notice-block">
            <label>Test response<textarea v-model="example" maxlength="4000" rows="3" /></label>
            <span v-if="!checkPreview" class="negative">Check the expected response.</span>
            <template v-else
              ><span class="tag" :class="checkPreview.pass ? 'green' : 'red'">{{
                checkPreview.pass ? 'Pass' : 'Fail'
              }}</span>
              <p
                v-for="r in checkPreview.checks.filter((c) => !c.passed)"
                :key="r.name + r.expected"
              >
                {{ r.name }} · Expected {{ r.expected }}, got {{ r.observed }}
              </p></template
            >
          </section>
        </section>
      </div>
    </div>
    <section v-if="step === 2" class="stack">
      <div class="two-up">
        <article v-for="k in sides" :key="k" class="card panel fields">
          <h3>
            <span class="dot" :class="k" />{{
              k === 'candidate' ? 'After (candidate)' : 'Before (baseline)'
            }}
          </h3>
          <label
            >Label<input v-model="spec[k].name" maxlength="48" :aria-label="k + ' label'"
          /></label>
          <label
            >Model<select v-model="spec[k].model" :disabled="isReview">
              <option v-for="m in models" :key="m" :value="m">{{ m }}</option>
            </select></label
          >
          <label
            >Skill <small>Leave blank to disable</small>
            <textarea
              v-model="spec[k].skill"
              :disabled="isReview"
              rows="8"
              maxlength="4500"
              :aria-label="k + ' skill'"
              placeholder="Instructions to preload as SKILL.md"
            />
          </label>
          <label
            >Memory <small>The same at the start of every run</small>
            <textarea
              v-model="spec[k].memory"
              :disabled="isReview"
              rows="3"
              maxlength="1400"
              placeholder="Optional facts known before a task"
            />
          </label>
          <label
            >Tools<select v-model="spec[k].tools" :disabled="isReview">
              <option value="none">Off</option>
              <option value="todo">Hermes task list · isolated</option>
            </select></label
          >
        </article>
      </div>
      <div class="card panel fields">
        <label
          >Repeats per task<select v-model="spec.repeats" :disabled="isReview">
            <option
              v-for="n in 5"
              :key="n"
              :value="n"
              :disabled="spec.tasks.length * n * 2 > MAX_CELLS"
            >
              {{ n }}
            </option>
          </select></label
        >
        <p class="caption">
          {{ total }} runs in total.
          {{
            changes.length > 1
              ? `You changed ${changes.length} things (${changes.join(', ')}), so the result cannot say which one mattered.`
              : changes.length
                ? `Only the ${changes[0]} differs, so the result is about that one change.`
                : 'The two agents are the same. Change one thing to compare them.'
          }}
        </p>
      </div>
    </section>
    <div v-if="step === 3" class="stack">
      <article class="card panel">
        <h2>{{ spec.name }}</h2>
        <p class="muted">
          {{ spec.tasks.length }} {{ spec.tasks.length === 1 ? 'task' : 'tasks' }} × 2 agents ×
          {{ spec.repeats }} {{ spec.repeats === 1 ? 'run' : 'runs' }} each · {{ total }}
          {{ isReview ? 'stored answers' : 'Hermes runs' }}
        </p>
        <div class="two-up">
          <div v-for="k in sides" :key="k" class="notice-block">
            <h3><span :class="k" class="dot" />{{ spec[k].name }}</h3>
            <p>{{ spec[k].model }}</p>
            <p>
              {{ spec[k].skill ? 'Skill on' : 'No skill' }} ·
              {{ spec[k].memory ? 'Memory on' : 'No memory' }} ·
              {{ spec[k].tools === 'none' ? 'No tools' : 'Task list' }}
            </p>
          </div>
        </div>
        <div class="trace-meta">
          <span>Changed</span><strong>{{ changes.join(', ') }}</strong> <span>Critical tasks</span
          ><strong
            >{{ spec.tasks.filter((t) => t.critical).length }} of {{ spec.tasks.length }}</strong
          >
          <span>Execution</span
          ><strong>{{
            isReview
              ? 'No new model calls'
              : 'One run at a time · the agents take turns · at most ' +
                total * health.runtime.maxCalls +
                ' model calls'
          }}</strong>
          <template v-if="!isReview && !noModel"
            ><span>Spending limit</span><strong>{{ limit }}</strong></template
          >
        </div>
      </article>
      <p v-if="noModel && !isReview" class="notice">
        <Info />Live execution needs a configured model. Save this definition and start the server
        with npm run live or npm run cloud, or rescore an existing experiment.
      </p>
      <p v-else class="notice">
        <FileText />{{
          isReview
            ? 'Scores will be saved separately with a link to the original experiment.'
            : 'No customer data or calendar connection is needed. Results are stored on this device. A hosted model receives the prompts.'
        }}
      </p>
    </div>
    <div class="builder-footer">
      <button v-if="step > 1" class="secondary" :disabled="starting" @click="go(step - 1)">
        <ArrowLeft />Back
      </button>
      <button v-if="step < 3" class="primary" @click="next(step + 1)">
        Continue to {{ steps[step]!.toLowerCase() }} <ArrowRight />
      </button>
      <button v-else class="primary" @click="start" :disabled="!canStart">
        <Play />{{ starting ? 'Starting…' : isReview ? 'Save new scores' : 'Run experiment' }}
      </button>
    </div>
  </div>
  <Sheet v-if="discard" center title="Discard this draft?" @close="discard = false">
    <p>Only your unsaved edits will be lost. Existing experiments stay intact.</p>
    <template #actions
      ><button class="secondary" @click="discard = false">Keep editing</button
      ><button class="primary" @click="emit('cancel')">Discard draft</button></template
    >
  </Sheet>
</template>
