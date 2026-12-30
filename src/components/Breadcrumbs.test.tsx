import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
const createNoteFromPdf = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/pdfNote", () => ({ createNoteFromPdf }));

import { useStore } from "@/store";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Breadcrumbs } from "./Breadcrumbs";

const initial = useStore.getState();
const commitTitle = vi.fn(async () => true);
const renameFile = vi.fn(async () => null as string | null);
const renameFolder = vi.fn(async () => null as string | null);
const openRename = vi.fn();
const openDelete = vi.fn();
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  useStore.setState({
    ...initial,
    commitTitle,
    renameFile,
    renameFolder,
    openRename,
    openDelete,
    noteLabel: "title",
    target: { kind: "folder", path: "/home/me/Notes" } as any,
    noteCache: { "ideas/plan.md": { title: "The Plan" } } as any,
  });
  commitTitle.mockClear();
  renameFile.mockClear();
  renameFolder.mockClear();
  openRename.mockClear();
  openDelete.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

async function show(file: string | undefined, path: string | null = "ideas") {
  await act(async () => {
    root.render(
      <StrictMode>
        <TooltipProvider>
          <Breadcrumbs path={path} file={file} />
        </TooltipProvider>
      </StrictMode>,
    );
  });
}

const input = () => host.querySelector("input");
const name = () => host.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
const menu = () => document.querySelector('[role="menu"]');
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

function pointerDown(target: Element, at: number) {
  const event = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: 12, pointerType: "mouse" });
  Object.defineProperty(event, "timeStamp", { value: at });
  target.dispatchEvent(event);
  return event;
}

/** A real double-click: the first press opens the (modal) menu, the second lands outside it, on the same spot. */
async function doubleClickName(gap = 120) {
  // No pause between them: a fast double-click comes before the menu listens for presses outside it.
  await act(async () => void pointerDown(name()!, 1000));
  let second!: PointerEvent;
  await act(async () => void (second = pointerDown(document.body, 1000 + gap)));
  await tick();
  return second;
}

const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
/** The menu's items by name, without their shortcuts. */
const itemNames = () => items().map((i) => [...i.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("").trim());

async function openMenu() {
  await act(async () => name()!.focus());
  await press(name()!, "Enter");
}

const clickName = () => act(async () => void name()!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));

async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => void target.dispatchEvent(event));
  return event;
}

