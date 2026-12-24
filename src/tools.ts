import { z } from "zod";
import type { WhoopClient } from "./client.js";
import {
  shapeBody, shapeCycle, shapeProfile, shapeRecovery, shapeSleep, shapeWorkout, sleepDay, cycleDay, recoveryDay, workoutDay,
  type RawBody, type RawCycle, type RawProfile, type RawRecovery, type RawSleep, type RawWorkout,
} from "./normalize.js";
import { addDays, dayStart, localDate, resolveRange, isValidDateString } from "./time.js";
import { InputError, MissingScopeError } from "./errors.js";

export interface ToolContext {
  client: WhoopClient;
  timezone: string;
  now: () => number;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  /** A zod raw shape, as the MCP SDK expects. */
  inputSchema: z.ZodRawShape;
  handler: (args: any, ctx: ToolContext) => Promise<unknown>;
}

const HOUR = 3_600_000;
/**
 * How far a range query reaches past the requested local days. A record is dated in the offset it was
 * recorded in, which can be 26 hours from the user's zone, and a sleep starts before the day it ends on.
 */
const PAD = 48 * HOUR;
/** Sleeps fetched to date recoveries: the longest range, with room for naps. */
const MAX_DATING_SLEEPS = 500;
const DEFAULT_MAX = 100;

const dateArg = (what: string) =>
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().describe(what);

const rangeShape = {
  start_date: dateArg("First day to include, YYYY-MM-DD in the user's local time. Defaults to 6 days before end_date (a 7-day window)."),
  end_date: dateArg("Last day to include, YYYY-MM-DD in the user's local time. Defaults to today."),
  max_records: z.number().int().min(1).max(300).optional().describe("Safety cap on records returned (default 100, max 300)."),
};

const SCOPE = {
  profile: "read:profile",
  body: "read:body_measurement",
  recovery: "read:recovery",
  sleep: "read:sleep",
  cycles: "read:cycles",
  workout: "read:workout",
} as const;

function wrap<T>(key: string, range: { startDate: string; endDate: string }, tz: string, rows: T[], truncated: boolean, extra: object = {}) {
  return {
    timezone: tz,
    range: { start_date: range.startDate, end_date: range.endDate },
    count: rows.length,
    truncated,
    ...(truncated ? { note: "More records exist than max_records allowed. Narrow the date range or raise max_records." } : {}),
    ...extra,
    [key]: rows,
  };
}

/** Recoveries carry no time zone, so their sleeps date them. A sign-in without read:sleep gets none. */
async function withoutSleepScope<T>(lookup: () => Promise<T>): Promise<T | undefined> {
  try {
    return await lookup();
  } catch (err) {
    if (err instanceof MissingScopeError) return undefined;
    throw err;
  }
}

