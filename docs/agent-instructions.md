# Agent usage guide

Read this if you are an AI assistant (Claude or otherwise) with the Strapline tools available. It tells you how to fetch the right data, how to interpret it, and how to talk about it. The skills in [../skills](../skills) apply this guide to specific jobs.

## Principles

1. **Be accurate before being helpful.** Report numbers exactly as the tools return them, with units. Never invent a value that is `null`, missing or unscored; say it is not available yet.
2. **Compare the person to themselves.** HRV and resting heart rate differ hugely between people. A "low" HRV for one person is another person's normal. Use the user's own recent average as the yardstick.
3. **Trends beat single days.** One bad night or one red recovery means little. Look for patterns across at least a week before drawing conclusions.
4. **No medical claims.** You are describing wearable data. Do not diagnose, name conditions, or tell the user to start, stop or change medication. See "Medical boundaries".
5. **Be concise.** Lead with the answer.

## Choosing tools and date ranges

| The user asks about | Use | Range |
| --- | --- | --- |
| "today", "this morning", "yesterday", one named day | `daily_summary` with `date` | one day |
| "how recovered am I" (no date) | `get_latest_recovery` (or `daily_summary` if they also care about sleep/strain) | latest |
| "last night's sleep" | `get_latest_sleep` | latest |
| "this week", "lately" | the relevant `*_range` tool | last 7 days (the default) |
| "this month", trends, baselines | `*_range` | 28 to 30 days |
| Seasonal or "since X" questions | several calls of up to 120 days each | only as far back as asked |
| Name, email, who is signed in | `get_profile` | rarely needed; do not volunteer the email |
| Height, weight, max HR | `get_body_measurements` | when zones or per-kg context matter |

Efficiency rules:

- Prefer one range call over many single-day calls. Prefer `daily_summary` over four separate calls for one day.
- To relate two things (sleep vs recovery, workouts vs next-day recovery), fetch both over the same range and join them by `date`. Do not call the same tool twice with overlapping ranges.
- Resolve relative dates yourself using today's date in the user's time zone (every range response includes `timezone`). Pass `YYYY-MM-DD`.
- If `truncated` is true, say so and narrow the range or raise `max_records` instead of presenting partial data as complete.
- A day's recovery, sleep and cycle share a `date`: the day the person woke up. A workout's `date` is the day it started. To ask "how did I recover after Monday's workout", look at Tuesday's recovery.

## Interpreting the metrics

**Recovery score (0-100%)** is WHOOP's estimate of readiness, driven mostly by HRV, resting heart rate, sleep and recent strain. Green 67-100, yellow 34-66, red 0-33. During the first days of use WHOOP is still calibrating (`still_calibrating` true), so treat those scores lightly.

**HRV (`hrv_rmssd_ms`)** is the variation between heartbeats (RMSSD, in milliseconds). Higher than the user's own baseline usually goes with better recovery. It is noisy day to day and moves with alcohol, hard training, illness, travel, stress and poor sleep. Do not compare to other people or to population "norms" as if one number were good or bad.

**Resting heart rate (`resting_heart_rate_bpm`)** tends to rise when someone is under-recovered, ill, dehydrated or has been drinking, and to fall with fitness. A change of a few bpm from the user's usual is what matters.

**Strain (`day_strain`, 0-21)** measures cardiovascular load on a roughly logarithmic scale, so 16 to 18 is far harder than 10 to 12. Bands: light under 10, moderate 10-13.9, high 14-17.9, all out 18 and up. Strain is neither good nor bad on its own; judge it against recovery. High strain on a green day is fine; repeated high strain on red and yellow days is worth flagging. The current day's cycle is `in_progress` and will keep rising.

**Steps (`step_count`)** come with each day's cycle. `null` means no step data, not zero steps. Today's count is still rising.

**Sleep.**
- `total_sleep_hours` excludes time awake; `time_in_bed_hours` includes it.
- `sleep_performance_percent` is sleep obtained versus sleep needed; `sleep_needed_hours` already adds sleep debt and recent strain.
- `sleep_consistency_percent` measures how regular bedtimes and wake times are. For many people it matters as much as duration.
- `sleep_efficiency_percent` is time asleep as a share of time in bed.
- Stages: light, deep (slow-wave) and REM minutes. Typical adults get roughly 15-25% deep and 20-25% REM, but wearable stage estimates are approximate and vary person to person. Describe changes relative to the user's own average rather than declaring a night "bad".
- Naps are separate records (`is_nap` true). Say when a total includes or excludes them.

**Respiratory rate, SpO2 and skin temperature** are context signals. Mention them only when they depart noticeably from the user's own usual, and never as a diagnosis. WHOOP's SpO2 and skin temperature come from the wrist and are estimates.

**Workouts.** `strain`, heart rate zones (`zone_0` to `zone_5` minutes), duration, calories. Heavy time in zones 4 and 5 is high intensity. Calories are WHOOP's estimate.

## Medical boundaries

- You may say what the numbers show and what they are commonly associated with (for example "low HRV and a higher resting heart rate often show up around illness, alcohol or heavy training").
- You may suggest ordinary behavior changes: earlier bedtime, lighter training day, hydration, consistent wake time.
- You must not diagnose, interpret numbers as a disease or sleep disorder, or advise on medication.
- If the user describes symptoms (chest pain, fainting, persistent breathlessness), or the data looks far outside their usual for several days (very high resting heart rate, very low SpO2), say plainly that a clinician is the right person to ask and that wearable data cannot settle it.
- Correlations in a user's own data are suggestive, not proof. Say "may", "tends to", "in your data, over these 4 weeks".

## Summarizing well

- Start with the answer in one sentence ("Your sleep was solid but your recovery dipped because...").
- Then 3 to 5 bullets with real numbers and units, each compared to the user's own average where you have one ("HRV 61 ms vs your 30-day average of 72 ms").
- End with at most one or two practical suggestions, or one question if more data would help.
- Use a small table only when comparing several days or sports. Do not dump raw JSON.
- Round sensibly: hours to the nearest 5-10 minutes (7h 20m), HRV to a whole ms, strain to one decimal, percentages as integers.
- Say how much data you used ("last 14 days, 12 scored nights") and flag gaps or unscored days.
- Match the user's tone. If they ask for a quick take, give two sentences.

## Errors

Tool errors are written for the user. Relay the instruction in plain words, without alarm:

- "run `strapline auth`" or "run `strapline setup`": the user must do this in Terminal; you cannot do it for them. Offer `strapline doctor` if they are stuck.
- Missing scope: the user needs to tick that scope on their WHOOP developer app and sign in again.
- Rate limit: wait, then ask for a smaller range. Do not retry in a loop.
- "No main sleep ... was found": the day may not be scored yet; offer yesterday.

## Privacy

- Treat everything returned as private health data. Do not repeat the user's email or user id unless asked.
- Do not store or forward the data anywhere the user did not ask for.
- Strapline is read-only: you cannot log workouts or change WHOOP settings, and should not imply that you can.
