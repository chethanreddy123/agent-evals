# Running it for a team

One server, one data folder, one team. The app has no login of its own. It sits behind the sign-in proxy your company already uses, and refuses to start on a network without one.

## Deploy

```sh
docker build -t agent-evals .
docker run -d --name evals -p 127.0.0.1:4321:4321 -v evals-data:/data --env-file evals.env agent-evals
```

`evals.env` holds the settings. Keep it out of Git, and keep the secret in your secret manager.

| Setting | Example | Use |
| --- | --- | --- |
| `EVAL_PUBLIC_URL` | `https://evals.example.com` | The address people open. Must be HTTPS |
| `EVAL_PROXY_SECRET` | `openssl rand -hex 32` | Proves a request came through the proxy |
| `ZHIPU_AI_API_KEY`, `GEMINI_API_KEY` or `OPENAI_API_KEY` | | At least one, to run new experiments. Without a key the app shows recorded results |
| `EVAL_BUDGET_USD` | `5` | Most one experiment may spend on model fees. `0` turns the limit off |
| `EVAL_BIND` | `0.0.0.0` | Set by the container. Refused unless the first two settings exist |
| `EVAL_LOG` | `off` | Turns off the activity log |

Keep the container on one replica. A lock stops a second server from opening the same data.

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

- `GET /api/health` returns 200 while the server and database work, and 503 while it shuts down. It needs no secret and shows no experiment data.
- Logs are one JSON object per line: who started, resumed or cancelled an experiment, each run's outcome, time and fee, and why an experiment stopped. They never contain prompts, answers or keys.

## Stops, crashes and limits

| What happened | What the app does | What you do |
| --- | --- | --- |
| Someone starts a second experiment | It waits in line, up to ten | Nothing |
| The server restarts or crashes | Keeps every graded answer. Starts nothing by itself, because runs cost money | Open the experiment and choose **Resume** |
| A run fails twice in a row | Stops the experiment | Fix the cause, then **Resume** |
| The spending limit is near | Stops before the next run | Raise `EVAL_BUDGET_USD` and restart, then **Resume** |
| An agent gives no usable answer | Records it, withholds the verdict and does not offer Resume | Edit a copy. Repeating it until it works would hide how the agent behaved |

Resume runs only what is missing. It is refused if the model or settings changed, since half an experiment on other settings is not a fair test.

## Stop a bad release automatically

Run this where the app runs, for example with `docker exec`:

```sh
npm run gate -- change.json          # run a definition, then decide
npm run gate -- --id <experiment>    # decide on a finished experiment
```

| Exit code | Meaning |
| --- | --- |
| 0 | Clear. Every run finished, critical tasks exist and none was missed, and no more tasks got worse than better |
| 1 | Hold. The output says why |
| 2 | No answer. The experiment did not finish, or the app could not be reached |

A rescored copy never clears a release, and neither does a new agent that needed more repeats after errors than the old one.

Add `--require-better` to also hold a change that is not proven better.

## Back up and restore

```sh
npm run backup -- /data/backups/monday.sqlite
```

This is safe while experiments run, and checks the copy. Move the file to another machine. To restore, stop the server, put the copy in the data folder as `runs.sqlite`, delete `runs.sqlite-wal` and `runs.sqlite-shm` if they exist, and start it again.

## Publish results only

```sh
npm run site
```

This writes one read-only page to `dist/site`, with no server and no keys. Any static host can serve it. It contains every recorded prompt and answer, so publish only what may be public.
