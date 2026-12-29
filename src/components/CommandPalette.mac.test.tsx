import { afterEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { defaultKeymap } from "@codemirror/commands";
import { EditorView, keymap } from "@codemirror/view";

// The shortcuts are picked for the platform when their module loads, so this comes first.
vi.hoisted(() => Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true }));

import { goInHistory, initialTabs, openInActive } from "@/lib/tabs";
import { useStore } from "@/store";
import { CommandPalette } from "./CommandPalette";

const initial = useStore.getState();
const goBack = vi.fn();
const goForward = vi.fn();
let root: Root;
let host: HTMLElement;
let view: EditorView;

afterEach(() => {
  act(() => root.unmount());
  view.destroy();
  host.remove();
  useStore.setState(initial, true);
});

const press = (target: Element, key: "[" | "]") => act(async () => {
  target.dispatchEvent(new KeyboardEvent("keydown", {
    key, code: key === "[" ? "BracketLeft" : "BracketRight", metaKey: true, bubbles: true, cancelable: true,
  }));
});

it("leaves ⌘[ and ⌘] to a code editor that indents with them", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  // At b, with a behind it and c ahead.
  const tabsState = goInHistory(["a.md", "b.md", "c.md"].reduce(openInActive, initialTabs()), "back");
  useStore.setState({ target: { kind: "folder", path: "/notes" }, homeOpen: false, tabsState, goBack, goForward });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<CommandPalette />));
  view = new EditorView({ doc: "- item", extensions: [keymap.of(defaultKeymap)], parent: host });

  await press(view.contentDOM, "]");
  expect(view.state.doc.toString()).toBe("  - item");
  await press(view.contentDOM, "[");
  expect(view.state.doc.toString()).toBe("- item");
  expect(goBack).not.toHaveBeenCalled();
  expect(goForward).not.toHaveBeenCalled();

  await press(document.body, "[");
  await press(document.body, "]");
  expect(goBack).toHaveBeenCalledOnce();
  expect(goForward).toHaveBeenCalledOnce();
});
