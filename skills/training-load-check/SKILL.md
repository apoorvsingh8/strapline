---
name: training-load-check
description: Check whether the user's training load matches their recovery, using WHOOP strain, workouts, recovery and sleep from the Strapline tools. Use when they ask if they are overtraining or undertraining, how hard to train today, whether to rest, or to review recent workouts and intensity.
---

# Training load check

Goal: tell the user whether recent strain is sustainable given their recovery, and suggest an intensity for today or the coming days.

## Steps

1. Fetch the last 14 days of `get_strain_range`, `get_recovery_range`, `get_workouts_range` and `get_sleep_range`. If the user asked about only today, also call `daily_summary` for today.
2. Build a per-day table (join by `date`): recovery %, band, HRV, resting heart rate, total sleep, day strain, workouts. Remember a day's strain is shown on the day the person woke up into, and recovery is the readiness at the start of that same day.
3. Assess:
   - **Load versus readiness:** are high-strain days (14 and up) landing on green recovery days, or on yellow and red?
   - **Accumulation:** several consecutive days of high strain, falling HRV or rising resting heart rate versus the 14-day average.
   - **Response:** what recovery looked like the morning after the hardest days.
   - **Intensity mix:** minutes in heart rate zones 4 and 5 per week, number of rest or light days, workout variety.
   - **Sleep support:** whether short nights coincide with the weak recoveries.
4. If today is requested: use today's recovery band and the trend. Green: hard session is fine. Yellow: moderate or technique work. Red: easy movement or rest. Adjust for the trend rather than one number, and say it is a guide, not a rule.

## Output format

- Verdict in one line: "Under-loaded", "Well balanced", "Building up", or "Running hot" (or similar), with the main reason.
- A compact table of the last 7 to 14 days (date, recovery, strain, sleep hours, workout).
- Two or three observations with numbers.
- Recommendation for today and the next 2 to 3 days (intensity, not a detailed program unless asked).

## Guardrails

- Strain has no universal "right" level; it depends on goals and the individual's own recovery. Do not shame low strain or praise high strain by itself.
- Watch the trend over several days. One red day after a hard session is normal.
- You do not know about soreness, injuries, illness, alcohol, stress or life events unless the user tells you; ask if the data looks odd.
- No medical advice. Suggest a clinician for persistent unusual readings, injury, or symptoms such as chest pain or dizziness during exercise.
