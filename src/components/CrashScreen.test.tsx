import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { CrashScreen } from "./CrashScreen";
import { ErrorBoundary } from "./ErrorBoundary";

const native = vi.hoisted(() => ({ close: vi.fn(), show: vi.fn(), startDragging: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => native }));

const reload = vi.fn();
let host: HTMLDivElement;
let root: Root;

function Broken(): never {
  throw new Error("The view is not available");
}

beforeEach(async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("location", { ...window.location, reload });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<ErrorBoundary fallback={(error) => <CrashScreen error={error} />}><Broken /></ErrorBoundary>));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const press = (label: string) =>
  act(async () => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)!.click());

it("says what went wrong where the window would be empty, and reloads", async () => {
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("The view is not available");
  await press("Reload");
  expect(reload).toHaveBeenCalledOnce();
});

it("leaves what was open before reloading at Home, even if leaving fails", async () => {
  const closeTarget = vi.fn().mockRejectedValue(new Error("no"));
  useStore.setState({ closeTarget });
  await press("Go to Home");
  expect(closeTarget).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledOnce();
});

it("can still close the window", async () => {
  await press("Close");
  expect(native.close).toHaveBeenCalledOnce();
});
