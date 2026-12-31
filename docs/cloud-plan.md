# Plan for the hosted-model comparisons

Written before the full runs. Two-task pilots only checked that each setting reached the model.

## Questions

Each comparison changes one setting and keeps everything else equal.

| Comparison         | Baseline | Candidate                    |
| ------------------ | -------- | ---------------------------- |
| Model              | GLM 5.4  | GLM 5.3                      |
| Skill, newer model | GLM 5.4  | GLM 5.4 + routing skill      |
| Skill, older model | GLM 5.3  | GLM 5.3 + routing skill      |
| Memory             | GLM 5.4  | GLM 5.4 + seeded desk policy |
| Tools              | GLM 5.4  | GLM 5.4 + Hermes `todo_list` |

## Fixed rules

- Same 24 tasks, labels and strict JSON scoring as the [first experiment](first-experiment-plan.md). Two repeats per side. 96 agent runs per comparison, 480 in total.
- Temperature 0, low reasoning effort, up to 2,048 output tokens per call and three calls per run. Low reasoning effort is set in the adapter and is not part of the recorded runtime metadata.
- The tools comparison adds one sentence to **both** sides asking the agent to use a task list if one is available. It measures that instruction plus the tool. Its baseline is therefore not interchangeable with the others.
- Report the first complete run of each comparison, whatever it shows. An interrupted run is kept separately and rerun in full with the same definition.
- Each comparison uses the same interval, sign test and critical-miss rule as the first experiment. The p-values are not corrected for making several comparisons, so one result near 0.05 is weak evidence.
- The seeded memory is a shorter wording of the skill policy. Comparing memory with skill would mix wording and delivery, so no such claim is made.

## Addition · OpenAI and Gemini

Added after the GLM runs had started and before any OpenAI or Gemini request. It does not change the GLM plan.

| Comparison             | Baseline          | Candidate                         |
| ---------------------- | ----------------- | --------------------------------- |
| Skill, OpenAI flagship | GPT-6.3 Astra     | GPT-6.3 Astra + routing skill     |
| Skill, OpenAI small    | GPT-6 Luna        | GPT-6 Luna + routing skill        |
| Skill, Google newer    | Gemini 4 Hydrogen | Gemini 4 Hydrogen + routing skill |
| Skill, Google older    | Gemini 3.8 Flash  | Gemini 3.8 Flash + routing skill  |

- Changed before any Gemini comparison ran: this plan first named Gemini 4 Carbon and Gemini Helium. The available Google Cloud project does not have access to them, so the two newest models it can use replaced them.
- Same tasks, scoring, repeats and rules. 96 agent runs per comparison, 384 in total.
- Low reasoning effort. OpenAI's documentation says some reasoning models require the default temperature, so the adapter leaves it unset for both OpenAI models. Each recorded model revision states which was used.
- Skill results are comparisons within one model. Pass rates across providers come from different runs, so ranking models from them is descriptive only.
- A throttled request (HTTP 429 or 503) is retried up to three times. No answer existed yet, so a retry cannot select a better one. It does add latency.

## Change · Output limit for Gemini 3.8 Flash

The first full run of this comparison ended with 94 of 96 runs scored. Twice, on the baseline, Gemini returned no message. The adapter did not record the reason. The likely cause is hidden reasoning reaching the 2,048-token output limit: another run in the same comparison used 1,979 tokens. The app withheld the verdict, as designed.

The whole comparison is rerun once with a limit of 8,192 tokens for both sides. Tasks, settings and scoring are unchanged. This departs from the rule above, because the output limit changed. It was written before the rerun started. The first attempt is reported in the results.

## Not run · OpenAI

No working OpenAI key was available, so neither OpenAI comparison was run. No OpenAI result is claimed for these tasks. OpenAI models were tested later, on the [online store](second-domain.md).
