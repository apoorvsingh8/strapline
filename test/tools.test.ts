import { describe, expect, it } from "vitest";
import { tools, type ToolContext } from "../src/tools.js";
import { cycleRaw, json, makeClient, recoveryRaw, sleepRaw, workoutRaw } from "./helpers.js";

const NOW = Date.parse("2026-12-14T20:00:00Z"); // Dec 14, 12:00 PST
const LA = "America/Los_Angeles";

async function ctx(routes: Parameters<typeof makeClient>[0]) {
  const made = await makeClient(routes);
  const context: ToolContext = { client: made.client, timezone: LA, now: () => NOW };
  const run = (name: string, args: unknown = {}) => tools.find((t) => t.name === name)!.handler(args, context) as Promise<any>;
  return { ...made, run };
}

describe("tools", () => {
  it("registers the expected tool set with agent-oriented descriptions", () => {
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "daily_summary", "get_body_measurements", "get_latest_recovery", "get_latest_sleep", "get_profile",
      "get_recovery_range", "get_sleep_range", "get_strain_range", "get_workouts_range",
    ]);
    for (const t of tools) expect(t.description.length).toBeGreaterThan(60);
  });

  it("get_profile and get_body_measurements shape their output", async () => {
    const { run } = await ctx({
      "/developer/v2/user/profile/basic": () => json({ user_id: 9, email: "a@b.c", first_name: "Ada", last_name: "L" }),
      "/developer/v2/user/measurement/body": () => json({ height_meter: 1.78, weight_kilogram: 80, max_heart_rate: 190 }),
    });
    expect(await run("get_profile")).toEqual({ user_id: 9, first_name: "Ada", last_name: "L", email: "a@b.c" });
    const body = await run("get_body_measurements");
    expect(body.height_feet_inches).toBe("5'10\"");
    expect(body.weight_pounds).toBeCloseTo(176.4, 1);
    expect(body.max_heart_rate_bpm).toBe(190);
  });

  it("get_latest_recovery returns bands, rounded values and local dates", async () => {
    const { run, calls } = await ctx({ "/developer/v2/recovery": () => json({ records: [recoveryRaw()], next_token: null }) });
    const r = await run("get_latest_recovery");
    expect(calls[0].url.searchParams.get("limit")).toBe("1");
    expect(r).toMatchObject({
      date: "2026-12-13",
      recovery_score_percent: 72,
      recovery_band: "green",
      hrv_rmssd_ms: 78.5,
      resting_heart_rate_bpm: 52,
      spo2_percent: 96.4,
    });
    expect(r.recorded_at).toBe("2026-12-13T07:05:00-08:00");
  });

  it("get_recovery_range sends a UTC window for the local days and filters by local date", async () => {
    const { run, calls } = await ctx({
      "/developer/v2/activity/sleep": () => json({ records: [sleepRaw()], next_token: null }),
      "/developer/v2/recovery": () =>
        json({ records: [recoveryRaw(), recoveryRaw({ sleep_id: "old", created_at: "2026-11-01T15:00:00.000Z" })], next_token: null }),
    });
    const out = await run("get_recovery_range", { start_date: "2026-12-12", end_date: "2026-12-14" });
    expect(out.count).toBe(1);
    expect(out.recoveries[0].date).toBe("2026-12-13");
    expect(out.range).toEqual({ start_date: "2026-12-12", end_date: "2026-12-14" });
    const recoveries = calls.find((c) => c.url.pathname.endsWith("/recovery"))!;
    expect(recoveries.url.searchParams.get("end")).toBe("2026-12-17T08:00:00.000Z");
  });

  it("get_latest_sleep prefers the main sleep over a newer nap and computes totals", async () => {
    const { run } = await ctx({
      "/developer/v2/activity/sleep": () => json({ records: [sleepRaw({ id: "nap", nap: true }), sleepRaw()], next_token: null }),
    });
    const s = await run("get_latest_sleep");
    expect(s.id).toBe("sleep-1");
    expect(s.date).toBe("2026-12-13");
    expect(s.start).toBe("2026-12-12T23:10:00-08:00");
    expect(s.total_sleep_hours).toBe(7.33); // light + deep + REM, excludes awake
    expect(s.time_in_bed_hours).toBe(7.83);
    expect(s.stages_minutes).toEqual({ awake: 30, light: 210, deep_slow_wave: 105, rem: 125 });
    expect(s.sleep_needed_hours).toBe(7.75);
  });

  it("get_sleep_range handles multiple pages", async () => {
    let n = 0;
    const { run } = await ctx({
      "/developer/v2/activity/sleep": () => {
        n++;
        return n === 1
          ? json({ records: [sleepRaw({ id: "a" })], next_token: "p2" })
          : json({ records: [sleepRaw({ id: "b", end: "2026-12-12T15:00:00.000Z", start: "2026-12-12T07:00:00.000Z" })], next_token: null });
      },
    });
    const out = await run("get_sleep_range", { start_date: "2026-12-12", end_date: "2026-12-13" });
    expect(out.sleeps.map((s: any) => s.id)).toEqual(["a", "b"]);
  });

  it("get_strain_range labels cycles by wake-up day and flags the one in progress", async () => {
    const { run } = await ctx({
      "/developer/v2/cycle": () =>
        json({ records: [cycleRaw({ id: 501, start: "2026-12-14T07:30:00.000Z", end: null, step_count: null, score: { strain: 4.2, kilojoule: 4184, average_heart_rate: 60, max_heart_rate: 100 } }), cycleRaw()], next_token: null }),
    });
    const out = await run("get_strain_range", { start_date: "2026-12-13", end_date: "2026-12-14" });
    expect(out.cycles).toHaveLength(2);
    expect(out.cycles[0]).toMatchObject({ date: "2026-12-14", in_progress: true, day_strain: 4.2, strain_band: "light", calories_kcal: 1000 });
    expect(out.cycles[1]).toMatchObject({ date: "2026-12-13", day_strain: 12.5, strain_band: "moderate", in_progress: false });
    expect(out.cycles.map((c: any) => c.step_count)).toEqual([null, 8432]);
  });

  it("get_workouts_range returns durations, zones and calories", async () => {
    const { run } = await ctx({ "/developer/v2/activity/workout": () => json({ records: [workoutRaw()], next_token: null }) });
    const out = await run("get_workouts_range", { start_date: "2026-12-13", end_date: "2026-12-13" });
    expect(out.workouts[0]).toMatchObject({ sport: "weightlifting", duration_minutes: 60, strain: 8.2, calories_kcal: 359, date: "2026-12-13" });
    expect(out.workouts[0].heart_rate_zone_minutes.zone_5).toBe(5);
  });

  it("get_workouts_range filters by the date in the offset the workout was recorded in", async () => {
    // 18:00Z on the 14th is already the 15th in Tokyo; 16:00Z on the 13th is already the 14th there.
    const { run } = await ctx({
      "/developer/v2/activity/workout": () =>
        json({
          records: [
            workoutRaw({ id: "next-day", start: "2026-12-14T18:00:00.000Z", end: "2026-12-14T19:00:00.000Z", timezone_offset: "+09:00" }),
            workoutRaw({ id: "that-day", start: "2026-12-13T16:00:00.000Z", end: "2026-12-13T17:00:00.000Z", timezone_offset: "+09:00" }),
          ],
          next_token: null,
        }),
    });
    const out = await run("get_workouts_range", { start_date: "2026-12-14", end_date: "2026-12-14" });
    expect(out.workouts.map((w: any) => w.id)).toEqual(["that-day"]);
  });

  it("does not count records outside the range against max_records", async () => {
    let n = 0;
    const { run } = await ctx({
      "/developer/v2/activity/workout": () =>
        ++n === 1
          ? json({ records: [workoutRaw({ id: "after", start: "2026-12-14T18:00:00.000Z" }), workoutRaw({ id: "in" })], next_token: "p2" })
          : json({ records: [workoutRaw({ id: "before", start: "2026-12-12T18:00:00.000Z" })], next_token: null }),
    });
    const out = await run("get_workouts_range", { start_date: "2026-12-13", end_date: "2026-12-13", max_records: 1 });
    expect(out.workouts.map((w: any) => w.id)).toEqual(["in"]);
    expect(out.truncated).toBe(false);
  });

  const tokyo = sleepRaw({ start: "2026-12-13T14:00:00.000Z", end: "2026-12-13T22:00:00.000Z", timezone_offset: "+09:00" });
  const tokyoRecovery = recoveryRaw({ created_at: "2026-12-13T22:30:00.000Z" });

  it("dates a recovery like the sleep it came from", async () => {
    const { run } = await ctx({
      "/developer/v2/activity/sleep": () => json({ records: [tokyo], next_token: null }),
      "/developer/v2/activity/sleep/sleep-1": () => json(tokyo),
      "/developer/v2/recovery": () => json({ records: [tokyoRecovery], next_token: null }),
    });
    const range = { start_date: "2026-12-14", end_date: "2026-12-14" };
    expect((await run("get_sleep_range", range)).sleeps[0].date).toBe("2026-12-14");
    expect((await run("get_recovery_range", range)).recoveries[0].date).toBe("2026-12-14");
    expect((await run("get_latest_recovery")).date).toBe("2026-12-14");
  });

  it("still returns recoveries when the sign-in has no sleep permission", async () => {
    const { client } = await makeClient(
      { "/developer/v2/recovery": () => json({ records: [recoveryRaw()], next_token: null }) },
      { tokens: { scope: "offline read:recovery" } },
    );
    const context: ToolContext = { client, timezone: LA, now: () => NOW };
    for (const name of ["get_latest_recovery", "get_recovery_range"]) {
      const out = (await tools.find((t) => t.name === name)!.handler({}, context)) as any;
      expect((out.recoveries?.[0] ?? out).date).toBe("2026-12-13");
    }
  });

  it("rejects a bad range with a friendly message", async () => {
    const { run } = await ctx({});
    await expect(run("get_sleep_range", { start_date: "2026-12-14", end_date: "2026-12-01" })).rejects.toThrow(/after end_date/);
  });

  it("daily_summary combines sleep, recovery, strain and workouts for one day", async () => {
    const { run, calls } = await ctx({
      "/developer/v2/activity/sleep": () => json({ records: [sleepRaw(), sleepRaw({ id: "old", cycle_id: 400, end: "2026-12-12T15:00:00.000Z", start: "2026-12-12T07:00:00.000Z" })], next_token: null }),
      "/developer/v2/cycle/500": () => json(cycleRaw()),
      "/developer/v2/cycle/500/recovery": () => json(recoveryRaw()),
      "/developer/v2/activity/workout": () => json({ records: [workoutRaw()], next_token: null }),
    });
    const d = await run("daily_summary", { date: "2026-12-13" });
    expect(d.found).toBe(true);
    expect(d.recovery.recovery_band).toBe("green");
    expect(d.sleep.id).toBe("sleep-1");
    expect(d.strain.day_strain).toBe(12.5);
    expect(d.workouts).toHaveLength(1);
    const wk = calls.find((c) => c.url.pathname.endsWith("/workout"))!;
    expect(wk.url.searchParams.get("start")).toBe("2026-12-13T07:10:00.000Z");
  });

  it("daily_summary defaults to today and tolerates an unscored recovery (404)", async () => {
    const { run } = await ctx({
      "/developer/v2/activity/sleep": () =>
        json({ records: [sleepRaw({ id: "today", cycle_id: 501, start: "2026-12-14T07:00:00.000Z", end: "2026-12-14T15:00:00.000Z" })], next_token: null }),
      "/developer/v2/cycle/501": () => json(cycleRaw({ id: 501, start: "2026-12-14T07:00:00.000Z", end: null })),
      "/developer/v2/cycle/501/recovery": () => json({}, 404),
      "/developer/v2/activity/workout": () => json({ records: [], next_token: null }),
    });
    const d = await run("daily_summary");
    expect(d.date).toBe("2026-12-14");
    expect(d.recovery).toBeNull();
    expect(d.strain.in_progress).toBe(true);
  });

  it("daily_summary says plainly when a day has no sleep data", async () => {
    const { run } = await ctx({ "/developer/v2/activity/sleep": () => json({ records: [], next_token: null }) });
    const d = await run("daily_summary", { date: "2026-12-10" });
    expect(d.found).toBe(false);
    expect(d.message).toMatch(/No main sleep/);
  });
});
