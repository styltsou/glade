import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppIconSetting } from "./AppIconSetting";
import { TooltipProvider } from "@/components/ui/tooltip";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

let host: HTMLDivElement;
let root: Root;
const icon = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
const show = () => act(async () => root.render(<TooltipProvider><AppIconSetting /></TooltipProvider>));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  invoke.mockReset();
});

it("shows the saved icon and changes it", async () => {
  invoke.mockImplementation(async (command: string, args?: { icon: string }) =>
    ({ icon: command === "set_app_icon" ? args!.icon : "light", support: "launcher" }));
  await show();
  expect(icon("Light").getAttribute("aria-checked")).toBe("true");
  await act(async () => icon("Dark").click());
  expect(invoke).toHaveBeenCalledWith("set_app_icon", { icon: "dark" });
  expect(icon("Dark").getAttribute("aria-checked")).toBe("true");
});

it("goes back and says so when the change fails", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "set_app_icon") throw new Error("disk full");
    return { icon: "light", support: "launcher" };
  });
  await show();
  await act(async () => icon("Dark").click());
  expect(icon("Light").getAttribute("aria-checked")).toBe("true");
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
});

it("is disabled where the icon can't change", async () => {
  invoke.mockResolvedValue({ icon: "light", support: "none" });
  await show();
  expect(icon("Dark").disabled).toBe(true);
  expect(host.textContent).toContain("can't change its icon");
});