export const tools: ToolDef[] = [
  {
    name: "get_profile",
    title: "WHOOP profile",
    description:
      "Get the signed-in WHOOP member's basic profile (first name, last name, email, WHOOP user id). Use it to confirm whose data you are looking at or to address the user by name. Contains no health metrics.",
    inputSchema: {},
    async handler(_a, { client }) {
      return shapeProfile((await client.get<RawProfile>("/v2/user/profile/basic", { scope: SCOPE.profile }))!);
    },
  },
  {
    name: "get_body_measurements",
    title: "Body measurements",
    description:
      "Get the member's body measurements stored in WHOOP: height, weight, and max heart rate. These are self-entered or estimated values that change rarely. Useful for context such as heart rate zones; not a daily metric.",
    inputSchema: {},
    async handler(_a, { client }) {
      return shapeBody((await client.get<RawBody>("/v2/user/measurement/body", { scope: SCOPE.body }))!);
    },
  },
  {
    name: "get_latest_recovery",
    title: "Latest recovery",
    description:
      "Get the most recent recovery score. Recovery (0-100%, green 67-100, yellow 34-66, red 0-33) estimates how ready the body is for strain today, built mainly from HRV, resting heart rate and sleep. Returns HRV (RMSSD in ms), resting heart rate, SpO2 and skin temperature. If score_state is not SCORED, the score is still pending; say so instead of guessing.",
    inputSchema: {},
    async handler(_a, { client, timezone }) {
      const { records } = await client.collect<RawRecovery>("/v2/recovery", { scope: SCOPE.recovery, maxRecords: 1 });
      if (!records.length) return { message: "WHOOP has no recovery records for this account yet." };
      const sleep = await withoutSleepScope(() =>
        client.get<RawSleep>("/v2/activity/sleep/" + records[0].sleep_id, { scope: SCOPE.sleep, allowNotFound: true }),
      );
      return shapeRecovery(records[0], timezone, sleep ?? undefined);
    },
  },
  {
    name: "get_recovery_range",
    title: "Recovery over a date range",
    description:
      "Get daily recovery scores (with HRV, resting heart rate, SpO2, skin temperature) for a date range, newest first. Use it for trends, averages and comparisons. Prefer 7 to 30 days; the default is the last 7 days. Dates are local calendar days of the user.",
    inputSchema: rangeShape,
    async handler(args, { client, timezone, now }) {
      const range = resolveRange(args, timezone, now());
      const window = { start: range.startMs - PAD, end: range.endMs + PAD };
      const found = await withoutSleepScope(() =>
        client.collect<RawSleep>("/v2/activity/sleep", { scope: SCOPE.sleep, ...window, maxRecords: MAX_DATING_SLEEPS }),
      );
      const sleeps = new Map((found?.records ?? []).map((s) => [s.id, s]));
      const inRange = (day: string) => day >= range.startDate && day <= range.endDate;
      const { records, truncated } = await client.collect<RawRecovery>("/v2/recovery", {
        scope: SCOPE.recovery,
        ...window,
        maxRecords: args.max_records ?? DEFAULT_MAX,
        keep: (r) => inRange(recoveryDay(r, timezone, sleeps.get(r.sleep_id))),
      });
      const rows = records.map((r) => shapeRecovery(r, timezone, sleeps.get(r.sleep_id)));
      return wrap("recoveries", range, timezone, rows, truncated);
    },
  },
  {
    name: "get_latest_sleep",
    title: "Latest sleep",
    description:
      "Get the most recent main sleep (naps are skipped unless nothing else exists). Returns total sleep and time in bed in hours, minutes in each stage (awake, light, deep/slow-wave, REM), disturbances, respiratory rate, sleep performance % (sleep obtained vs needed), consistency % and efficiency %. Total sleep excludes awake time.",
    inputSchema: {},
    async handler(_a, { client, timezone }) {
      const { records } = await client.collect<RawSleep>("/v2/activity/sleep", { scope: SCOPE.sleep, maxRecords: 6 });
      const main = records.find((s) => !s.nap) ?? records[0];
      return main ? shapeSleep(main, timezone) : { message: "WHOOP has no sleep records for this account yet." };
    },
  },
  {
    name: "get_sleep_range",
    title: "Sleep over a date range",
    description:
      "Get sleeps (including naps, flagged with is_nap) for a date range, newest first. Each sleep is dated by the day the person woke up. Use it for weekly or monthly sleep reviews, consistency checks and bedtime patterns. Default window: the last 7 days.",
    inputSchema: rangeShape,
    async handler(args, { client, timezone, now }) {
      const range = resolveRange(args, timezone, now());
      const { records, truncated } = await client.collect<RawSleep>("/v2/activity/sleep", {
        scope: SCOPE.sleep,
        start: range.startMs - PAD,
        end: range.endMs + PAD,
        maxRecords: args.max_records ?? DEFAULT_MAX,
        keep: (s) => sleepDay(s, timezone) >= range.startDate && sleepDay(s, timezone) <= range.endDate,
      });
      const rows = records.map((s) => shapeSleep(s, timezone));
      return wrap("sleeps", range, timezone, rows, truncated);
    },
  },
  {
    name: "get_strain_range",
    title: "Daily strain (physiological cycles)",
    description:
      "Get WHOOP physiological cycles, which carry the day's strain (0-21 scale: under 10 light, 10-13 moderate, 14-17 high, 18+ all out), calories, average and max heart rate, and step count (null when WHOOP has no step data). A cycle starts when the member falls asleep and runs until the next sleep, so each cycle is dated by the day they woke up. The newest cycle may be in progress (in_progress true) and its strain will still grow.",
    inputSchema: rangeShape,
    async handler(args, { client, timezone, now }) {
      const range = resolveRange(args, timezone, now());
      const { records, truncated } = await client.collect<RawCycle>("/v2/cycle", {
        scope: SCOPE.cycles,
        start: range.startMs - PAD,
        end: range.endMs + PAD,
        maxRecords: args.max_records ?? DEFAULT_MAX,
        keep: (c) => cycleDay(c, timezone) >= range.startDate && cycleDay(c, timezone) <= range.endDate,
      });
      const rows = records.map((c) => shapeCycle(c, timezone));
      return wrap("cycles", range, timezone, rows, truncated);
    },
  },
  {
    name: "get_workouts_range",
    title: "Workouts over a date range",
    description:
      "Get workouts for a date range, newest first: sport, start and end, duration, strain, heart rate, calories, distance, and minutes in each heart rate zone (zone_0 to zone_5). Dated by the day each workout started. Use it to relate training to recovery and sleep. Default window: the last 7 days.",
    inputSchema: rangeShape,
    async handler(args, { client, timezone, now }) {
      const range = resolveRange(args, timezone, now());
      const { records, truncated } = await client.collect<RawWorkout>("/v2/activity/workout", {
        scope: SCOPE.workout,
        start: range.startMs - PAD,
        end: range.endMs + PAD,
        maxRecords: args.max_records ?? DEFAULT_MAX,
        keep: (w) => workoutDay(w, timezone) >= range.startDate && workoutDay(w, timezone) <= range.endDate,
      });
      return wrap("workouts", range, timezone, records.map((w) => shapeWorkout(w, timezone)), truncated);
    },
  },
  {
    name: "daily_summary",
    title: "Daily summary",
    description:
      "One-call overview of a single day: the sleep the member woke from, the recovery score that followed, the day's strain, and any workouts. 'Day' means the date the member woke up. If date is today, strain is partial and in_progress is true. Best first call for 'how am I doing today' or 'how was Tuesday'. Fields that WHOOP has not scored yet come back null.",
    inputSchema: { date: dateArg("Local day, YYYY-MM-DD. Defaults to today.") },
    async handler(args, { client, timezone, now }) {
      const date: string = args.date ?? localDate(now(), timezone);
      if (!isValidDateString(date)) throw new InputError("date must look like YYYY-MM-DD, got \"" + date + "\".");

      const { records: sleeps } = await client.collect<RawSleep>("/v2/activity/sleep", {
        scope: SCOPE.sleep,
        start: dayStart(date, timezone) - 14 * HOUR,
        end: dayStart(addDays(date, 1), timezone) + 6 * HOUR,
        maxRecords: 25,
      });
      const todays = sleeps.filter((s) => sleepDay(s, timezone) === date);
      const mains = todays.filter((s) => !s.nap).sort((a, b) => Date.parse(b.end) - Date.parse(b.start) - (Date.parse(a.end) - Date.parse(a.start)));
      const main = mains[0];
      if (!main) {
        return {
          date,
          timezone,
          found: false,
          message:
            "No main sleep ending on " + date + " was found. If this is today, WHOOP may not have scored last night yet; if it is an older date, there may be no data.",
          naps: todays.filter((s) => s.nap).map((s) => shapeSleep(s, timezone)),
        };
      }

      const cycleId = main.cycle_id;
      const [cycle, recovery] = await Promise.all([
        client.get<RawCycle>("/v2/cycle/" + cycleId, { scope: SCOPE.cycles, allowNotFound: true }),
        client.get<RawRecovery>("/v2/cycle/" + cycleId + "/recovery", { scope: SCOPE.recovery, allowNotFound: true }),
      ]);
      let workouts: RawWorkout[] = [];
      if (cycle) {
        const res = await client.collect<RawWorkout>("/v2/activity/workout", {
          scope: SCOPE.workout,
          start: Date.parse(cycle.start),
          end: cycle.end ? Date.parse(cycle.end) : now(),
          maxRecords: 50,
        });
        workouts = res.records;
      }
      return {
        date,
        timezone,
        found: true,
        recovery: recovery ? shapeRecovery(recovery, timezone, main) : null,
        sleep: shapeSleep(main, timezone),
        naps: todays.filter((s) => s.nap).map((s) => shapeSleep(s, timezone)),
        strain: cycle ? shapeCycle(cycle, timezone) : null,
        workouts: workouts.map((w) => shapeWorkout(w, timezone)),
      };
    },
  },
];
