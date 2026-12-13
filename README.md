Headroom
========

[Try the planner](https://rishabhsinha17.github.io/headroom/)

Which fleet can still handle a traffic surge when one replica goes offline? Headroom compares 84 configurations against your budget and latency target. All prices, load curves and traffic samples are fictional. The planner runs in the browser and never deploys a service.

At 120 requests per second, three Edge A replicas cost $0.72 per hour. One can go offline and the remaining two can absorb 40 more requests per second. Try 161 requests per second and watch the recommendation change. If your budget is too tight, the planner shows the smallest change to each constraint that would make a plan possible.

Inspect a decision
==================

Open the agent trace. In your browser, a recurrent neural network selects a priority and proposes tool calls. Try “price over speed” for a second quote in the trace. A second agent compares both goals under the same limits. Your first choice sets the main recommendation. Saved plans keep the primary decision only. Ask for the lowest cost or the fastest response, or select the option with the most spare capacity.

Select “Test a traffic burst” to try a forecast. You can review each file request before the browser contacts GitHub. If you approve, your browser reads two public files at a fixed revision, checks their SHA-256 digests and applies the forecast locally. Your plan stays in the tab unless you save it. Reload a saved plan to check the calculation.

Local model and checks
===================

A 24-unit recurrent neural network runs locally on the CPU. It predicts a short sequence of choices, such as when to request another quote. Before any tool runs, the planner checks the choice against the declared agent graph. Separate code calculates prices and checks the limits. Unfamiliar wording can require clarification or lead to a misread goal. Check the selected priority or use the three buttons.

[Manifest](./agent-manifest.json) · [Agent graph](./headroom.network.json) · [Weights](./router.json) · [Sample curves](./fleet.json)

OpenAI Codex helped design the planner and wrote the app and training code. It also generated synthetic text and tool sequences for local training and ran the tests.
