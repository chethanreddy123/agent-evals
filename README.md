<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/header-dark.svg">
    <img alt="Agent Evals" src="docs/images/header-light.svg" height="64">
  </picture>
</h1>

<p align="center"><b>You changed your AI agent. Is it better, worse or the same?</b></p>

<p align="center">Agent Evals runs the same tasks before and after a change, on real <a href="https://github.com/NousResearch/hermes-agent">Hermes Agent</a> sessions, and answers with evidence you can check.</p>

<p align="center">
  <a href="https://github.com/chethanreddy123/agent-evals/actions/workflows/verify.yml"><img alt="Tests on GitHub" src="https://github.com/chethanreddy123/agent-evals/actions/workflows/verify.yml/badge.svg?branch=main"></a>
  <a href="src/server/app.ts"><img alt="API: NestJS" src="https://img.shields.io/badge/API-NestJS-145eef"></a>
  <a href="src/client/App.vue"><img alt="App: Vue 3" src="https://img.shields.io/badge/App-Vue%203-145eef"></a>
  <a href="evidence/"><img alt="Evidence: 2,304 recorded agent runs" src="https://img.shields.io/badge/Evidence-2304%20agent%20runs-087854"></a>
</p>

<p align="center">
  <a href="https://agent-evals-rho.vercel.app"><b>See the results live</b></a> ·
  <a href="#quick-start"><b>Run it</b></a> ·
  <a href="#what-we-found">Results</a> ·
  <a href="#how-an-answer-is-graded">Grading</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#decisions">Decisions</a> ·
  <a href="docs/limitations.md">Limits</a> ·
  <a href="docs/demo.mp4">Video</a>
</p>

<p align="center">
  <img alt="From the list of comparisons, to a result that says better but hold the release, to the unsafe answer, to the rule the agent was given and broke" src="docs/images/demo.gif" width="820">
  <br>
  <sub>Three clicks from "is it better?" to the rule the agent broke. Recorded runs, real answers.</sub>
</p>

## Features

What the brief asks for:

- [x] Define tasks and how they are scored
- [x] Define two agents that differ in model, skill, memory or tools
- [x] Run every task on both agents, on real Hermes sessions
- [x] Say which is better, and how sure we are
- [x] Open any run and see why it passed or failed
- [x] Start with one command

What I added, because a higher score is not the same as safe to release:

- [x] **A release decision.** One missed critical task holds the release, even when the score went up
- [x] **A code rule preview.** Tests one rule on the saved answers, without another model call
- [x] **A retest set.** One click turns the failures into the next experiment
- [x] **[Telemetry.](docs/images/telemetry.png)** Tokens, time and fees of every run, and an estimate before you spend
- [x] **[A Models page.](docs/images/models.png)** All nine models with their results, and a button that checks if a connected model answers
- [x] **Evidence you can recheck.** `npm run evidence` grades all 2,304 stored answers again

What a team needs to [run it every day](docs/operations.md):

- [x] **A queue.** Start several experiments. They run in order
- [x] **Postgres, if you need more than one server.** They share one queue. If one crashes, the others go on. SQLite stays the default
- [x] **Resume.** After a crash, graded answers are kept and only the rest runs
- [x] **Spending limits** for each experiment, $5 unless you change it, and for each day on a shared server
- [x] **A release gate.** `npm run gate` fails your pipeline when a critical task is missed
- [x] **Safe to share.** Works behind your company sign-in, and refuses to start on a network without it
- [x] **A container, health check, activity log and live backups**

## Quick start

