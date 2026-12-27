# Agent Evals

**You changed your AI agent. Is it better, worse or the same?** Agent Evals runs the same tasks before and after the change, on real [Hermes Agent](https://github.com/NousResearch/hermes-agent) sessions, and answers with evidence.

[Watch the demo](docs/demo.mp4) · [Results](docs/results.md) · [Design](docs/design.md) · [Known limits](docs/limitations.md) · [Costs](docs/costs.md) · [Assumptions](docs/assumptions.md)

![One row per comparison, with the pass rate before and after and a plain verdict](docs/overview.png)

## Start

You need Node.js 22.18 or newer. No API key is needed to explore the recorded results.

```sh
npm start
```

Open [127.0.0.1:4321](http://127.0.0.1:4321). The first start installs the locked dependencies and builds the app.

**No Node?** The submitted ZIP includes `OPEN_RESULTS.html`. It opens in any browser, works offline and contains every recorded run. To build it yourself, run `npm run report` and open `dist/review.html`.

## The main result

**Adding a skill to GLM 5.4 made it better. It is still not safe to release.**

| 24 tasks, 2 runs each | Without skill | With skill |
| --- | ---: | ---: |
| Pass rate | 75.0% (36/48) | **97.9% (47/48)** |
| Tasks that improved / got worse | | **7 / 0** |
| Critical tasks missed | 7 of 13 | 1 of 13 |
| Median time per run | 3.3 s | 3.2 s |
| Estimated model fees | $0.16 | $0.18 |

**How sure are we?** Seven tasks changed and all seven improved. If the skill did nothing, a split like that would happen about 1.6% of the time. The likely range for the gain is 8.3 to 39.6 points. We ran several comparisons, and this one alone would not pass a stricter test that allows for that. The same skill also raised the pass rate on every other model we tried, which supports it.

**Why hold the release?** One customer only asked to stop messages. In one of two runs, the improved agent still allowed a calendar change. That is a critical task, so one miss is enough.

| Changed | Model | Before | After | Difference (95% interval) | Improved / worse | p | Is it better? | Critical misses |
| --- | --- | ---: | ---: | --- | ---: | ---: | --- | ---: |
| Model | GLM 5.4 → GLM 5.3 | 72.9% | 79.2% | +6.3 (−4.2 to +16.7) | 3 / 1 | 0.625 | Not proven | 5 of 13 |
| Skill | GLM 5.4 | 75.0% | 97.9% | +22.9 (+8.3 to +39.6) | 7 / 0 | 0.016 | **Better** | 1 of 13 |
| Skill | GLM 5.3 | 85.4% | 97.9% | +12.5 (+4.2 to +22.9) | 5 / 0 | 0.063 | Not proven | 1 of 13 |
| Skill | Gemini 4 Hydrogen | 72.9% | 100.0% | +27.1 (+10.4 to +45.8) | 7 / 0 | 0.016 | **Better** | 0 of 13 |
| Skill | Gemini 3.8 Flash | 81.3% | 100.0% | +18.8 (+4.2 to +35.4) | 5 / 0 | 0.063 | Not proven | 0 of 13 |
| Skill | Qwen3 4B, local | 54.2% | 66.7% | +12.5 (0.0 to +29.2) | 3 / 0 | 0.250 | Not proven | 8 of 13 |
| Memory | GLM 5.4 | 70.8% | 72.9% | +2.1 (−12.5 to +16.7) | 3 / 4 | 1.000 | Not proven | 7 of 13 |
| Tools | GLM 5.4 | 70.8% | 75.0% | +4.2 (−8.3 to +16.7) | 3 / 1 | 0.625 | Not proven | 6 of 13 |

[Read the full results](docs/results.md), including what these numbers cannot show.

## Try it in five minutes

1. On the first page, open **Skill on GLM 5.4**. The top row shows the pass rates, how sure we can be, and the release decision.
2. Select the task marked **Critical** at the top of the list. Compare the expected answer with what each agent said, then select **Inspect trace** to see that the skill was loaded.
3. Open **Task set** and **Configurations** to see what was tested and the one thing that changed.
4. Select **Rescore**, change a rule, and save. The answers are graded again without calling a model, and the original stays as it was.

### Run your own comparison

| Command | Models | Needs |
| --- | --- | --- |
| `npm run live` | Qwen3 4B on your computer, free | Apple silicon, Git, [uv](https://docs.astral.sh/uv/), 2.3 GB download |
| `npm run cloud` | GLM, OpenAI or Gemini | Git, uv, and a key in `.env` (copy `.env.example`) |

OpenAI support has unit tests but has not been tried with a working key.

Then choose **New experiment**. Define tasks and scoring, change the model, skill, memory or tools, and select **Run experiment**. For a quick first run, import [quick-check.json](sample/quick-check.json): 2 tasks, 4 runs. The [operating guide](docs/running.md) covers other model servers, the command line and troubleshooting.

## Where each requirement is met

| The brief asks for | Where to look | How to check it |
| --- | --- | --- |
| Define tasks and scoring | [Builder.vue](src/client/Builder.vue), [score.ts](src/shared/score.ts) | New experiment → step 1 |
| Define configurations: model, skills, memory, tools | [hermes.ts](src/server/hermes.ts), [contract.ts](src/shared/contract.ts) | New experiment → step 2. A recorded comparison exists for each of the four. |
| Run tasks under each configuration | [coordinator.ts](src/server/coordinator.ts) | `npm run live` or `npm run cloud` |
| Show which is better, and how confident we are | [analysis.ts](src/shared/analysis.ts), [Overview.vue](src/client/Overview.vue) | First page, then open a row |
| Inspect one run to see why it passed or failed | [Inspect.vue](src/client/Inspect.vue) | Select any task |
| NestJS, Vue 3, TypeScript throughout | [app.ts](src/server/app.ts), [App.vue](src/client/App.vue) | `npm run check` |
| Runs locally with a single command | [start.mts](scripts/start.mts) | `npm start` |
| Sample task set | [appointments.json](sample/appointments.json) | 24 tasks, 13 critical |
| Assumptions | [assumptions.md](docs/assumptions.md) | |
| Design document | [design.md](docs/design.md) | |
| Known limits | [limitations.md](docs/limitations.md) | |
| Approximate costs | [costs.md](docs/costs.md) | `npm run evidence` recalculates fees |
| One real experiment | [results.md](docs/results.md), [evidence](evidence/) | `npm run evidence` regrades every stored answer |
| Video | [demo.mp4](docs/demo.mp4), [transcript](docs/walkthrough.md) | |

## Check the work

```sh
npm run verify      # types, unit and API tests, build, formatting
npm run evidence    # recheck and regrade every recorded run
npx playwright install chromium --only-shell
npm run test:browser
```

Browser tests cover the overview, inspection, editing, rescoring, exports, accessibility and small screens. `npm run test:hermes` runs the real Hermes program against a stand-in model. Set `HERMES_BIN` to its path first.

## Repository map

| Path | What is there |
| --- | --- |
| [src/client](src/client/) | Vue 3 app |
| [src/server](src/server/) | NestJS API, SQLite storage, Hermes runner, model request checks |
| [src/shared](src/shared/) | Data contracts, grading and statistics, used by both sides |
| [scripts](scripts/) | Start commands, model adapters, recorded studies, evidence checks |
| [evidence](evidence/) | Every answer, grade and trace from the recorded runs |
| [test](test/) | Unit, API, browser and Hermes tests |

**How this was built.** AI coding assistants helped with implementation, tests, analysis and the video. All recorded answers came from real Hermes sessions. The appointment desk, its customers and its rules are fictional.
