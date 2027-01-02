import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const win = vi.hoisted(() => ({ minimize: vi.fn(), toggleMaximize: vi.fn(), close: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win }));
afterEach(() => vi.restoreAllMocks());

it.each(["Linux x86_64", "Win32", "MacIntel"])("minimizes, maximizes, restores and closes on %s", async (platform) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.values(win).forEach((fn) => fn.mockClear());
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  // The system is read once, when the code loads.
  vi.resetModules();
  const { WindowControls } = await import("./WindowControls");
  const { TooltipProvider } = await import("@/components/ui/tooltip");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const show = (maximized: boolean) => act(async () => root.render(<TooltipProvider><WindowControls maximized={maximized} /></TooltipProvider>));
  const names = () => [...host.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"));
  await show(false);
  expect(names()).toEqual(["Minimize", "Maximize", "Close"]);
  await act(async () => host.querySelectorAll("button").forEach((button) => button.click()));
  expect([win.minimize, win.toggleMaximize, win.close].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
  await show(true);
  expect(names()).toEqual(["Minimize", "Restore", "Close"]);
  act(() => root.unmount());
  host.remove();
});
