import { expect, it } from "vitest";
import { syncedPart, syncSize } from "@/lib/syncStatus";
import type { SyncFolder } from "@/types";

const folder = (bytes: number, total_bytes: number, state: SyncFolder["state"] = "syncing") =>
  ({ state, progress: { done: 1, total: 4, bytes, total_bytes } }) as SyncFolder;

it("goes by size, or by files when only deletions are left", () => {
  expect(syncedPart(folder(50, 200))).toBe(0.25);
  expect(syncedPart(folder(0, 0))).toBe(0.25);
  expect(syncedPart(folder(1, 2, "synced"))).toBeNull();
  expect(syncedPart({ ...folder(1, 2), progress: null })).toBeNull();
});

it("names both sizes in one unit", () => {
  expect(syncSize(folder(99_400_000, 154_536_000))).toBe("99 of 155 MB");
  expect(syncSize(folder(400_000, 3_200_000))).toBe("0.4 of 3.2 MB");
  expect(syncSize(folder(1_200, 45_000))).toBe("1 of 45 KB");
  expect(syncSize(folder(154_536_000, 2_500_000_000))).toBe("0.2 of 2.5 GB");
  expect(syncSize(folder(0, 0))).toBeNull();
});