describe("Breadcrumbs: the note's segment", () => {
  it("is one button that opens the note's menu on a press", async () => {
    await show("ideas/plan.md");
    expect(name()!.textContent).toBe("The Plan");
    expect(name()!.getAttribute("aria-current")).toBe("page");
    await act(async () => void pointerDown(name()!, 1000));
    expect(menu()?.textContent).toContain("Rename file");
    expect(input()).toBeNull();
  });

  it("turns into a field on a double-click, closing the menu the first press opened", async () => {
    await show("ideas/plan.md");
    const second = await doubleClickName();
    expect(menu()).toBeNull();
    expect(input()!.value).toBe("The Plan");
    expect(second.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input());
  });

  it("only closes the menu on a second press that is too late", async () => {
    await show("ideas/plan.md");
    await doubleClickName(900);
    expect(input()).toBeNull();
  });

  it("reopens the menu, not the field, on a press while the menu is still closing", async () => {
    await show("ideas/plan.md");
    await act(async () => void pointerDown(name()!, 1000));
    await tick();
    // Closed from outside, then the name pressed again at once.
    const away = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 300, clientY: 300, pointerType: "mouse" });
    Object.defineProperty(away, "timeStamp", { value: 2000 });
    await act(async () => void document.body.dispatchEvent(away));
    await act(async () => void pointerDown(name()!, 2050));
    await tick();
    expect(input()).toBeNull();
    expect(name()!.getAttribute("aria-expanded")).toBe("true");
  });

  it("renames the title in place and commits it on Enter", async () => {
    await show("ideas/plan.md");
    await clickName();
    expect(name()).toBeNull();
    expect(input()!.value).toBe("The Plan");
    expect(input()!.getAttribute("aria-label")).toBe("Title");
    expect(document.activeElement).toBe(input());
    expect([input()!.selectionStart, input()!.selectionEnd]).toEqual([0, "The Plan".length]);

    await type("Better Plan");
    const event = await press(input()!, "Enter");
    expect(event.defaultPrevented).toBe(true);
    expect(commitTitle).toHaveBeenCalledExactlyOnceWith("ideas/plan.md", "Better Plan");
    expect(renameFile).not.toHaveBeenCalled();
    expect(input()).toBeNull();
    // The keyboard goes back to the name, which shows what was typed while it is written.
    expect(document.activeElement).toBe(name());
  });

  it("drops the change on Escape", async () => {
    await show("ideas/plan.md");
    await clickName();
    await type("Something else");
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    await press(input()!, "Escape");
    document.removeEventListener("keydown", outside);
    expect(outside).not.toHaveBeenCalled();
    expect(input()).toBeNull();
    expect(name()!.textContent).toBe("The Plan");
    expect(document.activeElement).toBe(name());
    expect(commitTitle).not.toHaveBeenCalled();
    expect(renameFile).not.toHaveBeenCalled();
  });

  it("writes nothing when the name is left unchanged or emptied", async () => {
    await show("ideas/plan.md");
    await clickName();
    await press(input()!, "Enter");
    await clickName();
    await type("   ");
    await press(input()!, "Enter");
    expect(commitTitle).not.toHaveBeenCalled();
  });

  it("keeps typed keys from what is around the field", async () => {
    await show("ideas/plan.md");
    await clickName();
    const outside = vi.fn();
    host.addEventListener("keydown", outside);
    await press(input()!, "ArrowLeft");
    await press(input()!, "w", { ctrlKey: true });
    host.removeEventListener("keydown", outside);
    // Shortcuts with a modifier still reach the app.
    expect(outside).toHaveBeenCalledOnce();
  });

  it("renames the file on blur when the trail shows file names", async () => {
    useStore.setState({ noteLabel: "filename" });
    await show("ideas/plan.md");
    expect(name()!.textContent).toBe("plan.md");
    await clickName();
    expect(input()!.getAttribute("aria-label")).toBe("File name");
    expect(input()!.value).toBe("plan.md");
    // The extension stays out of the selection.
    expect([input()!.selectionStart, input()!.selectionEnd]).toEqual([0, 4]);
    await type("roadmap.md");
    await act(async () => input()!.blur());
    expect(renameFile).toHaveBeenCalledExactlyOnceWith("ideas/plan.md", "roadmap.md");
    expect(commitTitle).not.toHaveBeenCalled();
    expect(input()).toBeNull();
  });

  it("renames a PDF's file, whatever the trail shows notes by", async () => {
    await show("papers/paper.pdf", "papers");
    expect(name()!.textContent).toBe("paper.pdf");
    await clickName();
    await type("survey.pdf");
    await press(input()!, "Enter");
    expect(renameFile).toHaveBeenCalledExactlyOnceWith("papers/paper.pdf", "survey.pdf");
    expect(commitTitle).not.toHaveBeenCalled();
  });

  it("opens the note's menu from the keyboard", async () => {
    await show("ideas/plan.md");
    await act(async () => name()!.focus());
    await press(name()!, "Enter");
    expect(name()!.getAttribute("aria-expanded")).toBe("true");
    expect(menu()?.textContent).toContain("Rename file");
  });

  it("makes a Markdown note from a PDF, and offers that for nothing else", async () => {
    await show("papers/paper.pdf", "papers");
    await act(async () => name()!.focus());
    await press(name()!, "Enter");
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === "Create Markdown note")!;
    await act(async () => item.click());
    expect(createNoteFromPdf).toHaveBeenCalledExactlyOnceWith("papers/paper.pdf");

    await show("ideas/plan.md");
    await act(async () => name()!.focus());
    await press(name()!, "Enter");
    expect(menu()?.textContent).toContain("Duplicate");
    expect(menu()?.textContent).not.toContain("Create Markdown note");
  });
});

describe("Breadcrumbs: root folder", () => {
  it("animates its rich folder on hover instead of showing a hover background", async () => {
    useStore.setState({ iconStyle: "rich" });
    await show("ideas/plan.md");
    const root = host.querySelector<HTMLAnchorElement>("a[data-folder-crumb]")!;
    expect(root).not.toBeNull();
    expect(root.className).not.toContain("hover:bg-foreground");
    expect(root.querySelector('[data-kind="folder"] .flap')).not.toBeNull();
    expect(root.querySelector('[data-kind="folder"] .sheet')).not.toBeNull();

    await act(async () => useStore.setState({ iconStyle: "minimal" }));
    const minimalRoot = host.querySelector<HTMLAnchorElement>("a")!;
    expect(minimalRoot.hasAttribute("data-folder-crumb")).toBe(false);
    expect(minimalRoot.className).toContain("hover:bg-foreground/[0.07]");
  });
});

