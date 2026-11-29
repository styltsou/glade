import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatRelativeDate, formatShortDate } from "./dates";

const now = new Date("2026-11-29T12:00:00");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const minute = 60_000, hour = 60 * minute, day = 24 * hour;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => vi.useRealTimers());

describe("relative dates", () => {
  it("steps from just now through minutes, hours and days to a calendar date", () => {
    expect(formatRelativeDate(ago(30_000))).toBe("just now");
    expect(formatRelativeDate(ago(5 * minute))).toBe("5m ago");
    expect(formatRelativeDate(ago(59 * minute))).toBe("59m ago");
    expect(formatRelativeDate(ago(3 * hour))).toBe("3h ago");
    expect(formatRelativeDate(ago(6 * day))).toBe("6d ago");
    expect(formatRelativeDate(ago(10 * day))).toBe("Nov 19");
  });

  it("uses Today and Yesterday for short dates", () => {
    expect(formatShortDate(ago(2 * hour))).toBe("Today");
    expect(formatShortDate(ago(day + hour))).toBe("Yesterday");
    expect(formatShortDate(ago(3 * day))).toBe("3d ago");
    expect(formatShortDate(ago(8 * day))).toBe("Nov 21");
  });
});
