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

- **OpenAI models ran on Azure, and only on the online store.** OpenAI's own API is supported and has unit tests, but it was never used with a working key. Fees use OpenAI's list prices, and Azure may charge differently.
- **Gemini ran through Google's Vertex AI.** Fees use the list prices on Google's AI Studio page.
- **Gemini 3.8 Flash used a higher output limit** than the other models, 8,192 tokens instead of 2,048. The [plan](cloud-plan.md) explains why.
- **Several comparisons ran at the same time on one laptop**, each on its own copy of the server. Compare times within a row, not between rows.
- **Four of the GLM recordings do not state the reasoning effort.** It was low for all of them. Later recordings store it.
- **The recordings were made while this app was still being developed.** The tasks, grading rules and Hermes version are the same in all of them.

## What the platform does not do

- **No model-based or human grading.** Scoring supports JSON fields, exact text, and required or forbidden phrases.
- **No multi-turn conversations.** Each task is one message to a fresh agent.
- **No learned memory.** Memory is a fixed snapshot loaded before the run.
- **One tool.** Only the Hermes task list can be enabled. The agent never touches a calendar, browser, shell or email.
- **One experiment at a time on each server**, unless `EVAL_WORKERS` is raised. Up to 50 tasks, 5 repeats and 200 runs. Runs inside an experiment are always sequential, so more servers finish more experiments, not one experiment sooner.
- **No automatic retry of a failed run.** Two engine errors in a row stop the experiment, and any missing pair withholds the verdict. A person chooses **Resume**.
- **The container was not run on the author's computer.** The [GitHub workflow](../.github/workflows/) builds it, starts it and checks that only the sign-in proxy gets in.
- **With SQLite, the queue does not survive a restart.** Waiting experiments are kept as stopped, and each needs **Resume**. With Postgres they stay in line.
- **A crash is noticed after 30 seconds.** Until then an experiment on a lost Postgres server still shows as running.
- **Postgres was not tested in the cloud.** GitHub runs the server tests on versions 14 and 17, and two servers shared one database on one computer. It has not run against a managed service, over an encrypted connection, with a connection pooler or under heavy load. The compose file has not been started.
- **Results do not move** from SQLite to Postgres.
- **The spending limits are estimates.** They use the prices in `scripts/cloud-models.mts` and measured tokens. The first run can pass a very small limit, and a failed call that reports no tokens is charged at a high guess. The daily limit sets money aside before each run, so it can be passed only by a run that costs more than expected. Fees from before an upgrade to this version are not counted. Set a limit with your provider too.
- **Prompts are fingerprinted, not stored in full.** The trace shows the skill, memory, tools, tokens and tool calls. It stores a hash of the complete system prompt instead of its text.

## Security and privacy

- The app has no login. On a laptop it listens only on `127.0.0.1`. For a team it needs [a sign-in proxy](operations.md), and its safety depends on that proxy being set up correctly.
- Everyone who can sign in can see, start and cancel every experiment.
- Tasks, answers and traces are stored unencrypted in `.local/` or in your Postgres database. Exports contain them too. Use synthetic data.
- In hosted mode, prompts are sent to the selected provider. Keys are read from your git-ignored `.env`, stay in the local adapter, and are never passed to Hermes, stored with results or logged.
- The checksum on each recording detects accidental changes. It is not a signature and does not prove who created the file.

## Before more than one team uses it

1. Roles, workspaces and a spending limit per team. The daily limit covers everyone together.
2. Isolated workers. Today each server runs the API and Hermes on the same machine.
3. More tasks sampled from real, consented traffic, plus a hidden test set.
4. Human review of disputed labels, and a judge model only after checking it against those labels.
5. Retention rules and encryption of stored data.
6. A trigger that starts the release gate when a model, skill or prompt changes.
