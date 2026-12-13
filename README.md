Headroom
========

[Try the planner](https://rishabhsinha17.github.io/headroom/)

Which fleet can still handle a traffic surge when one replica goes offline? Headroom compares 84 configurations against your budget and latency target. All prices, load curves and traffic samples are fictional. The planner runs in the browser and never deploys a service.

At 120 requests per second, three Edge A replicas cost $0.72 per hour. One can go offline and the remaining two can absorb 40 more requests per second. Try 161 requests per second and watch the recommendation change. If your budget is too tight, the planner shows the smallest change to each constraint that would make a plan possible.

Inspect a decision
==================

Open the agent trace. The planner uses a small local word frequency model to interpret your priority. It asks a second agent to compare the options using the sample curves. Ask for the lowest cost or the fastest response, or select the option with the most spare capacity.

Select “Test a traffic burst” to try a forecast. You can review each file request before the browser contacts GitHub. If you approve, your browser reads two public files at a fixed revision, checks their SHA-256 digests and applies the forecast locally. Your plan stays in the tab unless you save it. Reload a saved plan to check the calculation.

OpenAI Codex helped design and build the planner, generate the fictional examples and test the results.
