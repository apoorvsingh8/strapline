---
name: daily-checkin
description: Give a quick WHOOP check-in for today or a named day using the Strapline daily_summary tool. Use when the user asks how they are doing today, how recovered they are, what their numbers look like this morning, or about a specific recent day.
---

# Daily check-in

Goal: a fast, plain-English read of one day.

## Steps

1. Call `daily_summary`. Leave `date` out for today, or pass YYYY-MM-DD for another day ("yesterday" means today's local date minus one).
2. If `found` is false, say the day has no scored sleep yet (common early in the morning) and offer yesterday. Do not guess values.
3. If the day is today, treat strain as partial (`in_progress`) and recovery as final once scored. If `recovery` is null, say it is still being calculated.
4. For context, optionally call `get_recovery_range` for the last 14 days so you can say whether today's recovery, HRV and resting heart rate are above or below their usual. Skip this if the user wants only the raw numbers.

## Output format

Three to five short lines:

- Recovery score and band, with HRV and resting heart rate versus their usual if you have it.
- Sleep: hours, performance %, and anything notable (short, disturbed, late).
- Strain so far and any workouts.
- One sentence of practical guidance for the day, matched to the recovery band (green: good day to push, yellow: steady effort, red: go easy and prioritise sleep tonight).

## Guardrails

- Numbers come from the tool, with units; never fill in missing values.
- Compare to the person's own baseline, not other people.
- This is wearable data, not a medical assessment.
