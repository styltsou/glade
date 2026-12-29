import { afterEach, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { WorkspaceMenu } from "./WorkspaceMenu";

const initial = useStore.getState();
let root: Root;
let host: HTMLElement;
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

async function menu(target: ReturnType<typeof useStore.getState>["target"]) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  useStore.setState({ target });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<WorkspaceMenu folder />));
  await act(async () => void host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  return [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent!.trim());
}

it("names the open folder where it acts on it", async () => {
  const items = await menu({ kind: "folder", path: "/home/me/Notes" });
  expect(items).toEqual(expect.arrayContaining(["Open another folder…", "Pin “Notes”", "Close “Notes”"]));
});

it("has no folder to close or replace when none is open", async () => {
  const items = await menu(null);
  expect(items).toContain("Open folder…");
  expect(items.join("|")).not.toMatch(/Close|Pin|another/);
});
