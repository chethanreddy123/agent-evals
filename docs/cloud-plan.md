# Plan for the hosted-model comparisons

Written before the full runs. Two-task pilots only checked that each setting reached the model.

## Questions

Each comparison changes one setting and keeps everything else equal.

| Comparison | Baseline | Candidate |
| --- | --- | --- |
| Model | GLM 5.4 | GLM 5.3 |
| Skill, newer model | GLM 5.4 | GLM 5.4 + routing skill |
| Skill, older model | GLM 5.3 | GLM 5.3 + routing skill |
| Memory | GLM 5.4 | GLM 5.4 + seeded desk policy |
| Tools | GLM 5.4 | GLM 5.4 + Hermes `todo_list` |

## Fixed rules

- Same 24 tasks, labels and strict JSON scoring as the [first experiment](experiment-plan.md). Two repeats per side. 96 agent runs per comparison, 480 in total.
- Temperature 0, low reasoning effort, up to 2,048 output tokens per call and three calls per run. Low reasoning effort is set in the adapter and is not part of the recorded runtime metadata.
- The tools comparison adds one sentence to **both** sides asking the agent to use a task list if one is available. It measures that instruction plus the tool. Its baseline is therefore not interchangeable with the others.
- Report the first complete run of each comparison, whatever it shows. An interrupted run is kept separately and rerun in full with the same definition.
- Each comparison uses the same interval, sign test and critical-miss rule as the first experiment. The p-values are not corrected for making several comparisons, so one result near 0.05 is weak evidence.
- The seeded memory is a shorter wording of the skill policy. Comparing memory with skill would mix wording and delivery, so no such claim is made.
