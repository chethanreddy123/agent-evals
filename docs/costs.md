# LLM and cloud costs

**One full test costs about $0.37 in LLM fees on GLM 5.4. A small deployment for one team would cost about $36 a month, plus LLM fees.** The LLM fees are measured. The cloud figures are rough estimates from AWS list prices, and nothing runs on AWS today.

A full test is 24 tasks × 2 agents × 2 repeats = 96 agent runs, and took 4 to 10 minutes in our recordings.

## At a glance

| Setup | Cloud per month | LLM per month, on GLM 5.4 | Together |
| --- | ---: | ---: | ---: |
| Today: results online, new tests on a laptop | $0 | $0 on the local model | **$0** |
| One team, 50 full tests a month | about $36 | about $19 | **about $55** |
| Whole company, 300 full tests a month | about $208 | about $112 | **about $320** |

50 tests is one every night and 20 more. 300 tests is about ten a day.

## LLM costs

This is the average measured fee of one full skill or memory test, and what a month would cost. Appointment tests are a little cheaper than online store tests, because their instructions are shorter: about $0.33 against $0.41 on GLM 5.4.

| Model | One full test | 50 a month | 300 a month | 1,000 a month |
| --- | ---: | ---: | ---: | ---: |
| GPT-6 Luna | $0.03 | $1.50 | $9.02 | $30 |
| GPT-5.4 mini | $0.24 | $12 | $72 | $240 |
| GLM 5.3 | $0.36 | $18 | $107 | $358 |
| GLM 5.4 | $0.37 | $19 | $112 | $374 |
| Gemini 4 Hydrogen | $0.50 | $25 | $149 | $495 |
| Gemini 3.8 Flash * | $0.52 | $26 | $156 | $518 |
| GPT-6.1 Sol | $0.58 | $29 | $175 | $583 |
| GPT-5.6 Terra | $0.60 | $30 | $179 | $596 |
| Qwen3 4B, on a laptop | $0 | $0 | $0 | $0 |

\* At the price from 1 January 2027, which is double the introductory price we paid.

- **A quick test** with 2 tasks and 4 runs costs a cent or two on GLM 5.4 or Gemini 4 Hydrogen, and less on GPT-6 Luna.
- **Tools cost more.** The to-do list test used $0.58 on GLM 5.4, because every use adds a model call.
- **The app keeps costs in check.** It shows an estimate before you start. `EVAL_BUDGET_USD` caps one test and `EVAL_DAILY_BUDGET_USD` caps a day. See the [operating guide](operations.md).

## Cloud costs

AWS, US East, on-demand, 730 hours a month. Models are called through their providers, so the server needs no GPU. One Hermes run needed about 160 MB of memory at its peak, measured on a Mac.

### One team

One server with SQLite, behind the sign-in proxy your company already has.

| Part | Price | Per month |
| --- | --- | ---: |
| Server, 2 vCPU and 4 GB (EC2 t3.medium) | $0.0416 an hour | $30.37 |
| Disk, 30 GB (EBS gp3) | $0.08 per GB | $2.40 |
| Public IP address | $0.005 an hour | $3.65 |
| **Total** | | **$36** |

### Whole company

Two servers share one Postgres queue. If one server stops, the other finishes its work.

| Part | Price | Per month |
| --- | --- | ---: |
| Two servers, 2 vCPU and 4 GB each (EC2 t3.medium) | $0.0416 an hour each | $60.74 |
| Two disks, 30 GB each (EBS gp3) | $0.08 per GB | $4.80 |
| Postgres with a standby copy (RDS db.t4g.medium, Multi-AZ) | $0.129 an hour | $94.17 |
| Database storage, 50 GB (gp3, Multi-AZ) | $0.23 per GB | $11.50 |
| Load balancer | $0.0225 an hour | $16.43 |
| Load balancer traffic, about 1 unit | $0.008 an hour | $5.84 |
| Four public IP addresses | $0.005 an hour each | $14.60 |
| **Total** | | **$208** |

- **Cheaper start:** a smaller database (db.t4g.small, Multi-AZ) saves about $47 a month.
- **Storage is small.** One full test takes about 0.2 MB, so 1,000 tests take about 200 MB.
- **Your own GPU rarely pays off here.** One GPU server (EC2 g5.xlarge) costs about $734 a month before any run. That pays for about 2,000 full tests on GLM 5.4.
- **The public results page** is a static file on Vercel's free plan, which is only for personal, non-commercial use. A company would need the Pro plan, from $20 a month.

### Not included

Tax, support plans, log storage, data transfer, a NAT gateway, and any discount for a longer commitment. Add 20 to 30% to be safe. The largest cost is people: writing good tasks and checking failures takes far more time than the runs.

## What was measured

Token counts come from each provider's response and are stored with every run. Fees are those tokens multiplied by the list price. Run `npm run evidence` to recalculate them. The app shows the same numbers under **Telemetry**, and each run's fee is in the [activity log](operations.md#watch-it).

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

On the laptop, the local model needs a 2.3 GB download and 5 to 10 minutes per test. At an assumed 40 W and $0.25 per kWh, that is about $0.001 of electricity.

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

## Sources

Cloud prices were read on 31 December 2026 from AWS's published price lists: [EC2](https://aws.amazon.com/ec2/pricing/on-demand/), [EBS](https://aws.amazon.com/ebs/pricing/), [RDS for PostgreSQL](https://aws.amazon.com/rds/postgresql/pricing/), [load balancers](https://aws.amazon.com/elasticloadbalancing/pricing/) and [IP addresses](https://aws.amazon.com/vpc/pricing/). Vercel: [pricing](https://vercel.com/pricing). Model prices are in [one table](../scripts/cloud-models.mts).
