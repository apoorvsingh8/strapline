import { InputError } from "./errors.js";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

export function isValidDateString(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Offset (in ms) of a time zone from UTC at the given instant. */
export function tzOffsetMs(tz: string, instant: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** The local calendar date (YYYY-MM-DD) of an instant in a zone. */
export function localDate(instant: number | string | Date, tz: string): string {
  const ms = instant instanceof Date ? instant.getTime() : typeof instant === "number" ? instant : Date.parse(instant);
  return new Date(ms + tzOffsetMs(tz, ms)).toISOString().slice(0, 10);
}

/** The instant (epoch ms) at which a local calendar date begins in a zone. */
export function dayStart(date: string, tz: string): number {
  if (!isValidDateString(date)) throw new InputError("Dates must look like YYYY-MM-DD, got \"" + date + "\".");
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - tzOffsetMs(tz, guess);
  t = guess - tzOffsetMs(tz, t); // re-check across a DST boundary
  return t;
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  const p = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((p(b) - p(a)) / DAY_MS);
}

function pad(n: number): string {
  return String(Math.abs(n)).padStart(2, "0");
}

function offsetLabel(offsetMs: number): string {
  const sign = offsetMs < 0 ? "-" : "+";
  const mins = Math.round(Math.abs(offsetMs) / 60_000);
  return sign + pad(Math.floor(mins / 60)) + ":" + pad(mins % 60);
}

/** Local ISO string without milliseconds, e.g. 2026-12-14T07:12:00-08:00. */
export function formatInZone(instant: string | number, tz: string): string {
  const ms = typeof instant === "number" ? instant : Date.parse(instant);
  const off = tzOffsetMs(tz, ms);
  return new Date(ms + off).toISOString().slice(0, 19) + offsetLabel(off);
}

/** Same, but using a WHOOP timezone_offset such as "-08:00" so each record reads in the zone it was recorded in. */
export function formatWithOffset(instant: string, offset: string | undefined, fallbackTz: string): string {
  const m = offset ? /^([+-])(\d{2}):?(\d{2})$/.exec(offset) : null;
  if (!m) return formatInZone(instant, fallbackTz);
  const off = (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60_000;
  return new Date(Date.parse(instant) + off).toISOString().slice(0, 19) + offsetLabel(off);
}

export interface DateRange {
  startDate: string;
  endDate: string;
  /** Inclusive start instant of startDate in the user's zone. */
  startMs: number;
  /** Exclusive end: the start of the day after endDate. */
  endMs: number;
}

export const MAX_RANGE_DAYS = 120;

export function resolveRange(
  input: { start_date?: string; end_date?: string },
  tz: string,
  now = Date.now(),
  defaultDays = 7,
): DateRange {
  const today = localDate(now, tz);
  const endDate = input.end_date ?? today;
  const startDate = input.start_date ?? addDays(endDate, -(defaultDays - 1));
  for (const d of [startDate, endDate]) {
    if (!isValidDateString(d)) throw new InputError("Dates must look like YYYY-MM-DD, got \"" + d + "\".");
  }
  if (startDate > endDate) throw new InputError("start_date (" + startDate + ") is after end_date (" + endDate + ").");
  if (daysBetween(startDate, endDate) + 1 > MAX_RANGE_DAYS) {
    throw new InputError("That range is longer than " + MAX_RANGE_DAYS + " days. Ask for a shorter window, or split it into several calls.");
  }
  return { startDate, endDate, startMs: dayStart(startDate, tz), endMs: dayStart(addDays(endDate, 1), tz) };
}