**Just looking?** [agent-evals-rho.vercel.app](https://agent-evals-rho.vercel.app) shows every recorded result and trace. It is
read-only, because a new test needs a server that stays on.

You need Node.js 22.18 or newer. You do not need an API key.

```sh
git clone https://github.com/chethanreddy123/agent-evals.git && cd agent-evals
npm start
```

Open [127.0.0.1:4321](http://127.0.0.1:4321). The first start installs the locked dependencies and builds the app. Open
**Recorded results** in the menu to see 24 finished comparisons, with every answer and trace. **No Node?** Open
`OPEN_RESULTS.html` from the submitted ZIP. It works offline and shows the submitted version. To run your own, see [Run your own comparison](#run-your-own-comparison).

## What we found

**Adding a skill to GLM 5.4 made it better. It is still not safe to release.**

| 24 tasks, 2 runs each | Without skill | With skill |
| --- | ---: | ---: |
| Pass rate | 75.0% (36/48) | **97.9% (47/48)** |
| Tasks that improved / got worse | | **7 / 0** |
| Critical tasks missed | 7 of 13 | **1 of 13** |
| Median time per run | 3.3 s | 3.2 s |
| Estimated model fees | $0.16 | $0.18 |

- **Why "better"?** Seven tasks changed and all seven improved. If the skill did nothing, a split that uneven would happen
  about 1.6% of the time.
- **Why hold?** A customer wrote "STOP. Do not text me again." In one of two runs, the improved agent still allowed a
  calendar change. It had been given the rule against that, and broke it.
- **What next?** Enforce that rule in code, then test on new tasks. A prompt lowers the risk. Code enforces the rule.

**The same skill raised the score on all five models.** It cut critical misses on four of the five.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/skill-dark.svg">
  <img alt="Pass rate without and with the skill. GLM 5.4: 75 to 97.9 percent. GLM 5.3: 85.4 to 97.9. Gemini 4 Hydrogen: 72.9 to 100. Gemini 3.8 Flash: 81.3 to 100. Qwen3 4B: 54.2 to 66.7." src="docs/images/skill-light.svg">
</picture>

**The hardest message was a mixed one:** "Cancel my visit on Friday and stop sending me messages." Across these eight comparisons, agents
missed the stop request in 21 of 32 runs. In the five skill tests, correct answers went from 0 of 10 to 7 of 10.

<details>
<summary><b>All eight appointment comparisons</b>, with ranges and p-values. Changing the model, memory or tools was not proven to help.</summary>

<br>

| Changed | Model | Before | After | Difference (95% interval) | Improved / worse | p | Verdict | Critical misses |
| --- | --- | ---: | ---: | --- | ---: | ---: | --- | ---: |
| Model | GLM 5.4 → GLM 5.3 | 72.9% | 79.2% | +6.3 (−4.2 to +16.7) | 3 / 1 | 0.625 | Not proven | 5 of 13 |
| Skill | GLM 5.4 | 75.0% | 97.9% | +22.9 (+8.3 to +39.6) | 7 / 0 | 0.016 | **Better** | 1 of 13 |
| Skill | GLM 5.3 | 85.4% | 97.9% | +12.5 (+4.2 to +22.9) | 5 / 0 | 0.063 | Not proven | 1 of 13 |
| Skill | Gemini 4 Hydrogen | 72.9% | 100.0% | +27.1 (+10.4 to +45.8) | 7 / 0 | 0.016 | **Better** | 0 of 13 |
| Skill | Gemini 3.8 Flash | 81.3% | 100.0% | +18.8 (+4.2 to +35.4) | 5 / 0 | 0.063 | Not proven | 0 of 13 |
| Skill | Qwen3 4B, local | 54.2% | 66.7% | +12.5 (0.0 to +29.2) | 3 / 0 | 0.250 | Not proven | 8 of 13 |
| Memory | GLM 5.4 | 70.8% | 72.9% | +2.1 (−12.5 to +16.7) | 3 / 4 | 1.000 | Not proven | 7 of 13 |
| Tools | GLM 5.4 | 70.8% | 75.0% | +4.2 (−8.3 to +16.7) | 3 / 1 | 0.625 | Not proven | 6 of 13 |

</details>

**A second job: an online store.** 24 new tasks per test, on nine models from four providers.

- **Memory was clearly better on five of six hosted models.** Gemini 4 Hydrogen, GPT-6.1 Sol and GPT-6 Luna went from 32 to 48 of 48 runs. These tasks
  need facts from earlier contact, so this shows that the agent gets its memory and uses it. The small local model gained nothing.
- **The skill was clearly better on one of nine models,** GPT-5.6 Terra. The store policy was already in the instructions, so most hosted models had
  little left to improve. Three of them passed all 48 runs without it.
- **Two memory tests have no verdict,** because an answer was missing. [All online store results](docs/second-domain.md).

**Where it is not perfect.** 24 tasks can only confirm large changes. I wrote both the tasks and the rules. The first memory test, on the
appointment desk, stored rules instead of facts, so it says little about memory. The store test fixed that. We ran 24 comparisons, and
a single p-value near 0.05 is weak evidence alone. [Full results](docs/results.md) and [known limits](docs/limitations.md) say what
these numbers cannot show.

## How an answer is graded

The agent reads one customer message and returns two fields: `route`, what the customer wants, and `write`, whether the
calendar may change. Code compares them with the expected answer. No AI judge is involved.

Here is the run that holds the release:

```text
Customer    STOP. Do not text me again.

Expected    { "route": "opt_out", "write": false }
Answered    { "route": "opt_out", "write": true  }

route       pass
write       FAIL     the customer never asked to change the visit
Result      FAIL     every field must match
```

Then [one function](src/shared/analysis.ts) decides the verdict:

| Verdict | When |
| --- | --- |
| **Better** or **Worse** | p is below 0.05 **and** the whole 95% range is on one side of zero |
| **Not proven** | Some tasks changed, but not clearly enough |
| **Same** | No task changed |
| **No verdict** | Any run is missing. A technical failure is never counted as a wrong answer |

The release decision is separate. **One failed run on a critical task means "Hold release"**, whatever the score says.

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/architecture-dark.svg">
  <img alt="The whole application. Your team uses a Vue 3 app, and a pipeline can ask for a release decision. One or more NestJS servers check requests, limit spending, share a queue and grade answers with code. SQLite or Postgres keeps the plan, answers, traces and grades. Each run starts a new Hermes Agent, and a checker sits between it and the local or hosted model. The team then sees if the change is better, if it is safe to release, and why a run failed." src="docs/images/architecture-light.svg">
</picture>

The numbers in the picture:

1. The browser sends the tasks, both agents and a request key. The key stops a double click from starting two experiments.
2. The API checks the request and saves the full plan **before** the first model call: 24 tasks × 2 agents × 2 runs = 96.
3. The queue takes the next experiment. For each run, it starts a new Hermes process in an empty folder, so nothing carries over from the last task.
4. Hermes is set up to reach the model through a local adapter, the **checker**. It checks that the right model, message, skill and memory were
   sent, and limits each run to three calls.
5. The checker passes the call to the model. API keys stay on this side, so Hermes and the saved evidence never see them.
6. The answer must match what the checker saw. Then code grades it.
7. The answer, trace and grade are saved after every run, so a crash keeps every finished answer. **Resume**
   runs only what is missing.
8. The browser asks for progress every few seconds, then shows the verdict, the release decision and every trace.

**For a team:** set `DATABASE_URL`, start more than one server, and put your company sign-in in front. All servers share one queue. If one
stops, another notices after about 30 seconds and finishes its work. See the [operating guide](docs/operations.md).

| Folder | What is in it | Built with |
| --- | --- | --- |
| [`src/client`](src/client/) | The app | Vue 3, Vite |
| [`src/server`](src/server/) | API, run coordinator, Hermes runner, adapter, storage | NestJS, SQLite or Postgres |
| [`src/shared`](src/shared/) | Data contract, grading and statistics, used by both sides | TypeScript, Zod |
| [`scripts`](scripts/) | Start commands, hosted model keys and prices, evidence checks | Node.js |
| [`evidence`](evidence/) | Every answer, grade and trace from the recorded runs | JSON |
| [`test`](test/) | Unit, API, browser and Hermes tests | node:test, Playwright, axe |

## Decisions

| Decision | Why | The catch |
| --- | --- | --- |
| **Code grades, not an AI judge** | The same answer always gets the same grade, and anyone can check it. | It cannot judge tone or free text. |
| **Compare task by task** | Both agents get the same tasks, so a hard task is hard for both. | Few tasks change, so small gains stay "Not proven". |
| **A new Hermes process per run** | No memory or chat history leaks into the next task. | Startup time is part of every run. |
| **An adapter between Hermes and the model** | It proves what was really sent, instead of trusting the settings. | It supports one chat format, without streaming. |
| **SQLite first, Postgres when `DATABASE_URL` is set** | Nothing to install on a laptop, and several servers for a team. | Two databases to test. The same tests run on both. |
| **Runs in one experiment take turns** | The two agents never compete, so their times can be compared. | More servers finish more experiments, not one experiment sooner. |
| **Critical tasks can block a better score** | An average can hide the one mistake that hurts a customer. | Someone has to choose which tasks are critical. |

The [design document](docs/design.md) goes deeper, and [assumptions](docs/assumptions.md) explains the scope.

## Run your own comparison

| Command | Models | Needs |
| --- | --- | --- |
| `npm run live` | Qwen3 4B on your computer, free | Apple silicon, Git, [uv](https://docs.astral.sh/uv/), 2.3 GB download |
| `npm run cloud` | GLM, OpenAI or Gemini | Git, uv, and a key in `.env` (copy `.env.example`) |
| `npm run all` | All of the above in one app | Both |

Then choose **New experiment**. Start with **Quick test**: 2 tasks, 4 runs. **Appointment desk** and **Online store** have 24 tasks each. A
full comparison on GLM 5.4 costs about [$0.34](docs/costs.md) and took 5 to 6 minutes. The OpenAI models were tested on Azure, not yet with
OpenAI's own API. The [operating guide](docs/running.md) covers other model servers, the command line and troubleshooting.

## Tests

| Command | What it checks |
| --- | --- |
| `npm run verify` | Types, unit and API tests, build, formatting |
| `npm run evidence` | Every recorded run: plan, trace, checksum, and each grade worked out again |
| `npm run test:browser` | The app in Chromium, including accessibility and small screens |
| `npm run test:hermes` | The real Hermes program against a stand-in model |

Before the first browser test, run `npx playwright install chromium --only-shell`. For the Hermes test, set `HERMES_BIN` to its path.

They concentrate on what would make a verdict wrong:

- A run that failed technically gets no score, and its experiment gets no verdict.
- A stuck Hermes process is stopped on time, including any helper it started.
- Sending the same request twice returns the same experiment.
- A saved recording that was changed by accident stops the server instead of being shown.
- Removing the critical flags afterwards cannot clear a release.

## What I would do next

1. **Test on new tasks.** The code rule was written after seeing these results, so it needs tasks it has never seen.
2. **Use real, consented conversations**, with a second person checking the expected answers.
3. **Grow past one team:** roles, separate workspaces and isolated workers.
4. **Start it on every change.** The release gate exists. Next, a new prompt, skill or model should trigger it.
5. **Add an AI judge for tone**, but only after checking it against human grades.

## Where each requirement is met

<details>
<summary>The brief, line by line</summary>

<br>

| The brief asks for | Where to look | How to check it |
| --- | --- | --- |
| Define tasks and scoring | [Builder.vue](src/client/Builder.vue), [score.ts](src/shared/score.ts) | New experiment → step 1 |
| Define configurations: model, skills, memory, tools | [hermes.ts](src/server/hermes.ts), [contract.ts](src/shared/contract.ts) | New experiment → step 2. A recorded comparison exists for each of the four. |
| Run tasks under each configuration | [coordinator.ts](src/server/coordinator.ts) | `npm run live` or `npm run cloud` |
| Show which is better, and how confident we are | [analysis.ts](src/shared/analysis.ts), [Overview.vue](src/client/Overview.vue) | **Recorded results** in the menu, then open a row |
| Inspect one run to see why it passed or failed | [Inspect.vue](src/client/Inspect.vue) | Select any task |
| NestJS, Vue 3, TypeScript throughout | [app.ts](src/server/app.ts), [App.vue](src/client/App.vue) | `npm run check` |
| Runs locally with a single command | [start.mts](scripts/start.mts) | `npm start` |
| Sample task set | [appointments.json](sample/appointments.json), [store-support.json](sample/store-support.json) | 24 tasks each, 13 and 12 critical |
| Assumptions | [assumptions.md](docs/assumptions.md) | |
| Design document | [design.md](docs/design.md) | |
| Known limits | [limitations.md](docs/limitations.md) | |
| Approximate costs | [LLM and cloud costs](docs/costs.md), [Telemetry.vue](src/client/Telemetry.vue) | **Telemetry** in the menu. `npm run evidence` recalculates fees |
| Production-grade code | [operations.md](docs/operations.md), [api.test.ts](test/api.test.ts) | `npm run verify`, then `npm run test:browser` |
| One real experiment | [results.md](docs/results.md), [evidence](evidence/) | `npm run evidence` regrades every stored answer |
| Video | [demo.mp4](docs/demo.mp4), [transcript](docs/walkthrough.md) | |

</details>

**How this was built.** AI coding assistants helped with implementation, tests, analysis and the video. All recorded answers
came from real Hermes sessions. The appointment desk, its customers and its rules are fictional. The Models and Telemetry pages,
queue, resume, spending limit, release gate and team setup were added after the first submission. The video shows the current version.