describe("Breadcrumbs: boards, PDFs and folders", () => {
  it("names each kind of file in its menu", async () => {
    useStore.setState({ noteCache: { "ideas/tasks.md": { title: "tasks", properties: { entries: [{ key: "kanban-plugin", value: "board" }] } } } as any });
    await show("ideas/tasks.md");
    await openMenu();
    expect(itemNames()).toEqual(["Pin board", "Rename file", "Duplicate", "Reveal in file manager", "Copy path", "Delete board"]);

    await show("papers/paper.pdf", "papers");
    expect(itemNames()).toEqual(["Pin PDF", "Rename file", "Create Markdown note", "Reveal in file manager", "Copy path", "Delete PDF"]);
  });

  it("opens the folder's actions from its overview's last segment", async () => {
    await show(undefined, "ideas/v1.2");
    expect(name()!.textContent).toBe("v1.2");
    expect(name()!.getAttribute("aria-current")).toBe("page");
    await openMenu();
    expect(itemNames()).toEqual(["Pin folder", "Rename folder", "Reveal in file manager", "Copy path", "Delete folder"]);
    await act(async () => items()[4].click());
    expect(openDelete).toHaveBeenCalledExactlyOnceWith("ideas/v1.2", "v1.2", true);
    await openMenu();
    await act(async () => items()[1].click());
    expect(openRename).toHaveBeenCalledExactlyOnceWith("ideas/v1.2", true);
  });

  it("pins the folder, and unpins one that is pinned", async () => {
    const pinNote = vi.fn(async () => {});
    const unpinNote = vi.fn(async () => {});
    useStore.setState({ pinNote, unpinNote, pinnedNotePaths: [] });
    await show(undefined, "ideas");
    await openMenu();
    await act(async () => items()[0].click());
    expect(pinNote).toHaveBeenCalledExactlyOnceWith("ideas");
    act(() => useStore.setState({ pinnedNotePaths: ["ideas"] }));
    await openMenu();
    expect(itemNames()[0]).toBe("Unpin folder");
    await act(async () => items()[0].click());
    expect(unpinNote).toHaveBeenCalledExactlyOnceWith("ideas");
  });

  it("asks for a new board's name in its breadcrumb", async () => {
    useStore.setState({
      noteCache: { "ideas/untitled.md": { title: "untitled", properties: { status: "ok", entries: [{ key: "kanban-plugin", value: "board" }] } } } as any,
      focusTitlePath: "ideas/untitled.md",
    });
    await show("ideas/untitled.md");
    expect(input()).not.toBeNull();
    expect(document.activeElement).toBe(input());
    expect(useStore.getState().focusTitlePath).toBeNull();
  });

  it("renames a folder in place on a double-click", async () => {
    await show(undefined, "ideas/v1.2");
    await doubleClickName();
    expect(menu()).toBeNull();
    expect(input()!.getAttribute("aria-label")).toBe("Folder name");
    // A folder has no extension: all of its name is selected.
    expect([input()!.selectionStart, input()!.selectionEnd]).toEqual([0, "v1.2".length]);
    await type("v2");
    await press(input()!, "Enter");
    expect(renameFolder).toHaveBeenCalledExactlyOnceWith("ideas/v1.2", "v2");
    expect(renameFile).not.toHaveBeenCalled();
    expect(commitTitle).not.toHaveBeenCalled();
    // The overview follows the folder, and the keyboard stays on its name.
    await show(undefined, "ideas/v2");
    expect(name()!.textContent).toBe("v2");
    expect(document.activeElement).toBe(name());
  });

  it("goes back to the folder's old name when it can't be renamed", async () => {
    renameFolder.mockResolvedValueOnce("A folder with that name already exists");
    await show(undefined, "ideas");
    await clickName();
    await type("papers");
    await press(input()!, "Enter");
    await tick();
    expect(name()!.textContent).toBe("ideas");
  });
});
