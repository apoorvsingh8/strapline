import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WhoopClient } from "../src/client.js";
import { saveTokens, type TokenSet } from "../src/tokens.js";
import type { StraplineConfig } from "../src/config.js";

export const CONFIG: StraplineConfig = { clientId: "cid", clientSecret: "csecret", redirectUri: "http://localhost:8787/callback" };

export async function tempEnv(tokens?: Partial<TokenSet> | null): Promise<NodeJS.ProcessEnv> {
  const dir = await mkdtemp(join(tmpdir(), "strapline-test-"));
  const env = { STRAPLINE_HOME: dir } as NodeJS.ProcessEnv;
  if (tokens !== null) {
    await saveTokens(
      { accessToken: "access-1", refreshToken: "refresh-1", expiresAt: Date.now() + 3_600_000, scope: "offline read:profile read:body_measurement read:recovery read:sleep read:cycles read:workout", ...tokens },
      env,
    );
  }
  return env;
}

export type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>;

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

/** A fetch that routes by URL pathname and records every request. */
export function mockFetch(routes: Record<string, Handler>) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    calls.push({ url, init });
    const handler = routes[url.pathname];
    if (!handler) return json({ error: "no route " + url.pathname }, 404);
    return handler(url, init);
  }) as typeof fetch;
  return { fetch: fn, calls };
}

export async function makeClient(routes: Record<string, Handler>, opts: { tokens?: Partial<TokenSet> | null; now?: () => number } = {}) {
  const env = await tempEnv(opts.tokens);
  const m = mockFetch(routes);
  const sleeps: number[] = [];
  const client = new WhoopClient({ config: CONFIG, fetch: m.fetch, env, now: opts.now, sleep: async (ms) => void sleeps.push(ms) });
  return { client, env, calls: m.calls, sleeps };
}

// ---- Fixtures (WHOOP v2 shapes) ----
export const sleepRaw = (over: Record<string, unknown> = {}) => ({
  id: "sleep-1",
  cycle_id: 500,
  start: "2026-12-13T07:10:00.000Z", // 23:10 PST on Dec 12
  end: "2026-12-13T15:00:00.000Z", // 07:00 PST on Dec 13
  timezone_offset: "-08:00",
  nap: false,
  score_state: "SCORED",
  score: {
    stage_summary: {
      total_in_bed_time_milli: 28_200_000,
      total_awake_time_milli: 1_800_000,
      total_light_sleep_time_milli: 12_600_000,
      total_slow_wave_sleep_time_milli: 6_300_000,
      total_rem_sleep_time_milli: 7_500_000,
      sleep_cycle_count: 4,
      disturbance_count: 9,
    },
    sleep_needed: { baseline_milli: 27_000_000, need_from_sleep_debt_milli: 600_000, need_from_recent_strain_milli: 300_000, need_from_recent_nap_milli: 0 },
    respiratory_rate: 15.2,
    sleep_performance_percentage: 91,
    sleep_consistency_percentage: 80,
    sleep_efficiency_percentage: 93.6,
  },
  ...over,
});

export const recoveryRaw = (over: Record<string, unknown> = {}) => ({
  cycle_id: 500,
  sleep_id: "sleep-1",
  created_at: "2026-12-13T15:05:00.000Z",
  score_state: "SCORED",
  score: { user_calibrating: false, recovery_score: 72, resting_heart_rate: 52, hrv_rmssd_milli: 78.46, spo2_percentage: 96.4, skin_temp_celsius: 33.9 },
  ...over,
});

export const cycleRaw = (over: Record<string, unknown> = {}) => ({
  id: 500,
  start: "2026-12-13T07:10:00.000Z",
  end: "2026-12-14T07:30:00.000Z",
  timezone_offset: "-08:00",
  score_state: "SCORED",
  score: { strain: 12.46, kilojoule: 9000, average_heart_rate: 66, max_heart_rate: 158 },
  step_count: 8432,
  ...over,
});

export const workoutRaw = (over: Record<string, unknown> = {}) => ({
  id: "w-1",
  start: "2026-12-13T18:00:00.000Z",
  end: "2026-12-13T19:00:00.000Z",
  timezone_offset: "-08:00",
  sport_name: "weightlifting",
  score_state: "SCORED",
  score: {
    strain: 8.2, average_heart_rate: 120, max_heart_rate: 160, kilojoule: 1500, percent_recorded: 100,
    zone_durations: { zone_zero_milli: 300_000, zone_one_milli: 600_000, zone_two_milli: 900_000, zone_three_milli: 900_000, zone_four_milli: 600_000, zone_five_milli: 300_000 },
  },
  ...over,
});
