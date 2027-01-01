import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@tauri-apps/api/core", async (original) => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
let send: (payload: unknown) => void = () => {};
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async (_name: string, handler: (event: { payload: unknown }) => void) => { send = (payload) => handler({ payload }); return () => {}; }) }));

let installed: boolean;
let running: Record<string, unknown>;
let host: HTMLElement;
let root: Root;
let AgentList: typeof import("./AgentList").AgentList;

const progress = (received: number) => ({ stage: "downloading", received: received * 1024 * 1024, total: 100 * 1024 * 1024 });
const event = (fields: object) => act(async () => send({ agent: "opencode", running: true, progress: null, error: null, ...fields }));
// One that is fading out is inert.
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name && !b.closest("[inert]"));
const open = () => act(async () => { root = createRoot(host); root.render(<TooltipProvider><AgentList selected={null} /></TooltipProvider>); });
const close = () => act(async () => root.unmount());

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  installed = false;
  running = {};
  vi.mocked(invoke).mockReset().mockImplementation(async (command) => {
    if (command === "assistant_agents") return [{ id: "opencode", name: "OpenCode", login: "", installed, version: null, auth: "signed-in", account: null, supported: true, runtime: installed ? "/bin/opencode" : null, installable: true, source: null, update: null }];
    if (command === "assistant_running_installs") return running;
    // The backend answers only when the install ends.
    if (command === "assistant_install_agent") return new Promise(() => {});
    return null;
  });
  vi.resetModules(); // each test is a new window
  ({ AgentList } = await import("./AgentList"));
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(async () => { await close(); host.remove(); vi.unstubAllGlobals(); });

it("still shows an install after Settings is closed and opened again", async () => {
  await open();
  await act(async () => button("Install")!.click());
  await event({ progress: progress(20) });
  expect(host.textContent).toContain("Downloading 20 of 100 MB");

  await close();
  await event({ progress: progress(60) });
  await open();
  expect(host.textContent).toContain("Downloading 60 of 100 MB");
  expect(host.querySelector<HTMLElement>(".assistant-agent-progress > span")!.style.width).toBe("60%");
  expect(button("Install")).toBeUndefined();
  await act(async () => button("Cancel")!.click());
  expect(invoke).toHaveBeenCalledWith("assistant_cancel_install", { agent: "opencode" });
  await event({ running: false, error: "Install cancelled" });
  expect(button("Install")).toBeDefined();
  expect(host.querySelector("[role=alert]")).toBeNull();
});

it("shows the result of an install that ended while Settings was closed", async () => {
  await open();
  await act(async () => button("Install")!.click());
  await close();
  await event({ running: false, error: "The download was interrupted." });
  await open();
  expect(host.querySelector("[role=alert]")!.textContent).toBe("The download was interrupted.");

  await act(async () => button("Install")!.click());
  expect(host.querySelector("[role=alert]:not([inert] *)")).toBeNull();
  await close();
  installed = true;
  await event({ running: false });
  await open();
  expect(host.textContent).toContain("Ready");
  expect(button("Install")).toBeUndefined();
});

it("picks up an install another window started", async () => {
  running = { opencode: progress(40) };
  await open();
  expect(host.textContent).toContain("Downloading 40 of 100 MB");
  installed = true;
  await event({ running: false });
  expect(host.textContent).toContain("Ready");
});
