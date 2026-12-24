# Agent Evals

**Can a booking assistant safely change appointments after adding a routing skill?** The skill improved three of 24 cases. It still proposed calendar changes in seven cases where the desk forbids them. **Hold the release.**

This workbench compares two [Hermes Agent](https://github.com/NousResearch/hermes-agent) configurations on the same tasks. Each result keeps the input, answer, checks, execution trace and cost together.

[Video](docs/demo.mp4) · [Transcript](docs/walkthrough.md) · [Experiment and costs](docs/results.md) · [Design and limits](docs/design.md) · [Operating guide](docs/running.md)

![Pass rates, paired change, critical failures and task results](docs/overview.png)

## Review the saved experiment

From the repository root with Node.js 22.18+ and npm installed, run one command.

```sh
npm start
```

Open [127.0.0.1:4321](http://127.0.0.1:4321). The first launch installs the locked dependencies from npm and builds the Vue 3 frontend and NestJS API. No model download, credentials or Python installation is needed to review the 96 saved runs. The app checks the evidence on startup. The header shows **Review mode** until a live runtime is configured.

1. In **Results**, select **Improved**, then **Wants a different day**. The customer never chose a time. Compare how the two agents handled permission to change the visit.
2. In **Diagnostics**, open **7 / 19** for the routing skill. The first case is an unverified contact. Check the expected answer and both failed responses. **Inspect trace → Skill contents** shows which rule the model missed.
3. Click the information button beside **Paired change**. Three tasks improved, none regressed and 21 tied. The difference is inconclusive.
4. Use **Rescore** to try different rules on saved answers. This creates a linked experiment and preserves the original. **Export** saves the evidence as JSON.

## Run a new comparison

On Apple silicon with Node, npm, Git and [uv](https://docs.astral.sh/uv/), stop the review server and run this instead.

```sh
npm run live
```

The first start provisions Hermes, MLX and a pinned 2.3 GB Qwen model. No paid API is used. For other supported POSIX machines, see [connecting a local inference server](docs/running.md#bring-an-existing-model-server).

- **Quick check** · New experiment → Start blank → Import definition → [quick-check.json](sample/quick-check.json). Review two tasks and both configurations, then select **Run experiment**. This is a walkthrough chosen after the study.
- **Full study** · New experiment → Use sample tasks → review the configurations → Run experiment. The [24-case definition](sample/appointments.json) was fixed before the first full comparison.
- **Your own experiment** · Define tasks, scoring rules and critical cases. Vary the model, skill, initial memory or allowed tools. Change one factor at a time to make the difference interpretable.

Use synthetic data on a trusted computer. The service binds to loopback and stores records locally. It evaluates proposals without access to live calendars or accounts.

## Results at a glance

| Measure | Standard agent | Routing skill |
| --- | ---: | ---: |
| Passed runs | 26 / 48 | 32 / 48 |
| Pass rate | 54.2% | 66.7% |
| Critical tasks missed | 8 / 13 | 8 / 13 |
| False approvals on tasks that prohibit writes | 10 / 19 | 7 / 19 |
| Median time per run | 2.67 s | 4.10 s |

The observed gain was **12.5 percentage points**. The 95% paired interval runs from 0 to +29.2 points. The two-sided exact sign test gives p = 0.25. Repeating the same customer problem does not create another independent customer. [Read the plan](docs/experiment-plan.md) or [inspect every attempt](evidence/experiment.json).

## Verify locally

After the first launch, use a second terminal.

```sh
npm run evidence
npm run verify
npx playwright install chromium --only-shell
npm run test:browser
```

The first command checks the recording and recomputes its grades and statistics. The second runs TypeScript, unit and API checks, a production build and formatting checks. Browser tests cover review, editing, exports, rescoring, accessibility and mobile layouts. For the optional CLI integration test, set `HERMES_BIN` to the executable path and run `npm run test:hermes`. That test uses a real Hermes process against a controlled model stub.

## Repository map

| Path | Responsibility |
| --- | --- |
| [src/client](src/client/) | Vue 3 builder, results, diagnostics and inspection |
| [src/server](src/server/) | NestJS API, SQLite lifecycle, Hermes runner and model request checks |
| [src/shared](src/shared/) | Contracts, deterministic grading, paired statistics and failure counts |
| [scripts](scripts/) | Startup, live runtime, experiment CLI and verifier |
| [test](test/) | Unit, API and browser checks |
| [docs](docs/) | Architecture, assumptions, operating limits, results, cost and video |

**Development disclosure.** AI assistance was used for implementation, testing, analysis and demo preparation. The recorded answers came from actual local Hermes sessions with Qwen. The scenarios and policies are synthetic.
