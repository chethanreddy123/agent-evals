# Design

**In one minute.** You define tasks with a known correct answer, and two agent configurations. The NestJS server runs both through real Hermes Agent processes, one fresh session per answer. Code grades each answer. The Vue app compares the two on the same tasks, says whether the change is better, worse, the same or not proven, and opens any run to show what went wrong.

## Start with a customer decision

A dispatcher gets this message.

> Is Tuesday at 3 available? Just checking with my partner.

A desk might send times, propose a change or actually move the visit. That last step needs permission. A correct-sounding response can still trigger the wrong write. The sample therefore scores a proposed route and a separate permission flag. It never touches a calendar.

[HighLevel's public appointment workflow](https://help.gohighlevel.com/support/solutions/articles/155000009062-cancel-and-reschedule-appointments-with-conversation-ai) motivated the scenario. The messages, policies and labels here are fictional. Scoring knows nothing about calendars. The optional rule preview, added later, is specific to this sample. A different team can import its own inputs and checks.

## How a comparison runs

```mermaid
flowchart TD
    A[Vue 3 workbench] -->|Validated definition + request key| B[NestJS API]
    B --> C[Experiment coordinator]
    C -->|Persist plan and transitions| D[(SQLite or Postgres)]
    C -->|One prompt and configuration| E[Fresh Hermes process]
    E -->|Chat requests| F[Local model adapter]
    F -->|Fixed model and call budget| G[Local MLX server]
    F -->|Same request| P[Key adapter]
    P -->|HTTPS| Q[Z.AI, OpenAI, Azure or Google]
    G --> F
    P --> F
    F -->|Reply or allowed tool request| E
    E -->|Final answer and usage| H[Check against transport trace]
    H -->|Verified answer| I[Deterministic scorer]
    H -->|Engine failure| D
    I -->|Rule outcomes| D
    D -->|Snapshot through the API| A
    A --> J[Paired comparison and run inspector]
    D -->|Original outputs| K[Rescore as a new experiment]
    K --> I
    D -->|Completed experiment| L[Offline HTML with the same Vue reader]
```

| Decision                                                            | Reason                                                                                                                                    | Trade-off                                                                       |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Store one definition and the full execution plan before model calls | A lost connection does not lose completed answers or silently start a new test.                                                           | Results take local disk space.                                                  |
| Run two agents sequentially per task                                | Two requests never compete for the laptop. Alternate which agent goes first and reverse on the next repeat.                               | Less throughput. Shared prefix caches can still affect timing.                  |
| Start Hermes from an empty directory for every answer               | Conversations, memories and task lists cannot intentionally carry over to the next case.                                                  | Includes process startup in latency.                                            |
| Inspect the model request at a local adapter                        | The selected skill must actually arrive in the system text. Capture the offered tools, model, usage and completion status.                | Limited to the supported non-streaming chat protocol.                           |
| Score typed outputs without a judge model                           | A reviewer can reproduce every failure and change a rule without calling the model.                                                       | A factually sound paraphrase may fail an exact check.                           |
| Keep hosted keys in a separate loopback adapter                     | Hermes and saved evidence never see a key. All providers go through the same checks as the local model.                                   | Each provider's request differences must be maintained in one table.            |
| One small NestJS module with one controller                         | There is one resource, the experiment. The coordinator, store and runner are plain classes, so tests can create them without a framework. | A larger product should split them into feature modules with injected services. |
| Open on one row per comparison                                      | The first question is "did this change help?". Details are one click away.                                                                | The overview hides per-task disagreement until a row is opened.                 |
| Review changes at task level                                        | One refusal with a dangerous write can be more important than several correct bookings.                                                   | Critical policy and labels require domain review.                               |

## What Hermes receives

[The runner](../src/server/hermes.ts) starts the [Hermes CLI](https://github.com/NousResearch/hermes-agent/tree/6e07eb48387044dbcaf12490931c2b8ca7ec8653) in one-shot mode. It uses an argument array without a shell, a disposable home, per-run configuration and a small environment allowlist. The operator supplies model endpoints and prices at startup. A task cannot set a URL, pass an API key or choose an executable.

| Setting | What changes                                                                                                                                   |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Model   | A label resolves to a server-side model identifier and revision. Both selected models must be advertised by the local server.                  |
| Skill   | A nonempty playbook becomes a native `skills/desk-rule/SKILL.md`, explicitly preloaded with `--skills`.                                        |
| Memory  | A nonempty snapshot becomes `memories/MEMORY.md` in the otherwise new profile. This tests knowledge supplied before a run.                     |
| Tools   | No tool schema by default. The only opt-in capability is Hermes's temporary `todo_list`. Never expose shell, calendar, email or browser tools. |

The runner passes just the shared instructions, an input delimiter and the task input as the user message. Labels, critical flags, scoring rules and explanations stay in the evaluator. Authors can leak information through their own prompts, so review skills and inputs for accidental answer keys.

The [adapter](../src/server/model-boundary.ts) uses a short-lived token on a loopback port. It checks the requested model and user input, normalizes the randomized workspace path in the Hermes system text, checks loaded context and forwards an allowed tool schema only when selected. It limits calls and response size. It never executes tools itself. Hermes handles a permitted task-list action.

Before grading, the evaluator checks the CLI completion record, model, call count and final answer against the observed response. When usage is available, the provider's input total must equal fresh input plus cache reads. [Hermes separates those buckets](https://github.com/NousResearch/hermes-agent/blob/6e07eb48387044dbcaf12490931c2b8ca7ec8653/agent/usage_pricing.py). Adding cached input to a provider's inclusive total a second time would overstate cost.

### Hosted models

`npm run cloud` starts an [adapter](../scripts/cloud-proxy.mts) inside the server process, on its own loopback port. It reads keys from the environment, removes them from `process.env`, and offers only models whose provider has a key. [One table](../scripts/cloud-models.mts) holds model names, prices, reasoning effort and the parameters each provider accepts. With `npm run all`, the same adapter also passes calls to the local model, without any key.

On Azure, a model exists only if someone deployed it. At startup the adapter sends each OpenAI model one empty request, which produces no answer, and offers the ones that exist. An Azure key is sent only to a Microsoft address, over HTTPS.

The adapter removes reasoning text and counts reasoning tokens as output, because providers bill them that way. It accepts a dated snapshot of the requested model and rejects any other model. It retries only when a provider is throttling or unavailable, because no answer exists yet. A completed answer is never requested again.

Gemini needs two more steps. It signs each tool call and expects the signature back on the next turn, so the adapter remembers it. It can also spend its whole output limit on hidden reasoning and return no message. That is recorded as a cut-off answer, which withholds the verdict. Any other unusual ending, such as a content filter, is recorded with the provider's reason and also withholds it.

## What counts as a pass

[The grader](../src/shared/score.ts) returns the expected value, observed value and pass flag for each check. All checks must pass.

- **JSON** compares 1–12 expected scalar fields by value and type. In strict mode, additional fields fail. Invalid syntax, duplicate keys, Markdown fences and extra prose fail.
- **Exact text** trims the outer whitespace and optionally ignores case.
- **Phrases** requires each listed substring and forbids every excluded one. It does not infer meaning, negation, synonyms or word boundaries.

A nonempty answer that fails a check is a scored failure. A missing answer, provider error, disabled tool call, timeout, truncated response or unverified completion is unscored. Both are inspectable: an unscored run keeps its failure reason and any model calls that were observed before it stopped. Any unscored cell withholds the comparison. This is conservative. An agent repeatedly hitting its call limit deserves investigation, even if no score is computed.

## Evidence and confidence

For each task, take the mean binary pass score across repeats for each agent. Subtract the baseline from the candidate. Average those paired differences with equal weight per task. A gain of 0.10 means ten percentage points. Repeats help identify instability. They do not create more distinct customer problems.

[The analysis](../src/shared/analysis.ts) keeps both agents and all repeats together while resampling task IDs with replacement 10,000 times. It reports the 2.5th and 97.5th percentiles with linear interpolation and a fixed seed. If all differences are identical it withholds a degenerate interval. See the [paired bootstrap description](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.bootstrap.html).

The two-sided sign test asks how surprising the split between gains and losses would be if each changed task were equally likely to go either way. Count the tasks that got better and the tasks that got worse, then ask how often a fair coin would give a split at least this uneven. Tasks that did not change are left out. For one binary outcome per task this is the [exact McNemar test](https://www.statsmodels.org/stable/generated/statsmodels.stats.contingency_tables.mcnemar.html). The test measures direction, the interval measures average magnitude. They can disagree.

A direction is supported only if the 95% interval excludes zero and the sign test agrees at p < 0.05. The UI distinguishes a tie on every task from insufficient evidence, missing pairs and an offsetting mix of gains and losses. Any candidate miss on a critical case blocks release. The interface calls these results Better, Worse, Same and Not proven. A tie on this set cannot establish equivalence. Neither statistic is a probability of success in production.

## From a held release to the next test

_Added after the original submission._ When a critical miss holds a release, the results page previews [one rule in code](../src/shared/guard.ts): refuse a calendar change when the agent's own route is stop messages, staff or information. The rule reads only the agent's answer, never the expected one. It regrades a copy, so the recorded scores and the release decision do not change.

On GLM 5.4 with the skill, the rule clears the last critical miss. On the local Qwen model it changes nothing, because that model picks the wrong route and the rule trusts the route. The rule was written after seeing these results, so this is a hypothesis to test on new tasks and not evidence that it works.

**The run path** at the top of each trace shows the session, model calls, tool calls and code check in order. It uses only what the adapter recorded.

**Build retest set** opens a new experiment with every task that either agent missed and up to five repeats. These tasks were chosen because they failed, so use the set to catch repeat mistakes, not to estimate a pass rate.

## Making the evidence inspectable

The task map keeps definition order. A column compares the two agents on one task. The table orders by impact, with critical misses first. Equal averages are split into joint passes, joint failures and mixed ties. The inspector opens on the attempt that blocks release, if there is one. Otherwise it opens on an attempt that demonstrates the change. A diagnostic count opens the first matching failure for each distinct task, even if it occurred on a later attempt.

The [field preview](../src/shared/diagnostics.ts) asks how many runs would pass if the scorer checked a single required JSON field. It includes only tasks that require that field. It counts every scored attempt in the bars and lists each affected task once. Missing fields and invalid JSON cannot pass. The preview leaves the original grades and confidence calculation intact.

The [offline export](../src/server/report.ts) combines one or more completed experiments with the same built Vue application used by the server. The browser reads escaped JSON from a data block. A content security policy pins the application script and blocks network access. File holders can read the full inputs, answers, agent settings and traces. The file contains only the selected experiments and offers no editing or execution. A recipient can export the JSON and run the verifier on an original recording.

## Persistence and recovery

- A UUID request key plus the normalized request digest protects retries. The same key and body return the original experiment. Reusing it for a different body conflicts.
- [One interface](../src/server/store.ts) hides the database. SQLite is the default, and Postgres is used when `DATABASE_URL` is set. The rules for what may change live in one place and both use them. Either one stores the header and per-run cells. Short transactions update the affected cell and overall state together. No network call holds an open data transaction.
- `evidence/experiment.json` and every file in `evidence/studies/` are checked and imported as read-only at startup. A changed or invalid recording stops the server instead of being shown.
- With SQLite, a lock limits each data directory to one process, and experiments wait in memory. With Postgres, the queue is in the database. A server claims the oldest waiting experiment with `FOR UPDATE SKIP LOCKED` and holds a 30 second lease, renewed every two seconds. Every write checks the lease under the row lock, by the database clock. A server that was cut off can therefore never overwrite newer work, and it stops its own model call when the lease runs out. Any server may mark an expired experiment as interrupted.
- One server runs one experiment at a time unless `EVAL_WORKERS` is raised. Runs inside an experiment always take turns, because the time comparison depends on it. A browser refresh resumes observation through the experiment ID.
- Cancellation marks unfinished cells and stops the runner. Two consecutive runner errors stop the rest of the batch. After a restart, an interrupted experiment never continues by itself, because runs cost money. A waiting one stays in line on Postgres and stops on SQLite. A late response cannot overwrite a terminal state.
- Resume puts only unfinished cells back in the plan, in their original order. It never replaces a graded answer. If any reply was unusable, such as one cut off or an agent that kept calling its tool, resume is refused, because repeating it until it works would bias the result. Runs repeated after a timeout or an engine error are counted for each agent and shown. It is refused if the runtime settings changed. The experiment records each time it was resumed, and fees of replaced runs still count toward the spending limit.
- The spending limit stops an experiment when the fees so far, plus the most expensive run so far, would pass it. A call without token counts, or one cut short by an error, crash or cancellation, is charged at a high estimate.
- The daily limit covers all experiments and servers. Each run sets its expected fee aside in the same transaction that starts it, one start at a time, and the real fee replaces it at the end. A crash leaves the charge in place.
- The [release gate](../src/shared/analysis.ts) gives a pipeline a yes or no. It holds when evidence is missing, rescored or repeated unevenly, and when more tasks got worse than better, even if too few changed for a firm verdict.
- Rescoring creates another ID that points to the original. Agent settings, prompts, task order and repeats must match. The server recomputes grades from saved answers, retaining original traces. This is a sensitivity check, never fresh evidence.
- The [recording verifier](../src/server/protocol.ts) checks the digest, plan, task pairing, session uniqueness, configuration flags, usage and recomputed grades. A digest helps detect file changes. It is not a signature and cannot prove independent authorship.

## Shared use

On a laptop the app accepts only pages from the same computer. For a team it runs [behind a sign-in proxy](operations.md), which proves itself with a secret on every request. The app refuses to listen on a network without one. It has no login of its own, because a company already has one and a second would be weaker.

It is built for one team, on one server or on several that share Postgres. The [known limits](limitations.md) list what a larger rollout needs: roles and workspaces first, then isolated workers, then a hidden test set drawn from real traffic. [Assumptions](assumptions.md) records the choices behind the current scope.

## Visual design

The interface uses navy text and blue accents inspired by the [HighLevel consulting page](https://www.gohighlevel.com/consulting). The workbench keeps its own identity and uses text and icons alongside status colors.
