# Operating the workbench

## Review on any supported Node host

Use Node 22.18 or newer with npm. Run `npm start` from the repository root. The launcher installs from the lockfile on the first start, compiles both halves of the app and listens at [127.0.0.1:4321](http://127.0.0.1:4321). A clean install needs access to the npm registry. This process serves the UI and API together.

The supplied recordings are loaded on first use, checked on each startup and clearly labeled. The app opens on your own experiments, and **Recorded results** in the menu lists the supplied ones. Without a connected model, the top bar says **No model**. You can still inspect every saved run, export the evidence, change checks, rescore or save a new task definition. A new model run requires a live runtime. No background inference begins when you open the app.

- To compare an existing workflow, choose **New experiment → Use this experiment**. Change one agent setting, review the number of calls and start the run.
- To change scoring alone, choose **Rescore**. Try the rule on a pasted response first. The new result points back to its source. Export the changed definition and review it separately from the original experiment.
- To author your own suite, choose **New experiment → Start blank**. Add tasks or import a file shaped like [the supplied JSON](../sample/appointments.json). **Save JSON** exports the definition. **Export** from a result includes the traces and answers as well.
- For a short live run, choose **New experiment**, then **Quick test**. It loads [quick-check.json](../sample/quick-check.json), which contains two cases selected after the study. Its four attempts are separate from the recorded comparison.
- **Diagnostics** counts distinct cases. A repeated miss counts once. Open a count to see the filtered cases and the first failing repeat. A false approval uses only cases where the expected Boolean was false. Invalid JSON appears separately.
- Review **Configurations** for the changed factors. **Execution** shows latency, token totals, prices and individual attempts. A click on the task name opens a side-by-side inspection.

### Share a result

Choose **Export → Interactive report** on a completed experiment. Open the saved HTML file in a modern browser with JavaScript enabled. Results, diagnostics and per-run traces work with the network disconnected. **Evidence JSON** exports the snapshot for inspection. Check the prompts, policy, memory, answers and traces for private information before sharing either format.

Use `npm run report` to build every recorded comparison into one file, `dist/review.html`. `npm run evidence` rechecks all recordings. Add a path to check just one, for example `npm run evidence -- /path/to/experiment.json`. The verifier checks the original run protocol. A rescored copy has separate provenance and is not a fresh recording.

## Live on Apple silicon

Stop the review server with Ctrl+C. Install [Git](https://git-scm.com/), [uv](https://docs.astral.sh/uv/getting-started/installation/) and Node as above. Then run one command.

```sh
npm run live
```

The first launch fetches a pinned [Hermes Agent checkout](https://github.com/NousResearch/hermes-agent/tree/6e07eb48387044dbcaf12490931c2b8ca7ec8653), creates isolated Python environments, installs [MLX LM](https://github.com/ml-explore/mlx-lm) 0.32.2 with MLX 0.33.0 and downloads [Qwen3-4B-Instruct-2507 at 4 bits](https://huggingface.co/mlx-community/Qwen3-4B-Instruct-2507-4bit/tree/50d427756c6b1b2fe0c0a10f67fbda1fc8e82c1b). Allow time for the 2.3 GB model, dependencies and the initial load. The runner verifies the model files against the manifest in [live.mts](../scripts/live.mts). It binds MLX to loopback, keeps the model server offline after provisioning and stops it when the launcher exits normally.

The app and its tests are TypeScript. Python is the runtime of the external Hermes CLI and MLX server. Neither a hosted model subscription nor an API key is required. If your machine already has these exact files, point `EVAL_MODEL_DIR` at the snapshot folder. A different quantization requires a separate backend configuration.

## Hosted models

Use this to compare GLM, OpenAI or Gemini models on any macOS or Linux machine with Git and uv. It needs at least one provider key, and the provider charges you for the calls.

1. Copy `.env.example` to `.env` and fill in the keys you have. Git ignores `.env`.
2. Stop the review server, then run:

```sh
npm run cloud
```

The model menus list only providers that have a key. Gemini accepts either an API key or a Vertex AI service account file with its project. The OpenAI models can run on Azure instead: set `AZURE_OPENAI_ENDPOINT` and `AZURE_OPENAI_KEY`, and name each deployment like its model, such as `gpt-6-luna`. The app then offers only the models that are deployed there.

On Apple silicon, `npm run all` starts the hosted models and the free local model in one app. To rerun the recorded comparisons, use a second terminal. Give the results a new folder, because a finished recording is never overwritten.

```sh
npm run study -- --pilot --all
STUDY_DIR=.local/rerun npm run study -- skill-on-glm-5.4
npm run study
```

The first line is a small check with 2 tasks per comparison. The second runs one full comparison of 96 agent runs. The last prints every available name. Start the server with `EVAL_MAX_TOKENS=8192 npm run cloud` to repeat Gemini 3.8 Flash exactly as recorded. Prices and model settings live in [one table](../scripts/cloud-models.mts). Check them against the provider before a large run.

## Bring an existing model server

On Linux or another supported POSIX system, use a local OpenAI-compatible endpoint that reports its models at `/v1/models` and accepts non-streaming `/v1/chat/completions`. Provide at least 64k configured context per model. The sample sends short prompts. The context requirement is for the Hermes adapter. The server must echo the exact served identifier and support chat roles. If using the optional task list, it must support function calls as well.

For example, if your server advertises the name `local-instruct`, configure it as follows. Supply the correct ID, context and revision for your deployment.

```sh
export EVAL_BACKEND='{
  "name":"Local inference",
  "url":"http://127.0.0.1:8080/v1",
  "models":[{
    "id":"local-instruct",
    "servedId":"local-instruct",
    "revision":"local-build",
    "context":131072,
    "inputPerMillion":null,
    "outputPerMillion":null
  }]
}'
npm run live
```

The setup command installs the pinned Hermes version with Git and uv, unless `HERMES_BIN` names an existing compatible CLI. When using your own endpoint, edit a copy of the example and select the correct model in **both** arms. To test a model change, list two models in the same operator-controlled array. Use distinct identifiers and keep every other setting constant. A different model produces a new experiment.

Use `npm start` with `EVAL_BACKEND` and an existing Hermes executable on PATH to skip all runtime installation. Unset `EVAL_BACKEND` to return to review mode or the built-in Apple setup. Do not set an Internet endpoint or put credentials into the configuration.

## Repeatable command-line runs

With a live server running in another terminal, the following uses the same local API as the UI. The second pathname is a new file. Choose a different path on subsequent runs.

```sh
npm run experiment -- sample/appointments.json .local/reproduction.json
npm run evidence -- .local/reproduction.json
```

The client prints the request key and experiment ID before polling. If the client disconnects, check **Experiments**. Use the same definition and `REQUEST_KEY` to recover a launch without starting a second job. The server rejects a reused key with a different definition. A fresh key intentionally starts another run. The CLI refuses to overwrite an existing evidence file.

| Setting | Default | Use |
| --- | --- | --- |
| `EVAL_PORT` | 4321 | Workbench and experiment client |
| `MLX_PORT` | 8347 | Managed MLX listener |
| `EVAL_DATA` | `.local/data` | SQLite data and single-process lock. Not used when `DATABASE_URL` selects [Postgres](operations.md) |
| `EVAL_MAX_TOKENS` | 256 local, 2048 hosted | Output limit per model call, from 256 to 8192 |
| `EVAL_BUDGET_USD` | 5 | Most one experiment may spend on model fees. `0` turns the limit off |
| `EVAL_TIMEOUT_MS` | 120000 | Per-answer deadline from 1 second to 10 minutes |
| `HERMES_BIN` | Managed CLI in live setup | Optional executable override |
| `EVAL_ENGINE` | Set by managed installation | Provenance label if providing a CLI yourself |
| `EVAL_MODEL_DIR` | `.local/runtime/qwen-…` | Verified MLX model snapshot |
| `MLX_BIN` | Managed MLX CLI | Override for the same MLX server version |

## When something fails

- **No model instead of live**. Click **No model** in the top bar. Check the model IDs and that the server responds on its local port. Port conflicts can be resolved by overriding the relevant port.
- **A model times out**. Look at the run log. The server keeps completed work and withholds the decision. If the model is slow on your machine, increase the timeout before starting a new experiment. Keep both attempts when reporting results.
- **Cannot start a second process**. Only one process may own a data directory. Stop that process first or choose a new `EVAL_DATA` directory. Never remove a live lock.
- **A hosted model returns an error**. The terminal shows the provider's status and error code, never its full message. 401 means a bad key, 404 a model your account cannot use, and 429 a rate or spending limit.
- **An experiment stopped early**. The page says why. Fix the cause and choose **Resume**. Graded answers are kept.
- **Storage**. `npm run backup` copies the database safely while the server runs. The model cache is separate. Raw inputs and responses stay in SQLite and in exported JSON. The supplied recording is read-only. Keep the server on a trusted device.

## Local API

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/api/workspace` | Runtime availability, sample definition, saved experiments |
| POST | `/api/experiments` | JSON with `mode`, `spec` and a UUID `Idempotency-Key` header. Rescoring also requires `sourceId`. |
| GET | `/api/experiments/:id` | Current status and all planned attempts |
| POST | `/api/experiments/:id/cancel` | Cancel unfinished work. Use an empty JSON object. |
| POST | `/api/experiments/:id/resume` | Run only what is missing in a stopped experiment. Use an empty JSON object. |
| POST | `/api/models/check` | Send one short message to a connected model. JSON with `model`. Refused while an experiment runs. |
| GET | `/api/health` | 200 while the server and database work |
| GET | `/api/experiments/:id/export` | Download the snapshot and its digest |
| GET | `/api/experiments/:id/report` | Download a self-contained HTML report. Unfinished experiments return 409. |

The API accepts at most 512 KiB of JSON per request. Each experiment has 1–50 distinct inputs, two configurations, 1–5 repeats and at most 200 runs. A run can make up to three model calls, each with the configured output limit. The app has no login of its own. To share it, follow [Running it for a team](operations.md).
