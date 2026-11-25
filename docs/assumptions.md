# Assumptions and definitions

## Definitions

| Term | Meaning |
|---|---|
| Observed issue | Open at the start of the window, created in it, or changed status in it |
| Elapsed time | Calendar time between status changes, including nights, weekends, and waiting. **Never labor time** |
| Cycle time | Creation to the last entry into a done status, for issues completed in the window |
| Completion | The final move into a done category. Moving between done statuses is not a second completion |
| Reopened | A move from a done category to any other |
| Return | A case entering a status it had already been in |
| Share of exits | Transitions from A to B divided by all observed exits from A. Sums to 1 per status |
| Week | Monday 00:00 UTC to the next Monday |
| Quantiles | Linear interpolation between order statistics (type 7) |

## How durations are counted

- A duration belongs to the window in which it ended, and includes time before the window.
- A visit still open at the end has no known duration and is left out. This makes typical durations look shorter when much is open, so a warning appears.
- A duration is left out when the recorded history contradicts itself, such as a missing step or a change dated before creation. The number left out is reported.
- An empty sample shows "Unknown", never zero.

## Inferences

- An issue's initial status is the origin of its first status change, or its current status if it never changed.
- Open or done follows Jira's status category. A deleted status has an unknown category and is treated as not done.
- An actor is a person, automation, or customer according to Jira's account type. If Jira omits it, the actor is unknown.

## Simulation

| Assumption | Default | Source |
|---|---|---|
| Hands-on minutes per visit | 5 for to-do, 20 for in-progress statuses, or measured from logged time when at least 30% of completed issues have it | Assumed unless measured |
| People available at any moment | Larger of active people x 6/24 x 5/7, and the smallest team that keeps the observed workload under 85% busy | Assumed |
| Time per visit | 101 quantiles of observed visits, or all statuses pooled when fewer than 5 visits were measured | Measured |
| Arrivals | Poisson each day at the observed daily rate, weighted by weekday | Measured |
| Released time that becomes savings | 0% | Assumed, must be set by the person |
| Recommendation thresholds | Pilot if baseline error is at most 35%, at least 70% of runs meet the criteria, and the median run has a positive first year. Revise if under 30%, or if 95% of runs lose money | Heuristic |

## Heuristic thresholds

Defined in `src/services/dataQuality.ts`. They are judgment calls, not statistical tests.

| Warning | Threshold |
|---|---|
| Small sample | Fewer than 30 completed issues |
| App sees fewer issues than the user | More than 2%, critical above 10% |
| Coverage starts late | First activity after 20% of the window |
| Many issues still open | More than 40% |
| Instant visits | More than 25% of visits under 60 seconds |

The "issues you can see" count uses Jira's approximate count, so small gaps can be noise.
