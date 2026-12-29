import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import { ReferencesPanel, useNoteLinks } from "./ReferencesPanel";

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

it("switches between backlinks and outgoing links in tabs", async () => {
  useStore.setState({ referencesWidth: 248, setReferencesWidth: vi.fn() });
  await act(async () => root.render(<ReferencesPanel
    links={{ referencedIn: [{ path: "b.md", title: "Backlink title" }], linksTo: [{ path: "c.md", title: "Outgoing title" }] }}
    onClose={vi.fn()}
  />));
  const tabs = [...host.querySelectorAll<HTMLElement>('[role="tab"]')];
  expect(tabs.map((tab) => tab.textContent)).toEqual(["Backlinks", "Links to"]);
  expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  expect(host.textContent).toContain("Backlink title");
  await act(async () => { tabs[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })); });
  expect(tabs[1].getAttribute("aria-selected")).toBe("true");
  expect(host.textContent).toContain("Outgoing title");
});

it("shows a single title with no tabs when only one direction exists", async () => {
  useStore.setState({ referencesWidth: 248, setReferencesWidth: vi.fn() });
  await act(async () => root.render(<ReferencesPanel
    links={{ referencedIn: [], linksTo: [{ path: "c.md", title: "Outgoing title" }] }}
    onClose={vi.fn()}
  />));
  expect(host.querySelector('[role="tablist"]')).toBeNull();
  expect(host.textContent).toContain("Links to");
  expect(host.textContent).toContain("Outgoing title");
  await act(async () => root.render(<ReferencesPanel
    links={{ referencedIn: [{ path: "b.md", title: "Backlink title" }], linksTo: [] }}
    onClose={vi.fn()}
  />));
  expect(host.querySelector('[role="tablist"]')).toBeNull();
  expect(host.textContent).toContain("Backlinks");
  expect(host.textContent).toContain("Backlink title");
});
