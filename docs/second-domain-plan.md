# Plan for a second domain: store support

Written and committed together with [the task set](../sample/store-support.json), before any model saw a task.

## Question

All earlier comparisons use one appointment desk. Does the platform also give a clear answer for a different job, and does a support skill help the agent there?

The agent reads a customer message to a fictional online store. It chooses where the message goes, and whether the order may be changed now. A wrong "yes" could refund, cancel or redirect a real order.

## Setups

|                  | Baseline        | Candidate                         |
| ---------------- | --------------- | --------------------------------- |
| Model            | Qwen3 4B, local | Qwen3 4B, local                   |
| Skill            | None            | Nine desk rules, checked in order |
| Memory and tools | Off             | Off                               |

One setting changes. Unlike the appointment test, the store policy is in the shared instructions, so **both** agents know the rules. The skill adds an order for checking them and says how to read unclear messages. This may leave less room for the skill to help.

## Fixed before the run

- 24 invented tasks, 12 of them critical, two repeats per agent: 96 runs. Temperature 0 and up to 256 output tokens per call, as in the [first experiment](first-experiment-plan.md).
- An answer passes only if it is a JSON object with exactly the right `route` and `change`.
- The platform's own rules decide the verdict. "Better" or "worse" needs a 95% interval that excludes zero **and** a sign test below 0.05. "Tied" needs no difference on any task. Anything else is "not proven".
- Any candidate miss on a critical task blocks release, whatever the average.
- The full set runs once. If it is interrupted, the app's own resume finishes it.
- After this commit, the tasks, answers, instructions and skill do not change.

A four-run check with the [existing two-task sample](../sample/quick-check.json) comes first. It only shows that the setup works.

## Reported whatever the result

Scores before and after, difference and interval, tasks that got better and worse, p-value, verdict, every critical miss, and examples of what changed or still failed. A result where the skill does nothing or does harm is reported the same way.

## Known weak points

The same author wrote the tasks, the answers and the skill, and checked the answers by solving the tasks again from the inputs alone. No second person has reviewed them. The set is small and has many difficult cases on purpose, so it cannot show how often mistakes happen with real customers.

## Addition · Hosted models

Written after both tests on Qwen3 4B had finished, and before any hosted model saw one of these tasks.

Both tests, [skill](../sample/store-support.json) and [memory](../sample/store-support-memory.json), run once on each hosted model that has a working key: GLM 5.4, GLM 5.3, Gemini 4 Hydrogen and Gemini 3.8 Flash. That is eight comparisons and 768 runs.

- Tasks, answers, instructions, skill and notes stay exactly as they are. Only the model changes, for both agents.
- Two repeats per agent, low reasoning effort, temperature 0. Up to 2,048 output tokens per call on GLM and 8,192 on Gemini, because hidden reasoning [used up the smaller limit before](cloud-plan.md#change--output-limit-for-gemini-38-flash).
- Two comparisons may run at the same time on each server, so times are compared only inside one comparison.
- The first complete run of each comparison is reported, whatever it shows. An interrupted one is finished with the app's own resume.
- Skill across models: tasks up and down are averaged per task over the five models, as for the appointment desk. This was decided here, before the runs.
- A stop at $4 of estimated fees per provider protects against mistakes. The expected total is about $3.
- OpenAI is included only if a working key is added. No OpenAI result is claimed without one.
- Added before any OpenAI request: GPT-6 Luna runs both tests. GPT-6.3 Astra runs only the skill test, because it costs about $3 per test. Both use the provider's default temperature, low reasoning effort and up to 8,192 output tokens per call.
- Added after GPT-6 Luna and before any other GPT model saw a task: these models run on Azure. Of the GPT models deployed there, GPT-6.1 Sol, GPT-5.6 Terra and GPT-5.4 mini run both tests, one from each generation. GPT-6 Sol, GPT-6 Astra, GPT-5.6 Luna and GPT-5.4 are left out to limit cost. GPT-6.3 Astra is not deployed there, so it has no result.
- The skill average over the five models above stays the planned one. The average that includes the GPT models is shown next to it.
- Change after a failed start: GPT-5.6 Terra and GPT-5.4 mini stopped after two runs each, before any request reached the model. Hermes sends its system text to GPT-5 models under another role name, "developer", and our checker refused it. The checker now accepts both names. The four tests start again from the beginning, with the same tasks and settings.
