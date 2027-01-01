import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { whenAssistantReady } from "./assistant";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/store", () => ({ useStore: { getState: () => ({ target: null }) } }));

beforeEach(() => { vi.useFakeTimers(); vi.mocked(invoke).mockReset(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

it("loads modes once the session becomes ready, rather than after the first warm call", async () => {
  vi.mocked(invoke).mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
  const ready = vi.fn();
  const stop = whenAssistantReady("codex", ready);
  await vi.advanceTimersByTimeAsync(0);
  expect(ready).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(ready).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(5000);
  expect(invoke).toHaveBeenCalledTimes(3);
  stop();
});

it("ignores a late ready response after the panel closes or the agent changes", async () => {
  let resolve!: (ready: boolean) => void;
  vi.mocked(invoke).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const ready = vi.fn();
  const stop = whenAssistantReady("codex", ready);
  stop();
  resolve(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(ready).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenCalledOnce();
});

it("stops retrying on an error or after the startup deadline", async () => {
  vi.mocked(invoke).mockRejectedValueOnce(new Error("Agent unavailable"));
  const ready = vi.fn();
  whenAssistantReady("codex", ready);
  await vi.advanceTimersByTimeAsync(5000);
  expect(invoke).toHaveBeenCalledOnce();
  vi.mocked(invoke).mockReset().mockResolvedValue(false);
  const stop = whenAssistantReady("codex", ready);
  await vi.advanceTimersByTimeAsync(125_000);
  const calls = vi.mocked(invoke).mock.calls.length;
  await vi.advanceTimersByTimeAsync(5000);
  expect(invoke).toHaveBeenCalledTimes(calls);
  expect(ready).not.toHaveBeenCalled();
  stop();
});
