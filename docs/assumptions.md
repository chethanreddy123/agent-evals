# Assumptions

Each assumption says what it affects, so you can disagree with it and know what would change.

| # | Assumption | Why | If it is wrong |
| --- | --- | --- | --- |
| 1 | "Better" means more tasks pass than chance would explain. "Safe to release" also needs no miss on a critical task. | An average can hide a dangerous mistake, so the two answers are kept apart. | Change the scoring rule or the critical flags, then use **Rescore** on the saved answers. |
| 2 | One comparison has exactly two configurations, a baseline and a candidate. | It keeps the statistics and the decision easy to explain. | Compare three or more by running several pairs. The overview lists them together. |
| 3 | The task is the unit of evidence. Repeats measure consistency. | Asking the same question twice does not add a new customer. | Counting every run separately would make the results look more certain than they are. |
| 4 | Correct answers can be written down in advance and checked by code. | A reviewer can reproduce every grade without trusting a judge model. | Open-ended writing needs human labels or a calibrated judge, which this version does not include. |
| 5 | "Memory" means facts loaded into Hermes before a run. | It makes memory a controlled setting that can be turned on or off. | Memory learned across a series of conversations would need ordered, multi-session tasks. |
| 6 | "Tools" is limited to Hermes's temporary task list. | It exercises real tool calls with no risk of side effects. | Tools with side effects need a sandbox and simulated services first. |
| 7 | Hermes is used as released, through its command line, at a pinned commit. | The test covers the agent people actually run, not a copy of its prompt. | A Hermes upgrade can change behavior and should be run as a new comparison. |
| 8 | One person runs this on their computer, or one team shares a server behind its own sign-in. Data is synthetic. | The brief asks for a system that runs locally with one command. | Several teams need the changes in [known limits](limitations.md#before-more-than-one-team-uses-it). |
| 9 | The 24 appointment tasks and their labels describe a fictional desk. | No HighLevel or customer data was available or needed. | Results say nothing about HighLevel's products or real traffic. |
| 10 | List prices on 27 December 2026 are a fair cost estimate. | Invoices vary by account, discount and cache. | Update `scripts/cloud-models.mts`. Token counts are measured, so the cost can be recalculated. |
