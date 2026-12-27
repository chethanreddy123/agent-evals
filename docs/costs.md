# Approximate costs

**One full comparison costs about $0.34 on GLM 5.4, and nothing in API fees on the local model.** A full comparison is 24 tasks × 2 configurations × 2 repeats = 96 agent runs, and takes 5 to 9 minutes.

## What was measured

Token counts come from each provider's response and are stored with every run. Fees are those tokens multiplied by the list price. Run `npm run evidence` to recalculate them.

@@COSTS@@

List prices were checked on 27 December 2026. Gemini 3.8 Flash is at an introductory price until 31 December 2026 and doubles on 1 January 2027. These figures charge cached input at the full price, so they are slightly high. They are estimates, not invoices. Setup checks and one unfinished comparison are not in the table. The unfinished one used about $0.23.

## Estimate your own

```
cost = runs × (input tokens × input price + output tokens × output price) ÷ 1,000,000
```

On GLM, a run uses about 2,200 input tokens without the skill and 2,500 with it, plus 40 to 60 output tokens at low reasoning effort. Gemini counts words differently and reasons more, so it used about 1,700 to 2,000 input and 170 to 220 output tokens. Most of the input is Hermes's own system prompt, so a short task is not much cheaper. Allowing tools adds a second model call. It used about 2.5 times the input and took twice as long.

| Size | Agent runs | GLM 5.4 | A flagship model at $8 in / $40 out per million |
| --- | ---: | ---: | ---: |
| Quick check, 2 tasks × 1 repeat | 4 | $0.01 | $0.08 |
| Recorded size, 24 tasks × 2 repeats | 96 | $0.34 | $2.00 |
| Largest allowed | 200 | $0.71 | $4.20 |
| Nightly recorded size for a month | 2,880 | $10 | $60 |

The flagship column assumes GLM's token counts. A model that reasons more will cost more.

## Costs outside model fees

- **Hosting:** none. The app, database and Hermes run on your computer.
- **Local model:** no fee, a 2.3 GB download, and about 5 minutes per comparison on a 16 GB M1 Pro. At an assumed 40 W and $0.25 per kWh, that is under $0.001 of electricity.
- **Storage:** about 0.2 MB per comparison.
- **People:** writing good tasks and checking failures takes far more time than the runs. This is the real cost of a trustworthy evaluation, and it is not estimated here.
