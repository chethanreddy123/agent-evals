# Running it for a team

The app has no login of its own. It sits behind the sign-in proxy your company already uses, and refuses to start on a network without one.

## Choose the storage

|                                     | SQLite, the default                                   | Postgres                                        |
| ----------------------------------- | ----------------------------------------------------- | ----------------------------------------------- |
| Turn it on                          | Nothing to do                                         | Set `DATABASE_URL`                              |
| Servers                             | One. A lock stops a second from opening the same data | Several can share one database                  |
| Waiting experiments after a restart | Stopped. Each needs **Resume**                        | Still in line. The next free server starts them |
| Backup                              | `npm run backup`                                      | `pg_dump`                                       |

Results do not move from one to the other. A new database starts with the recorded evidence only.

## Deploy one server with SQLite

```sh
docker build -t agent-evals .
docker run -d --name evals -p 127.0.0.1:4321:4321 -v evals-data:/data --env-file evals.env agent-evals
```

## Deploy with Postgres

[compose.yaml](../compose.yaml) starts the app and a database. Add `POSTGRES_PASSWORD` to `evals.env`, made with `openssl rand -hex 32`, then:

```sh
docker compose --env-file evals.env up -d --build
```

To add a server, start another app container with the same settings and the same `DATABASE_URL`, and let the proxy send requests to any of them. Give every server the same models, prices and limits. An experiment that waited and is then picked up under other model settings is stopped, not run.

The image and the compose file were not built on the author's computer, which has no Docker. The app itself was tested there on Postgres 14 with two servers. The GitHub workflow is set up to run the same tests on 14 and 17.

## Settings

`evals.env` holds the settings. Keep it out of Git, and keep the secrets in your secret manager.

| Setting                                                  | Example                                    | Use                                                                                                                                                              |
| -------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EVAL_PUBLIC_URL`                                        | `https://evals.example.com`                | The address people open. Must be HTTPS                                                                                                                           |
| `EVAL_PROXY_SECRET`                                      | `openssl rand -hex 32`                     | Proves a request came through the proxy                                                                                                                          |
| `ZHIPU_AI_API_KEY`, `GEMINI_API_KEY` or `OPENAI_API_KEY` |                                            | At least one, to run new experiments. Without a key the app shows recorded results                                                                               |
| `AZURE_OPENAI_ENDPOINT` and `AZURE_OPENAI_KEY`           | `https://your-resource.openai.azure.com`   | Runs the OpenAI models on Azure instead. Name the deployments like the models                                                                                    |
| `EVAL_BUDGET_USD`                                        | `5`                                        | Most one experiment may spend on model fees. `0` turns the limit off                                                                                             |
| `EVAL_DAILY_BUDGET_USD`                                  | `25`                                       | Most all experiments together may spend per day, from 00:00 UTC, on every server. $25 when the app is shared or uses Postgres, off on a laptop. `0` turns it off |
| `DATABASE_URL`                                           | `postgres://user:password@host:5432/evals` | Uses Postgres. Never logged or shown. Percent-encode special characters in the password                                                                          |
| `EVAL_WORKERS`                                           | `1`                                        | Experiments one server runs at once, 1 to 8. Runs inside one experiment never overlap                                                                            |
| `EVAL_BIND`                                              | `0.0.0.0`                                  | Set by the container. Refused unless the first two settings exist                                                                                                |
| `EVAL_LOG`                                               | `off`                                      | Turns off the activity log                                                                                                                                       |

More workers finish sooner, but experiments then compete for the processor and the provider's rate limit. Their times are less exact. The two agents in one experiment still take turns.

## The sign-in proxy

Any proxy that signs people in works. It must do three things on **every** request:

1. Refuse people who are not signed in.
2. Send `X-Evals-Proxy-Secret` with the secret.
3. **Overwrite** `X-Forwarded-Email` with the signed-in person. Never pass on a value the browser sent.

```nginx
location / {
  auth_request /oauth2/auth;
  auth_request_set $email $upstream_http_x_auth_request_email;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Email $email;
  proxy_set_header X-Evals-Proxy-Secret "the secret";
  proxy_pass http://127.0.0.1:4321;
}
```

Everyone who can sign in can see and start every experiment. There are no roles yet.

## Watch it

- `GET /api/health` returns 200 while the server and database work, and 503 while it shuts down or the database is away. It needs no secret and shows no experiment data. On Postgres, `waiting` counts the whole queue and `running` is this server only.
- Logs are one JSON object per line: who started, resumed or cancelled an experiment, each run's outcome, time and fee, and why an experiment stopped. They never contain prompts, answers, keys or the database address. `database_error` gives only the error code.

## Stops, crashes and limits

| What happened                      | What the app does                                                                                  | What you do                                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Someone starts a second experiment | It waits in line, up to ten for all servers together                                               | Nothing                                                                                           |
| The server restarts or crashes     | Keeps every graded answer. Never continues a stopped experiment by itself, because runs cost money | Open the experiment and choose **Resume**                                                         |
| One of several servers disappears  | Another marks its experiment as interrupted after 30 seconds, and takes the waiting ones           | Choose **Resume**                                                                                 |
| Postgres is away for a moment      | Keeps the answer and tries again for up to 30 seconds. After that the server stops the experiment  | Nothing, or **Resume**                                                                            |
| A run fails twice in a row         | Stops the experiment                                                                               | Fix the cause, then **Resume**                                                                    |
| The spending limit is near         | Stops before the next run                                                                          | Raise `EVAL_BUDGET_USD` and restart, then **Resume**                                              |
| The daily limit is near            | Stops before the next run, and refuses new experiments with a message                              | Wait for 00:00 UTC, or raise `EVAL_DAILY_BUDGET_USD` on every server and restart, then **Resume** |
| An agent gives no usable answer    | Records it, withholds the verdict and does not offer Resume                                        | Edit a copy. Repeating it until it works would hide how the agent behaved                         |

Resume runs only what is missing. It is refused if the model or settings changed, since half an experiment on other settings is not a fair test.

## Stop a bad release automatically

Run this where the app runs, for example with `docker exec`:

```sh
npm run gate -- change.json          # run a definition, then decide
npm run gate -- --id <experiment>    # decide on a finished experiment
```

| Exit code | Meaning                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------ |
| 0         | Clear. Every run finished, critical tasks exist and none was missed, and no more tasks got worse than better |
| 1         | Hold. The output says why                                                                                    |
| 2         | No answer. The experiment did not finish, or the app could not be reached                                    |

A rescored copy never clears a release, and neither does a new agent that needed more repeats after errors than the old one.

Add `--require-better` to also hold a change that is not proven better.

## Back up and restore

**Postgres.** Use `pg_dump` from the same version as the server or newer. It is safe while experiments run.

```sh
docker compose --env-file evals.env exec -T db pg_dump -U evals -d evals -Fc > monday.dump
docker compose --env-file evals.env exec -T db pg_restore -U evals -d evals --clean --if-exists < monday.dump
```

Stop every app server before a restore. An experiment that was running when the copy was made is marked as interrupted when the app starts again. One that was waiting starts by itself.

**SQLite.**

```sh
npm run backup -- /data/backups/monday.sqlite
```

This is safe while experiments run, and checks the copy. Move the file to another machine. To restore, stop the server, put the copy in the data folder as `runs.sqlite`, delete `runs.sqlite-wal` and `runs.sqlite-shm` if they exist, and start it again.

## Publish results only

```sh
npm run site
```

This writes one read-only page to `dist/site`, with no server and no keys. Any static host can serve it. It contains every recorded prompt and answer, so publish only what may be public.
