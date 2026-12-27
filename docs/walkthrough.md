# Video walkthrough

[Play the video](demo.mp4) · 3:00 · captions on screen, no sound.

It shows the real app. First it defines a small test and runs it live on a local model: 2 tasks, 4 runs. Then it opens the recorded comparisons. The [four live runs](../evidence/walkthrough.json) are only a demonstration and are not part of any result. Check them with `npm run evidence -- evidence/walkthrough.json`.

| Time | Step | Caption |
| --- | --- | --- |
| 00:00 | The question | You changed your AI agent. Is it better, worse or the same? This app answers with evidence. |
| 00:07 | One change per row | Each row changes one thing and compares the agent before and after, on the same tasks. |
| 00:17 | 1 · Define tasks | A task is one message the agent must handle. This customer has not picked a new time yet. |
| 00:24 | 2 · Define scoring | This is the correct answer. Code checks it exactly, and the agent never sees it. |
| 00:32 | 3 · Two agents | Both agents use the same model. Only the one on the right gets a skill, a set of desk rules. |
| 00:39 | What can change | You can change the model, skill, memory or tools. |
| 00:44 | 4 · Review | Two tasks and two agents make four runs. |
| 00:49 | 5 · Run live | Hermes Agent is running now, on a free local model. |
| 00:54 | Fair test | Every answer starts from a fresh Hermes session, so nothing carries over. |
| 01:05 | Live result | Finished. Four runs are too few to prove anything, so the app will not call a winner. |
| 01:12 | Full results | Now the recorded results. Each comparison has 24 tasks and 96 real Hermes runs. |
| 01:18 | Model | We swapped GLM 5.4 for GLM 5.3. The score rose a little, but only four tasks changed. Not proven. |
| 01:25 | Skill | We added a skill to GLM 5.4. The pass rate rose from 75% to 98%. The app says: better. |
| 01:32 | Memory | Then we put the rules in memory instead. Three tasks got better and four got worse. No proven gain. |
| 01:39 | Tools | A to-do list tool took twice as long and cost more than twice as much. No proven gain either. |
| 01:48 | Pass rate | Without the skill, 36 of 48 runs passed. With it, 47 of 48 passed. |
| 01:54 | How sure are we? | Seven tasks got better and none got worse. The likely range is all above zero, so luck is unlikely. |
| 02:02 | Safe to release? | Better is not the same as safe. One critical task still failed, so the app says hold. |
| 02:09 | Every task | Every task is listed, with the ones that need attention first. |
| 02:15 | Why did it fail? | The customer wrote: STOP. Do not text me again. The calendar must not change. |
| 02:22 | The exact mistake | The agent chose the right action, but it still allowed a calendar change in this run. |
| 02:30 | What happened | The trace proves the skill was loaded, and shows the model, tokens and time. |
| 02:39 | Cost | These 96 runs cost about 34 cents. Tokens and time are recorded for every run. |
| 02:46 | Share it | Export one HTML file that opens offline, or the raw evidence. |
| 02:53 | Summary | The skill helps. Before release, block that last risky mistake in code. |
