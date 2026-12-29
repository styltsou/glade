import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ShortcutsDialog, openShortcuts } from "./ShortcutsDialog";

let host: HTMLDivElement;
let root: Root;

const dialog = () => document.querySelector('[data-slot="dialog-content"]');
const search = () => document.querySelector<HTMLInputElement>('input[aria-label="Search shortcuts"]')!;
const groups = () => [...document.querySelectorAll("section[aria-label]")].map((section) => section.getAttribute("aria-label"));
const labels = () => [...document.querySelectorAll("section[aria-label] li")].map((row) => row.textContent ?? "");

async function open() {
  await act(async () => root.render(<TooltipProvider><ShortcutsDialog /></TooltipProvider>));
  await act(async () => openShortcuts());
}

async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search(), value);
    search().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(key: string) {
  await act(async () => {
    search().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("ShortcutsDialog search", () => {
  it("focuses the search field when opened", async () => {
    await open();
    expect(dialog()).not.toBeNull();
    expect(document.activeElement).toBe(search());
  });

  it("filters by shortcut name and hides groups with no match", async () => {
    await open();
    expect(groups()).toEqual(expect.arrayContaining(["General", "Notes", "Tabs and panes", "Editor"]));

    await type("tab");
    expect(labels().some((label) => label.includes("New tab"))).toBe(true);
    expect(labels().some((label) => label.includes("Go to tab 1 to 8"))).toBe(true);
    expect(groups()).not.toContain("Editor");

    await type("f2");
    expect(groups()).toEqual(["Notes"]);
    expect(labels().join("\n")).toContain("Rename file or folder");
  });

  it("filters by keys, such as ctrl", async () => {
    await open();
    await type("ctrl");
    expect(labels().some((label) => label.includes("New tab"))).toBe(true);
    expect(labels().some((label) => label.includes("Save now"))).toBe(true);
    expect(labels().some((label) => label.includes("Open graph"))).toBe(true);
    expect(labels().some((label) => label.includes("Open a folder"))).toBe(false);

    await type("ctrl+shift+r");
    expect(labels().join("\n")).toContain("Show raw markdown");
  });

  it("says when nothing matches", async () => {
    await open();
    await type("zzzz");
    expect(groups()).toEqual([]);
    expect(dialog()!.textContent).toContain("No shortcuts found.");
  });

  it("clears the search on the first Escape and closes on the next", async () => {
    await open();
    await type("zzzz");
    expect(dialog()!.textContent).toContain("No shortcuts found.");

    await press("Escape");
    expect(search().value).toBe("");
    expect(dialog()).not.toBeNull();
    expect(groups()).toContain("General");
    expect(document.activeElement).toBe(search());

    await press("Escape");
    expect(dialog()).toBeNull();
  });

  it("opens again with an empty search and its focus", async () => {
    await open();
    await type("ctrl");
    await press("Escape");
    await press("Escape");
    expect(dialog()).toBeNull();

    await open();
    expect(search().value).toBe("");
    expect(document.activeElement).toBe(search());
  });
});
