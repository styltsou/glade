import { afterEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { MainMenu } from "./MainMenu";

const initial = useStore.getState();
let root: Root;
let host: HTMLElement;
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

const press = (el: Element, key: string) => act(async () => void el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

/** An item's label, without its shortcut. */
function labelOf(el: Element) {
  const copy = el.cloneNode(true) as HTMLElement;
  copy.querySelector('[data-slot="dropdown-menu-shortcut"]')?.remove();
  return copy.textContent!.trim();
}

async function openMenu(target: ReturnType<typeof useStore.getState>["target"]) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  useStore.setState({ target });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<MainMenu />));
  await press(host.querySelector("button")!, "Enter");
}

/** Open a submenu and give its items. */
async function submenu(name: string) {
  const trigger = all('[data-slot="dropdown-menu-sub-trigger"]').find((el) => el.textContent === name)!;
  await act(async () => trigger.focus());
  await press(trigger, "ArrowRight");
  return all('[data-slot="dropdown-menu-sub-content"] [role="menuitem"]');
}
const enabled = (items: HTMLElement[]) => items.filter((el) => el.getAttribute("aria-disabled") !== "true").map(labelOf);

const folder = { kind: "folder", path: "/home/me/Notes" } as const;

it("is plain text: submenus, then Settings", async () => {
  await openMenu(folder);
  expect(all('[role="menuitem"]').map(labelOf)).toEqual(["File", "View", "Go", "Help", "Settings"]);
  const items = await submenu("File");
  // Only the chevrons that mark a submenu.
  expect(all('[data-slot="dropdown-menu-item"] svg')).toEqual([]);
  expect(items.map((el) => el.textContent).join()).not.toContain("…");
});

it("dims what doesn't apply, and keeps its place", async () => {
  await openMenu(null);
  const items = await submenu("File");
  expect(items.map(labelOf)).toEqual([
    "New note", "New board", "New folder", "Open folder", "Open file", "Open recent",
    "Rename folder", "Duplicate note", "Delete folder", "New tab", "Close tab", "Reopen closed tab", "Close folder",
  ]);
  expect(enabled(items)).toEqual(["Open folder", "Open file", "Open recent"]);
});

it("names a command for what it does now, and runs it", async () => {
  await openMenu(folder);
  expect(enabled(await submenu("File"))).toEqual(expect.arrayContaining(["New note", "Open another folder"]));
  useStore.setState({ sidebarCollapsed: true });
  const show = (await submenu("View")).find((el) => labelOf(el) === "Show sidebar")!;
  await act(async () => show.click());
  expect(useStore.getState().sidebarCollapsed).toBe(false);
});

it("draws the arrows in shortcuts as icons", async () => {
  await openMenu(folder);
  const back = (await submenu("Go"))[0];
  expect(back.textContent).toBe("BackAlt+");
  expect(back.querySelector("svg")?.getAttribute("aria-label")).toBe("Left arrow");
});

it("opens About", async () => {
  await openMenu(null);
  const about = (await submenu("Help")).find((el) => labelOf(el) === "About Glade")!;
  await act(async () => about.click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Version");
});

it("closes the open folder, from File", async () => {
  const closeTarget = vi.fn(async () => {});
  useStore.setState({ closeTarget });
  await openMenu(folder);
  const close = (await submenu("File")).find((el) => labelOf(el) === "Close folder")!;
  await act(async () => close.click());
  expect(closeTarget).toHaveBeenCalledOnce();
});
