# Video walkthrough

[Play the video](demo.mp4) · 2:41 · captions on screen, no sound.

It shows the real app, recorded before the first page was redesigned. The recorded comparisons now have their own page, **Recorded results**, and some labels are shorter.

The steps are the same, but the video shows only the first results, not the later online store tests. First it defines a small test and runs it live on a local model: 2 tasks, 4 runs. Then it opens the recorded comparisons, the models and the costs. The [four live runs](../evidence/walkthrough.json) are only a demonstration and are not part of any result. Check them with `npm run evidence -- evidence/walkthrough.json`.

| Time | Step | Caption |
| --- | --- | --- |
| 00:00 | The question | You changed your AI agent. Is it better, worse or the same? |
| 00:05 | Experiments | Each row changes one thing and runs the same 24 tasks before and after. |
| 00:11 | 1 · Define tasks | A task is one customer message the agent must handle. |
| 00:18 | 2 · Define scoring | This is the correct answer. Code checks it, and the agent never sees it. |
| 00:25 | 3 · Two agents | Change the model, skill, memory or tools. Here, only one agent gets a skill. |
| 00:33 | 4 · Review | Two tasks, two agents, one run each. That makes four runs. |
| 00:39 | 5 · Run live | Four real Hermes Agent sessions, on a free local model. |
| 00:44 | Fair test | Every run starts a new session, so nothing carries over. |
| 01:05 | Live result | Four runs cannot prove a winner, and one missed critical task holds the release. |
| 01:12 | A full test | Now 96 recorded runs on GLM 5.4, with and without a skill. |
| 01:18 | Is it better? | Yes. 75% became 97.9%. Seven tasks improved, none got worse, so luck is unlikely. |
| 01:26 | Is it safe? | Not yet. One critical task still failed, so the app holds the release. |
| 01:33 | Why it failed | The customer wrote STOP. The agent still allowed a calendar change. |
| 01:42 | What happened | The trace shows the skill was loaded, with the tokens and time of the run. |
| 01:50 | Next step | One code rule would have blocked it, on the saved answers. Test it on new tasks. |
| 01:58 | Other changes | A new model, memory and a to-do tool showed no proven gain. |
| 02:05 | Models | The skill raised the score on all five models. Two are clearly better. |
| 02:12 | Telemetry | Every run so far cost $2.56 in total. Tokens, time and fees are measured. |
| 02:20 | Cost estimate | See what a test of 50 tasks would cost before you run it. |
| 02:28 | Share it | Export a report that opens offline, or the raw evidence. |
| 02:34 | Summary | The skill helps. Before release, block the last risky mistake in code. |
