import { afterEach, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { FolderMenu } from "./FolderMenu";
import { MainMenu } from "./MainMenu";

const initial = useStore.getState();
let root: Root;
let host: HTMLElement;
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

async function render(element: JSX.Element, target: ReturnType<typeof useStore.getState>["target"]) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  useStore.setState({ target });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(element));
}

/** The labels in the opened menu, without their shortcuts. */
async function items() {
  await act(async () => void host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  return [...document.querySelectorAll('[role="menuitem"]')].map((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelector('[data-slot="dropdown-menu-shortcut"]')?.remove();
    return copy.textContent!.trim();
  });
}

const APP = ["Recent folders and files", "Keyboard shortcuts", "Settings", "About Glade"];
const folder = { kind: "folder", path: "/home/me/Notes" } as const;

it("keeps the folder menu to the folder, by name", async () => {
  await render(<FolderMenu />, folder);
  expect(await items()).toEqual([
    "Folder overview", "Open graph", "Pin “Notes”", "Reveal in file manager", "Switch folder…", "Close “Notes”",
  ]);
});

it("has no folder menu without a folder", async () => {
  await render(<FolderMenu />, { kind: "file", path: "/home/me/a.md" });
  expect(host.querySelector("button")).toBeNull();
});

it("has the same main menu with and without a folder", async () => {
  await render(<MainMenu />, null);
  expect(await items()).toEqual(["Home", "Open folder…", "Open a file…", ...APP]);
  act(() => root.unmount());
  host.remove();
  await render(<MainMenu />, folder);
  expect(await items()).toEqual(["Home", "Open another folder…", "Open a file…", ...APP]);
});

it("opens About from the main menu", async () => {
  await render(<MainMenu />, null);
  await items();
  const about = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent!.includes("About Glade"))!;
  await act(async () => about.click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Version");
});
