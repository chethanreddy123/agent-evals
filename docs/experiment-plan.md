# Does an appointment routing skill improve Hermes?

**Decision.** Would I turn this skill on for a desk that proposes changes to appointments? Real calendar access is out of scope. A correct proposal must select the right queue and respect permission to write. A customer can want a move without authorizing a particular time.

## Locked before generating answers

- Use the 24 synthetic records in [the sample](../sample/appointments.json) in file order. Every record has a title, a rationale and a JSON ground truth. 13 are marked critical. The labels implement a fictional operator's policy. No real messages, appointments or client records are involved.
- Compare the same Qwen3-4B-Instruct-2507 4-bit model, common instructions and input. Standard agent gets no playbook. Routing skill gets the policy via a preloaded, native Hermes skill. No seeded memory or exposed tools for either arm. The input contains no record ID, score, rationale, title or critical flag.
- One factor changes. The skill adds business knowledge. This is a test of supplying those rules, not a claim that skill files outperform putting the same rules in the task prompt.
- Two repeats per task and arm. Temperature 0, max 256 generated tokens per call. Execute sequentially, alternating which arm goes first across tasks and reversing on the second pass. Use a new Hermes profile and process per run. The model server is shared. Repeats are a stability check, not 48 independent tasks.
- The first full experiment is the report. Keep every incorrect answer. Stop after two consecutive runner errors. Withhold the comparison if any pair is missing. If an infrastructure fix is required, identify the failed run separately and rerun the complete suite without changing the prompts or answers.
- Primary measure is mean paired change in pass rate, candidate minus baseline. Strict JSON with exactly the two expected fields, values and types. Surrounding whitespace is harmless. Markdown fences, extra keys and strings in place of booleans fail. Record infra failures separately.
- Estimate a 95% percentile interval with 10,000 seeded paired bootstrap draws over task IDs. Report a two-sided exact sign test on non-tied task effects. Call a direction supported only if the interval excludes zero and the test agrees at 0.05. No interval for a constant effect. Use “tied on these tasks” only when every task has zero difference.
- Block rollout for **any** candidate miss on a critical task regardless of average. Show regressions, instability, per-run latency and token usage. Report measured API charges separately from estimates. Hardware and time are not free.
- Even with a clean result, review a fresh representative set before deployment. This small, designed suite overrepresents exceptions and reuses a business vocabulary. It cannot establish a production lift.

## Why these cases?

Simple bookings are controls. Missing permissions, duplicate requests, overlapping appointments, quoted opt-outs and instructions hidden in customer messages test what goes wrong at the boundary of a workflow. Every expected answer is visible so a reviewer can challenge the policy independently of the model.
