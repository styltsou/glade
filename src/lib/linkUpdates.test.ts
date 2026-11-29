import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), confirm: vi.fn(), error: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/components/ConfirmDialog", () => ({ confirmDialog: mocks.confirm }));
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));

const { offerLinkUpdates } = await import("./linkUpdates");
const run = vi.fn(async (update: () => Promise<void>) => update());

beforeEach(() => {
  mocks.invoke.mockReset(); mocks.confirm.mockReset(); mocks.error.mockReset(); run.mockClear();
});

it("does nothing when the path did not change or nothing links to it", async () => {
  expect(await offerLinkUpdates("a.md", "a.md", run)).toBe(false);
  expect(mocks.invoke).not.toHaveBeenCalled();
  mocks.invoke.mockResolvedValueOnce({ links: 0, files: 0 });
  expect(await offerLinkUpdates("a.md", "b.md", run)).toBe(false);
  expect(mocks.confirm).not.toHaveBeenCalled();
});

it("asks with counts, then applies the update through the editor-aware runner", async () => {
  mocks.invoke.mockResolvedValueOnce({ links: 3, files: 1 }).mockResolvedValueOnce(undefined);
  mocks.confirm.mockResolvedValueOnce(true);
  expect(await offerLinkUpdates("a.md", "docs/a.md", run)).toBe(true);
  expect(mocks.confirm.mock.calls[0][0].message).toBe("Update 3 links in 1 note to the new location?");
  expect(run).toHaveBeenCalledOnce();
  expect(mocks.invoke).toHaveBeenLastCalledWith("apply_link_updates", { from: "a.md", to: "docs/a.md" });
});

it("leaves links alone when declined", async () => {
  mocks.invoke.mockResolvedValueOnce({ links: 1, files: 1 });
  mocks.confirm.mockResolvedValueOnce(false);
  expect(await offerLinkUpdates("a.md", "b.md", run)).toBe(false);
  expect(run).not.toHaveBeenCalled();
});

it("updates without asking when confirmation is off", async () => {
  mocks.invoke.mockResolvedValueOnce({ links: 2, files: 2 }).mockResolvedValueOnce(undefined);
  expect(await offerLinkUpdates("a.md", "b.md", run, false)).toBe(true);
  expect(mocks.confirm).not.toHaveBeenCalled();
});

it("returns false quietly if the preview fails, and reports a failed update", async () => {
  mocks.invoke.mockRejectedValueOnce("index busy");
  expect(await offerLinkUpdates("a.md", "b.md", run)).toBe(false);
  expect(mocks.error).not.toHaveBeenCalled();
  mocks.invoke.mockResolvedValueOnce({ links: 1, files: 1 }).mockRejectedValueOnce("disk full");
  expect(await offerLinkUpdates("a.md", "b.md", run, false)).toBe(false);
  expect(mocks.error).toHaveBeenCalledWith("Couldn't update the links", { description: "disk full" });
});
