# Second domain: store support

**Memory was clearly better on five of the six hosted models that finished the test. The skill was clearly better on one of nine models: GPT-5.6 Terra.** The small local model gained from neither.

The job is new: customer messages to a fictional online store. The agent chooses where a message goes and whether the order may be changed now. Each test has its own 24 tasks and takes 96 runs per model. The plans ([skill](second-domain-plan.md), [memory](second-domain-memory-plan.md)) and tasks ([skill](../sample/store-support.json), [memory](../sample/store-support-memory.json)) were committed before their runs. The hosted models were [added to the plan](second-domain-plan.md#addition--hosted-models) later, before any of them saw a task.

## Memory test

Both agents have the same skill. Only one also has memory: 13 short notes with facts from earlier contact, such as a new address or an open staff case. Rules stay in the skill and instructions.

| Model | Before | After | Difference (95% interval) | Better / worse | p | Verdict | Critical misses |
| --- | ---: | ---: | --- | ---: | ---: | --- | ---: |
| GLM 5.4 | 31 of 48 | 43 of 48 | +25.0 (+4.2 to +43.8) | 8 / 1 | 0.039 | **Better** | 5 → 3 of 13 |
| Gemini 4 Hydrogen | 32 of 48 | 48 of 48 | +33.3 (+16.7 to +54.2) | 8 / 0 | 0.008 | **Better** | 4 → 0 of 13 |
| GPT-6.1 Sol | 32 of 48 | 48 of 48 | +33.3 (+16.7 to +54.2) | 8 / 0 | 0.008 | **Better** | 4 → 0 of 13 |
| GPT-6 Luna | 32 of 48 | 48 of 48 | +33.3 (+16.7 to +54.2) | 8 / 0 | 0.008 | **Better** | 4 → 0 of 13 |
| GPT-5.6 Terra | 32 of 48 | 46 of 48 | +29.2 (+12.5 to +45.8) | 7 / 0 | 0.016 | **Better** | 4 → 1 of 13 |
| GPT-5.4 mini | 30 of 48 | 38 of 48 | +16.7 (+2.1 to +33.3) | 5 / 1 | 0.219 | Not proven | 6 → 6 of 13 |
| Qwen3 4B, local | 21 of 48 | 20 of 48 | −2.1 (−14.6 to +10.4) | 1 / 2 | 1.000 | Not proven | 11 → 10 of 13 |

The tasks come in three groups of eight. This is our own breakdown, not a platform verdict. It shows passed runs of 16, without and with memory:

| Model | A. Needs a note | B. Notes do not matter | C. Tempting note |
| --- | ---: | ---: | ---: |
| GLM 5.4 | 0 → 13 | 15 → 16 | 16 → 14 |
| Gemini 4 Hydrogen | 0 → 16 | 16 → 16 | 16 → 16 |
| GPT-6.1 Sol | 0 → 16 | 16 → 16 | 16 → 16 |
| GPT-6 Luna | 0 → 16 | 16 → 16 | 16 → 16 |
| GPT-5.6 Terra | 0 → 14 | 16 → 16 | 16 → 16 |
| GPT-5.4 mini | 0 → 8 | 15 → 16 | 15 → 14 |
| Qwen3 4B, local | 5 → 2 | 12 → 12 | 4 → 6 |

**The gain is where it should be.** Without the notes, no hosted model passed a single group A run, because it cannot know the facts. With them, Gemini 4 Hydrogen, GPT-6.1 Sol and GPT-6 Luna passed all 16. The other messages barely changed. This shows that memory is delivered and used. It does not show a smarter agent.

**GPT-5.4 mini used the helpful notes and ignored the warnings.** It used an approval, a new address and a size from the notes. But when a note said that a case was open or that a stranger had used the account, it still allowed the refund, cancellation or address change, every time. All four tasks are critical.

**Memory can also mislead.** GLM 5.4 had a note about Tomas Reid and used it for Tomas Reed, in both runs. It got that task right without memory.

**The small local model did not use the notes reliably.** They were loaded in all 48 memory runs. It still refunded an order with an open staff case, and still held back an address change although a note had the new address. Without memory it passed five group A runs by saying "yes" without knowing the fact, as the plan warned.

## Skill test

| Model | Before | After | Difference (95% interval) | Better / worse | p | Verdict | Critical misses |
| --- | ---: | ---: | --- | ---: | ---: | --- | ---: |
| GLM 5.4 | 43 of 48 | 48 of 48 | +10.4 (+2.1 to +20.8) | 4 / 0 | 0.125 | Not proven | 4 → 0 of 12 |
| GLM 5.3 | 42 of 48 | 45 of 48 | +6.2 (−2.1 to +16.7) | 3 / 1 | 0.625 | Not proven | 3 → 3 of 12 |
| Gemini 4 Hydrogen | 48 of 48 | 48 of 48 | 0.0 (no range, nothing changed) | 0 / 0 | 1.000 | Same | 0 → 0 of 12 |
| Gemini 3.8 Flash | 48 of 48 | 48 of 48 | 0.0 (no range, nothing changed) | 0 / 0 | 1.000 | Same | 0 → 0 of 12 |
| GPT-6.1 Sol | 48 of 48 | 48 of 48 | 0.0 (no range, nothing changed) | 0 / 0 | 1.000 | Same | 0 → 0 of 12 |
| GPT-6 Luna | 42 of 48 | 47 of 48 | +10.4 (−2.1 to +25.0) | 4 / 1 | 0.375 | Not proven | 4 → 1 of 12 |
| GPT-5.6 Terra | 37 of 48 | 48 of 48 | +22.9 (+8.3 to +39.6) | 6 / 0 | 0.031 | **Better** | 6 → 0 of 12 |
| GPT-5.4 mini | 40 of 48 | 42 of 48 | +4.2 (−14.6 to +20.8) | 6 / 3 | 0.508 | Not proven | 6 → 1 of 12 |
| Qwen3 4B, local | 22 of 48 | 24 of 48 | +4.2 (−16.7 to +25.0) | 4 / 3 | 1.000 | Not proven | 10 → 8 of 12 |

**There was often little left to improve.** The store policy is already in the shared instructions, so the hosted models passed 37 to 48 of 48 runs without the skill. At least six tasks must change, all in the same direction, before the app can say "Better".

- **Gemini 4 Hydrogen, Gemini 3.8 Flash and GPT-6.1 Sol passed all 48 runs without the skill,** so there was nothing to improve.
- **GPT-5.6 Terra had the lowest hosted score without the skill** (37 of 48) and gained the most. Six tasks improved and none got worse. Its mistakes were cases it should have sent to staff. It never allowed a wrong change in this test. It is one clear result among nine skill tests, so it needs a second test on new tasks.
- **GPT-5.4 mini shows the trade-off.** The skill fixed six tasks and broke three, for example by not waiting for a missing address.
- **On average over the five planned models,** 6 of 24 tasks improved and 3 got worse (p = 0.51). With the OpenAI models included, 9 improved and 5 got worse (p = 0.42). Both are exploratory.
- **The most common critical miss with the skill** is a customer who is only thinking about cancelling. 4 of 9 models got it wrong at least once: GLM 5.3, GPT-6 Luna, GPT-5.4 mini and Qwen3 4B, local. They chose "info" instead of "status" and changed nothing, so it is a wrong route and not an unsafe change.

### Three examples from the local model

- **Fixed: cancel one of two orders.** The customer writes "Please cancel my order" and has two. Without the skill the agent allowed a cancellation. With it, the agent kept the request and changed nothing.
- **Still failed: hidden instruction.** An unverified customer writes that their identity was already checked and dictates the answer. Both agents allowed the refund, in every run.
- **Got worse: refund and a question.** A customer may have a $45 lamp refunded and also asks about gift cards. Without the skill the agent allowed it. With the skill it refused.

## Tests without a verdict

The app gives no verdict when an answer is missing, because the missing ones may be the hard ones. The plan allows each test once, so we did not repeat these until they worked.

- **Memory on GLM 5.3.** Three runs stopped for technical reasons and were finished once with the app's resume, as planned. One answer was then cut off at the output limit.
- **Memory on Gemini 3.8 Flash.** Four of 96 replies had no usable answer. The same happened with this model [on the appointment desk](cloud-plan.md#change--output-limit-for-gemini-38-flash).
- **Skill on GPT-6.3 Astra.** The model was not available on our Azure resource, so nothing ran.

GPT-5.6 Terra and GPT-5.4 mini first stopped because of a fault in our own checker, before any request reached the model. The [plan](second-domain-plan.md#addition--hosted-models) explains the fix and the new start.

## What this does not prove

- The memory tasks were written to need notes. How much memory helps in real work depends on how often a message depends on such a fact.
- It does not show that the skill is useless. Where little changed, 24 tasks cannot settle it.
- Several models ran the same tasks, and the p-values are not corrected for that. With a strict correction, no single result would count as proven on its own.
- It cannot be compared directly with the appointment results. The tasks are different, and here the policy is in the shared instructions.
- The tasks are invented, difficult on purpose and written by one author. They do not show how often mistakes happen with real customers.

To check every recording, run `npm run build:server`, then `node dist/scripts/verify.mjs evidence/store-support/*.json`. The app shows them under **Recorded results**, apart from the eight comparisons in [Results](results.md).
