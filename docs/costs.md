# Approximate costs

**One full comparison costs about $0.34 on GLM 5.4, and nothing in API fees on the local model.** A full comparison is 24 tasks × 2 configurations × 2 repeats = 96 agent runs, and takes 5 to 10 minutes.

The app shows this under **Telemetry**: measured tokens, time and fees for every experiment, what a change does to the fee per 1,000 runs, and an estimate for your next test. Each run's fee is also in the [activity log](operations.md#watch-it).

## What was measured

Token counts come from each provider's response and are stored with every run. Fees are those tokens multiplied by the list price. Run `npm run evidence` to recalculate them.

| Comparison | Input tokens | Output tokens | Time | Estimated fee |
| --- | ---: | ---: | ---: | ---: |
| Model · GLM 5.4 → GLM 5.3 | 211,448 | 4,266 | 5 min 36 s | $0.31 |
| Skill · GLM 5.4 | 227,144 | 4,777 | 5 min 27 s | $0.34 |
| Skill · GLM 5.3 | 227,144 | 4,371 | 5 min 36 s | $0.34 |
| Skill · Gemini 4 Hydrogen | 176,308 | 18,693 | 6 min 53 s | $0.40 |
| Skill · Gemini 3.8 Flash | 173,668 | 33,391 | 9 min 24 s | $0.26 |
| Skill · Qwen3 4B, local | 229,396 | 1,304 | 4 min 57 s | $0 |
| Memory · GLM 5.4 | 219,800 | 4,529 | 5 min 53 s | $0.33 |
| Tools · GLM 5.4 | 371,203 | 14,355 | 8 min 25 s | $0.58 |
| Skill · online store, GLM 5.4 | 256,652 | 3,246 | 5 min 41 s | $0.37 |
| Skill · online store, GLM 5.3 | 256,652 | 4,231 | 5 min 10 s | $0.38 |
| Skill · online store, Gemini 4 Hydrogen | 207,000 | 21,514 | 7 min 23 s | $0.47 |
| Skill · online store, Gemini 3.8 Flash | 204,312 | 29,268 | 8 min 43 s | $0.26 |
| Skill · online store, GPT-6.1 Sol | 256,272 | 1,258 | 4 min 56 s | $0.53 |
| Skill · online store, GPT-6 Luna | 256,176 | 1,932 | 4 min 42 s | $0.03 |
| Skill · online store, GPT-5.6 Terra | 256,368 | 1,747 | 4 min 34 s | $0.53 |
| Skill · online store, GPT-5.4 mini | 256,272 | 5,551 | 4 min 16 s | $0.22 |
| Skill · online store, Qwen3 4B, local | 259,492 | 1,504 | 6 min 27 s | $0 |
| Memory · online store, GLM 5.4 | 315,188 | 3,212 | 5 min 39 s | $0.46 |
| Memory · online store, Gemini 4 Hydrogen | 266,952 | 27,804 | 8 min 8 s | $0.61 |
| Memory · online store, GPT-6.1 Sol | 312,948 | 1,459 | 5 min 8 s | $0.64 |
| Memory · online store, GPT-6 Luna | 312,852 | 4,593 | 5 min 5 s | $0.03 |
| Memory · online store, GPT-5.6 Terra | 313,044 | 2,639 | 4 min 41 s | $0.66 |
| Memory · online store, GPT-5.4 mini | 312,948 | 6,415 | 4 min 21 s | $0.26 |
| Memory · online store, Qwen3 4B, local | 318,856 | 1,532 | 9 min 9 s | $0 |
| **All 24 comparisons, 2,304 runs** | | | | **$8.01** |

List prices were checked on 27 December 2026, and the OpenAI ones on 31 December 2026. Gemini 3.8 Flash is at an introductory price until 31 December 2026 and doubles on 1 January 2027. New experiments use the new price from that day. These figures charge cached input at the full price, so they are slightly high. They are estimates, not invoices. Setup checks and three unfinished comparisons are not in the table. Those three used about $0.95 together.

## Estimate your own

```
cost = runs × (input tokens × input price + output tokens × output price) ÷ 1,000,000
```

On GLM, a run uses about 2,200 input tokens without the skill and 2,500 with it, plus 40 to 60 output tokens at low reasoning effort. Gemini counts words differently and reasons more, so it used about 1,600 to 2,000 input and 170 to 400 output tokens. Most of the input is Hermes's own system prompt, so a short task is not much cheaper. Allowing tools adds a second model call. It used about 2.5 times the input and took twice as long.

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
