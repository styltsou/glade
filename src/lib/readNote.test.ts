import { expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { readNote } from "./readNote";

it("shares concurrent reads and fetches again after completion", async () => {
  let finish!: (value: unknown) => void;
  invoke.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const first = readNote("a.md", "folder:/notes", 1);
  expect(readNote("a.md", "folder:/notes", 1)).toBe(first);
  expect(invoke).toHaveBeenCalledTimes(1);
  finish({ path: "a.md" });
  await first;
  invoke.mockResolvedValueOnce({ path: "a.md" });
  await readNote("a.md", "folder:/notes", 1);
  expect(invoke).toHaveBeenCalledTimes(2);
});
