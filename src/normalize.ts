import { formatWithOffset, localDate } from "./time.js";

// ---- Raw WHOOP v2 shapes (only the fields Strapline reads) ----
export interface RawRecovery {
  cycle_id: number;
  sleep_id: string;
  created_at: string;
  score_state: string;
  score?: {
    user_calibrating?: boolean;
    recovery_score: number;
    resting_heart_rate: number;
    hrv_rmssd_milli: number;
    spo2_percentage?: number;
    skin_temp_celsius?: number;
  };
}
export interface RawSleep {
  id: string;
  cycle_id: number;
  start: string;
  end: string;
  timezone_offset?: string;
  nap: boolean;
  score_state: string;
  score?: {
    stage_summary: {
      total_in_bed_time_milli: number;
      total_awake_time_milli: number;
      total_light_sleep_time_milli: number;
      total_slow_wave_sleep_time_milli: number;
      total_rem_sleep_time_milli: number;
      sleep_cycle_count: number;
      disturbance_count: number;
    };
    sleep_needed?: {
      baseline_milli: number;
      need_from_sleep_debt_milli: number;
      need_from_recent_strain_milli: number;
      need_from_recent_nap_milli: number;
    };
    respiratory_rate?: number;
    sleep_performance_percentage?: number;
    sleep_consistency_percentage?: number;
    sleep_efficiency_percentage?: number;
  };
}
export interface RawCycle {
  id: number;
  start: string;
  end?: string | null;
  timezone_offset?: string;
  score_state: string;
  score?: { strain: number; kilojoule: number; average_heart_rate: number; max_heart_rate: number };
  /** Null when WHOOP has no step data for the cycle. */
  step_count?: number | null;
}
export interface RawWorkout {
  id: string;
  start: string;
  end: string;
  timezone_offset?: string;
  sport_name?: string;
  score_state: string;
  score?: {
    strain: number;
    average_heart_rate: number;
    max_heart_rate: number;
    kilojoule: number;
    percent_recorded?: number;
    distance_meter?: number;
    altitude_gain_meter?: number;
    zone_durations?: Record<string, number>;
  };
}
export interface RawProfile {
  user_id: number;
  email: string;
  first_name: string;
  last_name: string;
}
export interface RawBody {
  height_meter: number;
  weight_kilogram: number;
  max_heart_rate: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const minutes = (ms: number) => Math.round(ms / 60_000);
const KJ_PER_KCAL = 4.184;

export function recoveryBand(score: number): "green" | "yellow" | "red" {
  return score >= 67 ? "green" : score >= 34 ? "yellow" : "red";
}

export function strainBand(strain: number): "light" | "moderate" | "high" | "all_out" {
  return strain < 10 ? "light" : strain < 14 ? "moderate" : strain < 18 ? "high" : "all_out";
}

/** The sleep a recovery was scored from, as far as dating it needs. */
export type RecoverySleep = Pick<RawSleep, "id" | "end" | "timezone_offset">;

/** A recovery shares its sleep's wake-up date. Without the sleep, fall back to when WHOOP created it. */
export function recoveryDay(r: Pick<RawRecovery, "created_at">, tz: string, sleep?: RecoverySleep): string {
  return sleep ? sleepDay(sleep, tz) : localDate(r.created_at, tz);
}

export function shapeRecovery(r: RawRecovery, tz: string, sleep?: RecoverySleep) {
  const s = r.score;
  return {
    date: recoveryDay(r, tz, sleep),
    recorded_at: formatWithOffset(r.created_at, sleep?.timezone_offset, tz),
    cycle_id: r.cycle_id,
    sleep_id: r.sleep_id,
    score_state: r.score_state,
    recovery_score_percent: s ? s.recovery_score : null,
    recovery_band: s ? recoveryBand(s.recovery_score) : null,
    hrv_rmssd_ms: s ? r1(s.hrv_rmssd_milli) : null,
    resting_heart_rate_bpm: s ? s.resting_heart_rate : null,
    spo2_percent: s?.spo2_percentage !== undefined ? r1(s.spo2_percentage) : null,
    skin_temp_celsius: s?.skin_temp_celsius !== undefined ? r1(s.skin_temp_celsius) : null,
    still_calibrating: s?.user_calibrating ?? false,
  };
}

export function shapeSleep(s: RawSleep, tz: string) {
  const sc = s.score;
  const st = sc?.stage_summary;
  const asleep = st ? st.total_light_sleep_time_milli + st.total_slow_wave_sleep_time_milli + st.total_rem_sleep_time_milli : null;
  const need = sc?.sleep_needed;
  return {
    date: sleepDay(s, tz),
    id: s.id,
    cycle_id: s.cycle_id,
    is_nap: s.nap,
    start: formatWithOffset(s.start, s.timezone_offset, tz),
    end: formatWithOffset(s.end, s.timezone_offset, tz),
    score_state: s.score_state,
    time_in_bed_hours: st ? r2(st.total_in_bed_time_milli / 3_600_000) : null,
    total_sleep_hours: asleep !== null ? r2(asleep / 3_600_000) : null,
    stages_minutes: st
      ? {
          awake: minutes(st.total_awake_time_milli),
          light: minutes(st.total_light_sleep_time_milli),
          deep_slow_wave: minutes(st.total_slow_wave_sleep_time_milli),
          rem: minutes(st.total_rem_sleep_time_milli),
        }
      : null,
    disturbance_count: st?.disturbance_count ?? null,
    sleep_cycle_count: st?.sleep_cycle_count ?? null,
    respiratory_rate_bpm: sc?.respiratory_rate !== undefined ? r1(sc.respiratory_rate) : null,
    sleep_performance_percent: sc?.sleep_performance_percentage ?? null,
    sleep_consistency_percent: sc?.sleep_consistency_percentage ?? null,
    sleep_efficiency_percent: sc?.sleep_efficiency_percentage !== undefined ? r1(sc.sleep_efficiency_percentage) : null,
    sleep_needed_hours: need
      ? r2((need.baseline_milli + need.need_from_sleep_debt_milli + need.need_from_recent_strain_milli + need.need_from_recent_nap_milli) / 3_600_000)
      : null,
  };
}

/** A sleep belongs to the local date on which the person woke up. */
export function sleepDay(s: Pick<RawSleep, "end" | "timezone_offset">, tz: string): string {
  return formatWithOffset(s.end, s.timezone_offset, tz).slice(0, 10);
}

/**
 * A WHOOP cycle starts when you fall asleep and ends the next time you do, so it is labelled with the
 * date you woke up into (start + 12 hours handles both pre- and post-midnight bedtimes).
 */
export function cycleDay(c: Pick<RawCycle, "start" | "timezone_offset">, tz: string): string {
  return formatWithOffset(new Date(Date.parse(c.start) + 12 * 3_600_000).toISOString(), c.timezone_offset, tz).slice(0, 10);
}

export function shapeCycle(c: RawCycle, tz: string) {
  const s = c.score;
  return {
    date: cycleDay(c, tz),
    cycle_id: c.id,
    start: formatWithOffset(c.start, c.timezone_offset, tz),
    end: c.end ? formatWithOffset(c.end, c.timezone_offset, tz) : null,
    in_progress: !c.end,
    score_state: c.score_state,
    day_strain: s ? r1(s.strain) : null,
    strain_band: s ? strainBand(s.strain) : null,
    calories_kcal: s ? Math.round(s.kilojoule / KJ_PER_KCAL) : null,
    average_heart_rate_bpm: s?.average_heart_rate ?? null,
    max_heart_rate_bpm: s?.max_heart_rate ?? null,
    step_count: c.step_count ?? null,
  };
}

/** A workout belongs to the local date on which it started. */
export function workoutDay(w: Pick<RawWorkout, "start" | "timezone_offset">, tz: string): string {
  return formatWithOffset(w.start, w.timezone_offset, tz).slice(0, 10);
}

export function shapeWorkout(w: RawWorkout, tz: string) {
  const s = w.score;
  const z = s?.zone_durations;
  return {
    date: workoutDay(w, tz),
    id: w.id,
    sport: w.sport_name ?? "unknown",
    start: formatWithOffset(w.start, w.timezone_offset, tz),
    end: formatWithOffset(w.end, w.timezone_offset, tz),
    duration_minutes: minutes(Date.parse(w.end) - Date.parse(w.start)),
    score_state: w.score_state,
    strain: s ? r1(s.strain) : null,
    average_heart_rate_bpm: s?.average_heart_rate ?? null,
    max_heart_rate_bpm: s?.max_heart_rate ?? null,
    calories_kcal: s ? Math.round(s.kilojoule / KJ_PER_KCAL) : null,
    distance_km: s?.distance_meter !== undefined ? r2(s.distance_meter / 1000) : null,
    altitude_gain_m: s?.altitude_gain_meter !== undefined ? Math.round(s.altitude_gain_meter) : null,
    percent_recorded: s?.percent_recorded ?? null,
    heart_rate_zone_minutes: z
      ? {
          zone_0: minutes(z.zone_zero_milli ?? 0),
          zone_1: minutes(z.zone_one_milli ?? 0),
          zone_2: minutes(z.zone_two_milli ?? 0),
          zone_3: minutes(z.zone_three_milli ?? 0),
          zone_4: minutes(z.zone_four_milli ?? 0),
          zone_5: minutes(z.zone_five_milli ?? 0),
        }
      : null,
  };
}

export function shapeProfile(p: RawProfile) {
  return { user_id: p.user_id, first_name: p.first_name, last_name: p.last_name, email: p.email };
}

export function shapeBody(b: RawBody) {
  return {
    height_meters: r2(b.height_meter),
    height_feet_inches: (() => {
      const totalIn = Math.round(b.height_meter / 0.0254);
      return Math.floor(totalIn / 12) + "'" + (totalIn % 12) + '"';
    })(),
    weight_kilograms: r1(b.weight_kilogram),
    weight_pounds: r1(b.weight_kilogram * 2.20462),
    max_heart_rate_bpm: b.max_heart_rate,
  };
}

