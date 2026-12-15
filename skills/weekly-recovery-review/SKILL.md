---
name: weekly-recovery-review
description: Produce a concise weekly review of WHOOP recovery, sleep and strain using the Strapline tools. Use when the user asks for a weekly review, "how was my week", a recovery summary or trend over the last 7 to 14 days, or wants to know what to change next week.
---

# Weekly recovery review

Goal: a short, honest review of the last week of WHOOP data that ends with one or two things to try next week.

## Steps

1. Work out the window. Default: the last 7 full days including today. If the user said "last week" or gave dates, use those. Use local dates in YYYY-MM-DD.
2. Fetch in parallel, all with the same range:
   - `get_recovery_range`
   - `get_sleep_range`
   - `get_strain_range`
   - `get_workouts_range`
3. For a baseline, also fetch the previous 4 weeks of `get_recovery_range` (28 days ending the day before the window) unless the user asked for something quick. Use it only to say whether this week is above or below their norm.
4. Join by `date` (recovery, sleep and cycle share the wake-up date). Ignore naps in sleep averages; mention them separately if relevant.
5. Compute: average and range of recovery %, count of green/yellow/red days, average HRV and resting heart rate versus baseline, average total sleep and sleep performance, sleep consistency, average strain, number and type of workouts, and the best and worst day with a likely reason from the data.
6. Check data quality: unscored days, `still_calibrating`, `truncated`. Say so rather than hiding gaps.

## Output format

- One-sentence verdict.
- **Recovery:** average, green/yellow/red split, HRV and resting heart rate versus their baseline.
- **Sleep:** average hours, performance and consistency, any standout night.
- **Strain and training:** average strain, workouts, whether load matched recovery (hard days on green days is good).
- **One pattern** you noticed (for example "your two red days followed late nights and a strain of 17").
- **Next week:** one or two concrete, small suggestions.

Keep it under about 200 words unless asked for detail. A small table of the days is fine; do not paste raw JSON.

## Guardrails

- Compare the person to their own baseline, not to universal norms.
- Describe patterns as "may" or "tends to"; one week is a small sample.
- No diagnoses or medical advice. If the data is far outside their usual for several days or they mention symptoms, suggest talking to a clinician.
- See the repo's docs/agent-instructions.md for metric interpretation details.
