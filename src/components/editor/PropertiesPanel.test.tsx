import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { TooltipProvider } from "@/components/ui/tooltip";
import { openLink } from "@/lib/openLink";
import { useStore } from "@/store";
import type { NoteData, VaultEntry } from "@/types";
import { PaneProvider } from "./PaneContext";
import { PropertiesPanel } from "./PropertiesPanel";

vi.mock("@/lib/openLink", () => ({ openLink: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const note: NoteData = {
  path: "work/source.md", id: "source", title: "Source", tags: [], created: null, updated: null, body: "", preview: "",
  properties: { status: "ok", yaml: "", entries: [
    { key: "related", value: "See [[../reference/api.md|API Reference]]", raw: "", editable: true },
    { key: "resources", value: ["[Setup guide](setup.md)", "[[Plan]]", "Plain text"], raw: "", editable: true },
  ] },
};

function renderPanel() {
  const previous = useStore.getState();
  useStore.setState({ noteCache: { [note.path]: note }, activeNote: { ...note, path: "other.md" } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  act(() => root.render(<TooltipProvider><PaneProvider value={{ path: note.path }}><PropertiesPanel /></PaneProvider></TooltipProvider>));
  return {
    host,
    cleanup: () => {
      act(() => root.unmount());
      vi.unstubAllGlobals();
      host.remove();
      useStore.setState(previous, true);
    },
  };
}

/** Pick a type for the property being edited from its menu. */
async function pickType(host: HTMLElement, label: string) {
  await act(async () => void host.querySelector('button[aria-label^="Type: "]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((el) => el.textContent === label)!;
  await act(async () => item.click());
  await act(async () => new Promise((done) => setTimeout(done)));
}

const noteWith = (key: string, value: unknown): NoteData => ({ ...note, properties: { status: "ok", yaml: "", entries: [{ key, value, raw: "", editable: true }] } });
const day = (key: string) => document.querySelector<HTMLElement>(`[data-day="${key}"]`)!;

it("shows a date as one, and changes only its day", async () => {
  const { host, cleanup } = renderPanel();
  const setProperty = vi.fn(async () => {});
  try {
    act(() => useStore.setState({ setProperty, noteCache: { [note.path]: noteWith("due", "2027-01-05T10:30:00") } }));
    const value = host.querySelector<HTMLButtonElement>('button[aria-label="Change due, January 5, 2027"]')!;
    expect(value.textContent).toBe("January 5, 202710:30");
    await act(async () => value.click());
    expect(document.activeElement).toBe(day("2027-01-05"));
    await act(async () => day("2027-01-20").click());
    expect(setProperty).toHaveBeenCalledExactlyOnceWith("due", { kind: "scalar", value: "2027-01-20T10:30:00" }, note.path, "update");
    expect(day("2027-01-20")).toBeNull();
  } finally {
    cleanup();
  }
});

it("leaves text that only looks like a date as text", () => {
  const { host, cleanup } = renderPanel();
  try {
    act(() => useStore.setState({ noteCache: { [note.path]: noteWith("due", "05/01/2027") } }));
    expect(host.querySelector('button[aria-label^="Change due"]')).toBeNull();
    expect(host.textContent).toContain("05/01/2027");
  } finally {
    cleanup();
  }
});

it("starts a new property named date as a date, and checks what is typed", async () => {
  const { host, cleanup } = renderPanel();
  const setProperty = vi.fn(async () => {});
  try {
    act(() => useStore.setState({ setProperty }));
    act(() => [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Add property"))!.click());
    expect(host.querySelector('button[aria-label="Type: Text"]')).not.toBeNull();
    await type(host.querySelector<HTMLInputElement>('input[placeholder="Name"]')!, "date");
    expect(host.querySelector('button[aria-label="Type: Date"]')).not.toBeNull();
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Value"]')!;
    await type(input, "next Friday");
    await press(input, "Enter");
    expect(setProperty).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Use a date such as 2027-01-05.");
    await type(input, "2027-01-05");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    // The type menu loses its focus to nothing as it goes away: that isn't leaving either.
    await act(async () => void host.querySelector('button[aria-label^="Type: "]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    const choice = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((el) => el.textContent === "Date")!;
    await act(async () => {
      choice.click();
    });
    await act(async () => void (choice.isConnected && choice.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }))));
    await act(async () => new Promise((done) => setTimeout(done)));
    expect(host.querySelector('input[aria-label="Value"]')).toBe(input);
    // The month opens from the field, and going into it isn't leaving the property.
    await press(input, "ArrowDown");
    await act(async () => day("2027-01-06").click());
    expect(input.value).toBe("2027-01-06");
    expect(setProperty).not.toHaveBeenCalled();
    await press(input, "Enter");
    expect(setProperty).toHaveBeenCalledExactlyOnceWith("date", { kind: "scalar", value: "2027-01-06" }, note.path, "create");
  } finally {
    cleanup();
  }
});

it("displays labeled links in scalar and list properties, resolves them from the pane, and exposes the original text for editing", () => {
  const { host, cleanup } = renderPanel();
  try {
    const buttons = [...host.querySelectorAll<HTMLButtonElement>("[data-property-link]")];
    expect(buttons.map((button) => button.textContent)).toEqual(["API Reference", "Setup guide", "Plan"]);
    expect(host.textContent).toContain("Plain text");
    act(() => buttons[0].click());
    expect(openLink).toHaveBeenLastCalledWith("[[../reference/api.md]]", false, note.path, "active");
    act(() => buttons[1].dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })));
    expect(openLink).toHaveBeenLastCalledWith("setup.md", true, note.path, "tab");
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Edit related"]')!.click());
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Value"]')?.value).toBe("See [[../reference/api.md|API Reference]]");
  } finally {
    cleanup();
  }
});

it("converts a property between text and list in the shared editor", async () => {
  const { host, cleanup } = renderPanel();
  const setProperty = vi.fn(async () => {});
  try {
    act(() => useStore.setState({ setProperty }));
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Edit related"]')!.click());
    await pickType(host, "List");
    expect(host.querySelector('button[aria-label^="Remove See"]')).not.toBeNull();
    await press(host.querySelector<HTMLInputElement>('input[aria-label="Add a list item"]')!, "Enter");
    expect(setProperty).toHaveBeenCalledExactlyOnceWith("related", { kind: "list", value: ["See [[../reference/api.md|API Reference]]"] }, note.path, "update");
  } finally {
    cleanup();
  }
});

it("closes an existing property's editor when focus leaves it", async () => {
  const { host, cleanup } = renderPanel();
  try {
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Edit related"]')!.click());
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Value"]')!;
    await act(async () => input.blur());
    expect(host.querySelector('input[aria-label="Value"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Edit related"]')).not.toBeNull();
  } finally {
    cleanup();
  }
});

it("keeps typed list content when Esc leaves the editor", async () => {
  const { host, cleanup } = renderPanel();
  const setProperty = vi.fn(async () => {});
  try {
    act(() => useStore.setState({ setProperty }));
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Edit resources"]')!.click());
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Add a list item"]')!;
    await type(input, "Extra");
    await press(input, "Escape");
    expect(setProperty).toHaveBeenCalledExactlyOnceWith("resources", { kind: "list", value: ["[Setup guide](setup.md)", "[[Plan]]", "Plain text", "Extra"] }, note.path, "update");
  } finally {
    cleanup();
  }
});

const noteEntry = (path: string): VaultEntry => ({
  id: path, path, name: "API Guide", is_dir: false, children: [], modified: null, created_at: null, tags: [],
});

async function type(input: HTMLInputElement, value: string, caret = value.length) {
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(input: HTMLInputElement, key: string) {
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
}

it.each(["editing a property", "adding a property", "adding a list item"])('inserts a wiki link when %s', async (mode) => {
  const { host, cleanup } = renderPanel();
  const setProperty = vi.fn(async () => {});
  try {
    act(() => useStore.setState({ target: { kind: "folder", path: "/notes" }, entries: [noteEntry("work/api.md"), noteEntry("reference/api.md")], setProperty }));
    let field: HTMLInputElement;
    if (mode === "editing a property") {
      act(() => host.querySelector<HTMLButtonElement>('[aria-label="Edit related"]')!.click());
      field = host.querySelector<HTMLInputElement>('input[aria-label="Value"]')!;
      await type(field, "See [[API here", "See [[API".length);
    } else if (mode === "adding a property") {
      act(() => [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Add property"))!.click());
      await type(host.querySelector<HTMLInputElement>('input[placeholder="Name"]')!, "manual");
      await press(host.querySelector<HTMLInputElement>('input[placeholder="Name"]')!, "Enter");
      field = host.querySelector<HTMLInputElement>('input[placeholder="Value"]')!;
      expect(document.activeElement).toBe(field);
      await type(field, "[[API");
    } else {
      act(() => host.querySelector<HTMLButtonElement>('[aria-label="Edit resources"]')!.click());
      field = host.querySelector<HTMLInputElement>('input[aria-label="Add a list item"]')!;
      await type(field, "[[API");
    }

    const menu = document.getElementById(field.getAttribute("aria-controls")!)!;
    const options = menu.querySelectorAll<HTMLElement>('[role="option"]');
    expect(options).toHaveLength(2);
    if (mode === "adding a list item") {
      act(() => {
        const pointerDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
        options[1].dispatchEvent(pointerDown);
        expect(pointerDown.defaultPrevented).toBe(true);
        options[1].click();
      });
      expect(document.activeElement).toBe(field);
    } else {
      await press(field, "ArrowDown");
      expect(field.getAttribute("aria-activedescendant")).toBe(options[1].id);
      await press(field, "Enter");
    }

    const wiki = "[[../reference/api.md|API Guide]]";
    const value = mode === "editing a property" ? `See ${wiki} here` : wiki;
    expect(field.value).toBe(value);
    expect(field.selectionStart).toBe(mode === "editing a property" ? `See ${wiki}`.length : value.length);
    expect(field.getAttribute("aria-expanded")).toBe("false");
    expect(setProperty).not.toHaveBeenCalled();
    if (mode === "adding a list item") {
      await press(field, "Enter");
      expect(host.querySelector('button[aria-label^="Remove "]')).not.toBeNull();
      expect(setProperty).not.toHaveBeenCalled();
    }
    await press(field, "Enter");

    if (mode === "adding a list item") {
      expect(setProperty).toHaveBeenCalledExactlyOnceWith("resources", { kind: "list", value: ["[Setup guide](setup.md)", "[[Plan]]", "Plain text", wiki] }, note.path, "update");
    } else {
      expect(setProperty).toHaveBeenCalledExactlyOnceWith(mode === "editing a property" ? "related" : "manual", { kind: "scalar", value }, note.path, mode === "editing a property" ? "update" : "create");
    }
  } finally {
    cleanup();
  }
});

it.each([false, true])("creates a list property from Add property with a first item set to %s", async (withFirstItem) => {
  const { host, cleanup } = renderPanel();
  const setProperty = vi.fn(async () => {});
  try {
    act(() => useStore.setState({ setProperty, target: { kind: "folder", path: "/notes" }, entries: [noteEntry("reference/api.md")] }));
    act(() => [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Add property"))!.click());
    await type(host.querySelector<HTMLInputElement>('input[placeholder="Name"]')!, "references");
    await pickType(host, "List");
    const input = host.querySelector<HTMLInputElement>('input[placeholder="Add an item (Enter to save)"]')!;
    expect(document.activeElement).toBe(input);
    if (withFirstItem) {
      await type(input, "Alpha");
      await press(input, "Enter");
      expect(host.querySelector('button[aria-label="Remove Alpha"]')).not.toBeNull();
      expect(input.value).toBe("");
      expect(document.activeElement).toBe(input);
      expect(setProperty).not.toHaveBeenCalled();
    }
    await press(input, "Enter");
    expect(setProperty).toHaveBeenCalledExactlyOnceWith("references", { kind: "list", value: withFirstItem ? ["Alpha"] : [] }, note.path, "create");
  } finally {
    cleanup();
  }
});

it("renames the property in the current pane and keeps its value and body", async () => {
  const { host, cleanup } = renderPanel();
  const call = vi.mocked(invoke);
  call.mockClear();
  const properties = note.properties!;
  call.mockResolvedValue({ ...note, body: "Older body from disk", properties: { ...properties, entries: [
    { ...properties.entries[0], key: "references" }, properties.entries[1],
  ] } });
  try {
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Edit related"]')!.click());
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Name"]')!;
    expect(input.value).toBe("related");
    await type(input, "resources");
    await press(input, "Enter");
    await press(host.querySelector<HTMLInputElement>('input[aria-label="Value"]')!, "Enter");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("already exists");
    expect(call).not.toHaveBeenCalled();
    await type(input, "references");
    await press(input, "Enter");
    await press(host.querySelector<HTMLInputElement>('input[aria-label="Value"]')!, "Enter");
    expect(call).toHaveBeenCalledExactlyOnceWith("rename_property", { path: note.path, key: "related", newKey: "references" });
    expect(host.querySelector('button[aria-label="Edit references"]')).not.toBeNull();
    expect(host.querySelector('[data-property-link]')?.textContent).toBe("API Reference");
    expect(useStore.getState().noteCache[note.path].body).toBe(note.body);
  } finally {
    call.mockReset();
    cleanup();
  }
});
