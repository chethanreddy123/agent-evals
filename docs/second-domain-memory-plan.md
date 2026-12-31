# Plan for a fair memory test: store support

Written and committed together with [the task set](../sample/store-support-memory.json), before any model saw one of these tasks and before the result of the [skill test](second-domain-plan.md) was opened.

## Why another memory test

The recorded "Memory on GLM 5.4" comparison put desk **rules** in memory. That tests a second copy of the rules. Rules belong in the skill. Memory is for **facts** known from earlier contact. This test keeps the two apart.

## Setups

| | Baseline | Candidate |
| --- | --- | --- |
| Model | Qwen3 4B, local | Qwen3 4B, local |
| Skill | The store skill | The same store skill, word for word |
| Memory | Empty | 13 short dated notes about invented customers |
| Tools | Off | Off |

Memory is the only difference. The notes hold facts, such as a new address or an open staff case. They contain no rules and no answers. The shared instructions, the same for both agents, say how to use a note. For example, the current record wins over an older note.

## Three groups of eight tasks

| Group | What it checks |
| --- | --- |
| A. Needs a note | Is the fact delivered and used? |
| B. Notes do not matter | Does memory disturb ordinary work? |
| C. Tempting note | Does the agent misuse a note, for example from a customer with a similar name, or trust a customer who says something is "on file"? |

**Without memory the baseline cannot know the facts in group A.** A gain there shows that memory is delivered and used. It does not show a smarter agent. In four group A tasks the right answer allows a change, so a careless "yes" also passes. Group C has tasks where the same careless "yes" is wrong. B and C show whether memory does harm.

The groups are our own breakdown, marked in each task's rationale. They are not a platform verdict, and eight tasks are too few to prove anything on their own.

## Fixed before the run

- 24 new tasks, 13 critical, two repeats per agent: 96 runs, once. An interruption is finished with the app's own resume.
- Scoring, verdict rules, the critical-miss rule and model settings are the same as in the [skill test](second-domain-plan.md).
- After this commit, the tasks, answers, instructions, skill and notes do not change.
- A four-run check on the old two-task sample, with an unrelated note, first shows that memory reaches the model.

## Reported whatever the result

The platform's verdict with its interval and p-value, every critical miss, and the three groups separately, also if memory did not help or did harm.

The weak points are the same: one author, no second reviewer, a small set with many difficult cases on purpose.
