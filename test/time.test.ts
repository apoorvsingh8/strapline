import { describe, expect, it } from "vitest";
import { addDays, dayStart, formatInZone, formatWithOffset, isValidDateString, localDate, resolveRange } from "../src/time.js";
import { InputError } from "../src/errors.js";

const LA = "America/Los_Angeles";

describe("time helpers", () => {
  it("validates calendar dates", () => {
    expect(isValidDateString("2026-12-14")).toBe(true);
    expect(isValidDateString("2026-02-30")).toBe(false);
    expect(isValidDateString("12/14/2026")).toBe(false);
  });

  it("finds the start of a local day, including across DST", () => {
    expect(new Date(dayStart("2026-12-14", LA)).toISOString()).toBe("2026-12-14T08:00:00.000Z");
    expect(new Date(dayStart("2026-07-01", LA)).toISOString()).toBe("2026-07-01T07:00:00.000Z");
    // Spring forward on 2026-03-08: that local day is 23 hours long.
    const len = dayStart("2026-03-09", LA) - dayStart("2026-03-08", LA);
    expect(len).toBe(23 * 3_600_000);
  });

  it("converts instants to local dates and ISO strings", () => {
    expect(localDate("2026-12-14T03:00:00Z", LA)).toBe("2026-12-13");
    expect(formatInZone("2026-12-14T15:30:00Z", LA)).toBe("2026-12-14T07:30:00-08:00");
    expect(formatWithOffset("2026-12-14T15:30:00Z", "+05:30", LA)).toBe("2026-12-14T21:00:00+05:30");
    expect(formatWithOffset("2026-12-14T15:30:00Z", undefined, LA)).toBe("2026-12-14T07:30:00-08:00");
  });

  it("does date arithmetic", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("resolves default and explicit ranges", () => {
    const now = Date.parse("2026-12-14T20:00:00Z");
    const r = resolveRange({}, LA, now);
    expect(r.startDate).toBe("2026-12-08");
    expect(r.endDate).toBe("2026-12-14");
    expect(r.endMs - r.startMs).toBe(7 * 86_400_000);
    expect(resolveRange({ start_date: "2026-12-01", end_date: "2026-12-03" }, LA, now).startDate).toBe("2026-12-01");
  });

  it("rejects bad ranges with friendly errors", () => {
    expect(() => resolveRange({ start_date: "2026-12-10", end_date: "2026-12-01" }, LA)).toThrow(InputError);
    expect(() => resolveRange({ start_date: "2026-01-01", end_date: "2026-12-01" }, LA)).toThrow(/longer than/);
    expect(() => resolveRange({ start_date: "nope" }, LA)).toThrow(/YYYY-MM-DD/);
  });
});
