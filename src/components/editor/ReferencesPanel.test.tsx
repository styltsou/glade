import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import { useNoteLinks } from "./ReferencesPanel";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const initial = useStore.getState();
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;

function Links() {
  const links = useNoteLinks("a.md", "unchanged timestamp");
  return <div>{JSON.stringify(links)}</div>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useStore.setState({ ...initial, target: { kind: "folder", path: "/notes" } }, true);
  invoke.mockReset();
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useStore.setState(initial, true);
});

it("refreshes backlink and target titles when another note changes", async () => {
  invoke.mockResolvedValue([{ path: "b.md", title: "Old title" }]);
  await act(async () => root.render(<Links />));
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(host.textContent).toContain("Old title");
  invoke.mockResolvedValue([{ path: "b.md", title: "New title" }]);
  await act(async () => useStore.setState((s) => ({ filesVersion: s.filesVersion + 1 })));
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(host.textContent).toContain("New title");
  expect(host.textContent).not.toContain("Old title");
  expect(invoke).toHaveBeenCalledWith("get_backlinks", { path: "a.md" });
  expect(invoke).toHaveBeenCalledWith("get_outgoing_links", { path: "a.md" });
});

it("shows a new backlink after Glade saves a link in another note, without a folder refresh", async () => {
  invoke.mockResolvedValue([]);
  await act(async () => root.render(<Links />));
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  invoke.mockResolvedValue([{ path: "b.md", title: "Links here now" }]);
  // Glade's own save: the watcher stays quiet, so only savedVersion moves.
  await act(async () => useStore.setState((s) => ({ savedVersion: s.savedVersion + 1 })));
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(host.textContent).toContain("Links here now");
});
