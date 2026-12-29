import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatRelativeDate } from "./dates";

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
});
