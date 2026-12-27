# Known limits

## What the results cannot tell you

- **The task set is small.** 24 tasks can only confirm large, consistent changes. At least six tasks must change, all in the same direction, before the sign test can fall below 0.05. "Not proven" often means "not enough tasks", not "no effect".
- **The tasks are hand-written and deliberately hard.** They over-represent exceptions. Pass rates are not estimates of production quality.
- **Several comparisons were run.** The p-values are not corrected for that. Treat a single result near 0.05 as a reason to test again.
- **"Same" is not proof of equality.** It means no task changed in this set.
- **Pass rates across providers are descriptive.** The controlled comparisons are within a model, plus GLM 5.4 against GLM 5.3. Other cross-model differences come from separate runs.
- **Hosted models can change without notice.** The model name and date are recorded, but a provider can update what a name serves. Temperature 0 reduces variation and does not remove it.
- **Latency is indicative.** It includes starting Hermes, network time and any retry after throttling.

## About the recorded runs

- **OpenAI models were not tested.** The adapter supports them and has unit tests, but it has never been used with a working key.
- **Gemini ran through Google's Vertex AI.** Fees use the list prices on Google's AI Studio page.
- **Gemini 3.8 Flash used a higher output limit** than the other models, 8,192 tokens instead of 2,048. The [plan](cloud-plan.md) explains why.
- **Several comparisons ran at the same time on one laptop**, each on its own copy of the server. Compare times within a row, not between rows.
- **Four of the GLM recordings do not state the reasoning effort.** It was low for all of them. Later recordings store it.
- **The recordings were made while this app was still being developed.** The tasks, grading rules and Hermes version are the same in all of them.
- **The GitHub Actions workflow has never run**, because the repository has no remote. The same commands pass locally.

## What the platform does not do

- **No model-based or human grading.** Scoring supports JSON fields, exact text, and required or forbidden phrases.
- **No multi-turn conversations.** Each task is one message to a fresh agent.
- **No learned memory.** Memory is a fixed snapshot loaded before the run.
- **One tool.** Only the Hermes task list can be enabled. The agent never touches a calendar, browser, shell or email.
- **One experiment at a time**, up to 50 tasks, 5 repeats and 200 runs. Runs are sequential.
- **No automatic retry of a failed run.** Two engine errors in a row stop the experiment, and any missing pair withholds the verdict.
- **No spending cap.** Calls and output tokens per run are limited, but there is no dollar limit. Review the run count before starting.
- **Prompts are fingerprinted, not stored in full.** The trace shows the skill, memory, tools, tokens and tool calls. It stores a hash of the complete system prompt instead of its text.

## Security and privacy

- The app listens only on `127.0.0.1` and has no login. Anyone using the same computer account can read its data.
- Tasks, answers and traces are stored unencrypted in `.local/`. Exports contain them too. Use synthetic data.
- In hosted mode, prompts are sent to the selected provider. Keys are read from your git-ignored `.env`, stay in the local adapter, and are never passed to Hermes, stored with results or logged.
- The checksum on each recording detects accidental changes. It is not a signature and does not prove who created the file.

## Before a team uses it

1. Login, workspaces and access control.
2. A job queue with isolated workers, a spending cap and resumable runs.
3. More tasks sampled from real, consented traffic, plus a hidden test set.
4. Human review of disputed labels, and a judge model only after checking it against those labels.
5. Retention rules, encryption and an audit log.
6. Automatic checks that run a comparison when a model, skill or prompt changes.
