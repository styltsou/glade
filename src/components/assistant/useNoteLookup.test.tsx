import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (p: string) => p }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

import { useStore } from "@/store";
import { useNoteLookup } from "./useNoteLookup";

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
afterEach(async () => { await act(async () => root.unmount()); host.replaceChildren(); vi.unstubAllGlobals(); });

function Probe({ paths }: { paths: string[] }) {
  const lookup = useNoteLookup();
  return <>{paths.map((path) => <p key={path} data-path={path}>{lookup(path).exists ? "here" : "gone"}</p>)}</>;
}

it("calls a note gone only when disk says so, not because the sidebar leaves its folder out", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useStore.setState({
    target: { kind: "folder", path: "/notes" }, isVaultLoaded: true,
    entries: [{ id: "visible.md", name: "visible", path: "visible.md", is_dir: false, children: [], modified: null, created_at: null, tags: [] }],
  });
  // A hidden folder's note still exists; the deleted note does not.
  invoke.mockImplementation(async (cmd: string, args: { paths: string[] }) => cmd === "paths_exist" ? args.paths.map((p) => p !== "deleted.md") : []);
  root = createRoot(host);
  await act(async () => root.render(<Probe paths={["visible.md", ".drafts/idea.md", "deleted.md"]} />));
  await act(async () => {});
  const state = (path: string) => host.querySelector(`[data-path="${path}"]`)!.textContent;
  expect(state("visible.md")).toBe("here");
  expect(state(".drafts/idea.md")).toBe("here");
  expect(state("deleted.md")).toBe("gone");
  // Listed notes never reach disk; the two unlisted ones are asked about once, together.
  expect(invoke.mock.calls.filter(([cmd]) => cmd === "paths_exist")).toEqual([["paths_exist", { paths: [".drafts/idea.md", "deleted.md"] }]]);
});

it("keeps the last confirmed missing state while a refresh is pending, then recognizes a restore", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useStore.setState({ target: { kind: "folder", path: "/stable-lookup" }, isVaultLoaded: true, entries: [], filesVersion: 100 });
  invoke.mockResolvedValue([false]);
  root = createRoot(host);
  await act(async () => root.render(<Probe paths={["gone.md"]} />));
  expect(host.textContent).toBe("gone");
  let finish!: (found: boolean[]) => void;
  invoke.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await act(async () => useStore.setState({ filesVersion: 101 }));
  expect(host.textContent).toBe("gone");
  await act(async () => finish([true]));
  expect(host.textContent).toBe("here");
});

it("refreshes every consumer of a shared lookup without duplicate disk checks", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useStore.setState({ target: { kind: "folder", path: "/shared-lookup" }, isVaultLoaded: true, entries: [], filesVersion: 200 });
  invoke.mockClear();
  let finish!: (found: boolean[]) => void;
  invoke.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  root = createRoot(host);
  await act(async () => root.render(<><Probe paths={["gone.md"]} /><Probe paths={["gone.md"]} /></>));
  expect(invoke).toHaveBeenCalledOnce();
  await act(async () => finish([false]));
  expect([...host.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["gone", "gone"]);
});
