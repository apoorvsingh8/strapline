# Tools reference

Strapline exposes nine read-only tools. All of them return JSON as text. Numbers are rounded for readability; dates are in the member's local time (see [setup](setup.md#time-zones)). A value WHOOP has not scored yet is `null`.

Every tool that accepts a range takes:

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `start_date` | `YYYY-MM-DD` | 6 days before `end_date` | First local day to include |
| `end_date` | `YYYY-MM-DD` | today | Last local day to include |
| `max_records` | integer 1-300 | 100 | Safety cap. If hit, `truncated` is true |

Ranges are limited to 120 days. Pagination (WHOOP's `nextToken`, 25 records per page) is handled internally.

Every range response is wrapped like this:

```json
{
  "timezone": "America/Los_Angeles",
  "range": { "start_date": "2026-12-08", "end_date": "2026-12-14" },
  "count": 7,
  "truncated": false,
  "<records key>": [ ... ]
}
```

## get_profile

Basic profile: name, email, WHOOP user id. Params: none. Scope: `read:profile`.

```json
{ "user_id": 10129, "first_name": "Ada", "last_name": "Lovelace", "email": "ada@example.com" }
```

## get_body_measurements

Height, weight and max heart rate as stored in WHOOP. Params: none. Scope: `read:body_measurement`.

```json
{ "height_meters": 1.78, "height_feet_inches": "5'10\"", "weight_kilograms": 80, "weight_pounds": 176.4, "max_heart_rate_bpm": 190 }
```

## get_latest_recovery

The most recent recovery. Params: none. Scope: `read:recovery`.

A recovery is dated like the sleep it was scored from, so it joins with sleep by `date`. That lookup uses `read:sleep`; without it, the date is when WHOOP created the recovery, in your time zone.

```json
{
  "date": "2026-12-13",
  "recorded_at": "2026-12-13T07:05:00-08:00",
  "cycle_id": 500,
  "sleep_id": "7f1c...",
  "score_state": "SCORED",
  "recovery_score_percent": 72,
  "recovery_band": "green",
  "hrv_rmssd_ms": 78.5,
  "resting_heart_rate_bpm": 52,
  "spo2_percent": 96.4,
  "skin_temp_celsius": 33.9,
  "still_calibrating": false
}
```

`recovery_band` is `green` (67-100), `yellow` (34-66) or `red` (0-33). `score_state` is `SCORED`, `PENDING_SCORE` or `UNSCORABLE`.

## get_recovery_range

Recoveries for a date range, newest first. Range params above. Scope: `read:recovery`. Records key: `recoveries` (same shape as `get_latest_recovery`).

## get_latest_sleep

The most recent main sleep (a nap is returned only if there is nothing else). Params: none. Scope: `read:sleep`.

```json
{
  "date": "2026-12-13",
  "id": "7f1c...",
  "cycle_id": 500,
  "is_nap": false,
  "start": "2026-12-12T23:10:00-08:00",
  "end": "2026-12-13T07:00:00-08:00",
  "score_state": "SCORED",
  "time_in_bed_hours": 7.83,
  "total_sleep_hours": 7.33,
  "stages_minutes": { "awake": 30, "light": 210, "deep_slow_wave": 105, "rem": 125 },
  "disturbance_count": 9,
  "sleep_cycle_count": 4,
  "respiratory_rate_bpm": 15.2,
  "sleep_performance_percent": 91,
  "sleep_consistency_percent": 80,
  "sleep_efficiency_percent": 93.6,
  "sleep_needed_hours": 7.75
}
```

`date` is the day the member woke up. `total_sleep_hours` is light + deep + REM (awake time excluded).

## get_sleep_range

Sleeps (including naps, flagged by `is_nap`) for a range, newest first. Range params above. Scope: `read:sleep`. Records key: `sleeps`.

## get_strain_range

Physiological cycles with the day's strain. Range params above. Scope: `read:cycles`. Records key: `cycles`.

```json
{
  "date": "2026-12-14",
  "cycle_id": 501,
  "start": "2026-12-13T23:30:00-08:00",
  "end": null,
  "in_progress": true,
  "score_state": "SCORED",
  "day_strain": 4.2,
  "strain_band": "light",
  "calories_kcal": 1000,
  "average_heart_rate_bpm": 60,
  "max_heart_rate_bpm": 100,
  "step_count": 2150
}
```

`step_count` is `null` when WHOOP has no step data for the cycle. Strain is on WHOOP's 0-21 scale. `strain_band`: `light` (<10), `moderate` (10-13.9), `high` (14-17.9), `all_out` (18+). A cycle starts at sleep onset and ends at the next one, so `date` is the day you woke up into. The latest cycle can be `in_progress` and its numbers will keep growing.

## get_workouts_range

Workouts for a range, newest first. Range params above. Scope: `read:workout`. Records key: `workouts`.

```json
{
  "date": "2026-12-13",
  "id": "w-1",
  "sport": "weightlifting",
  "start": "2026-12-13T10:00:00-08:00",
  "end": "2026-12-13T11:00:00-08:00",
  "duration_minutes": 60,
  "score_state": "SCORED",
  "strain": 8.2,
  "average_heart_rate_bpm": 120,
  "max_heart_rate_bpm": 160,
  "calories_kcal": 359,
  "distance_km": null,
  "altitude_gain_m": null,
  "percent_recorded": 100,
  "heart_rate_zone_minutes": { "zone_0": 5, "zone_1": 10, "zone_2": 15, "zone_3": 15, "zone_4": 10, "zone_5": 5 }
}
```

## daily_summary

One day at a glance. Params: `date` (`YYYY-MM-DD`, default today). Scopes: `read:sleep`, `read:recovery`, `read:cycles`, `read:workout`.

"Day" means the date the member woke up. The tool finds that morning's main sleep, then the recovery and cycle attached to it, then the workouts inside the cycle.

```json
{
  "date": "2026-12-13",
  "timezone": "America/Los_Angeles",
  "found": true,
  "recovery": { "recovery_score_percent": 72, "recovery_band": "green", "hrv_rmssd_ms": 78.5, "...": "..." },
  "sleep": { "total_sleep_hours": 7.33, "sleep_performance_percent": 91, "...": "..." },
  "naps": [],
  "strain": { "day_strain": 12.5, "strain_band": "moderate", "in_progress": false, "...": "..." },
  "workouts": [ { "sport": "weightlifting", "duration_minutes": 60, "...": "..." } ]
}
```

When there is no sleep for the day: `{ "date": "...", "found": false, "message": "No main sleep ending on ... was found..." }`.

## Errors

Failures come back as a tool error with a plain sentence, for example:

| Situation | Message (abridged) |
| --- | --- |
| No credentials | "Strapline has no WHOOP client credentials yet. Run `strapline setup`..." |
| Not signed in or expired | "Strapline is not signed in to WHOOP (or the saved sign-in expired). Run `strapline auth`..." |
| Missing scope | "This WHOOP sign-in does not include the `read:sleep` permission..." |
| Rate limit | "WHOOP is rate limiting requests right now. Try again in about 40 seconds." |
| Bad dates | "start_date (...) is after end_date (...)." |
| WHOOP down | "WHOOP's API had a problem (HTTP 503). Try again in a few minutes." |

Strapline waits and retries once by itself when WHOOP asks for a pause of five seconds or less.

## WHOOP endpoints used

All under `https://api.prod.whoop.com/developer` (API v2): `/v2/user/profile/basic`, `/v2/user/measurement/body`, `/v2/recovery`, `/v2/cycle/{id}/recovery`, `/v2/activity/sleep`, `/v2/activity/sleep/{id}`, `/v2/cycle`, `/v2/cycle/{id}`, `/v2/activity/workout`. The `revoke` command calls `DELETE /v2/user/access`. Reference: <https://developer.whoop.com/api>.
