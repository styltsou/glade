import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import { classifyLinks, openLink, type LinkInfo } from "@/lib/openLink";
import { LinkBehavior } from "./LinkBehavior";
import { PaneNote } from "./PaneNote";

vi.mock("@/lib/openLink", () => ({ classifyLinks: vi.fn(), openLink: vi.fn() }));
const initial = useStore.getState();
let editor: Editor;
let sequence = 0;
const info = (kind: LinkInfo["kind"]): LinkInfo[] => [{ href: "target.md", kind, abs: "/notes/target.md", rel: "target.md" }];

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(classifyLinks).mockReset();
  vi.mocked(openLink).mockReset();
  useStore.setState(initial, true);
  editor = new Editor({ extensions: [StarterKit, PaneNote, LinkBehavior], content: '<p><a href="target.md">Target</a></p>' });
  (editor.storage as unknown as { paneNote: { path: string } }).paneNote.path = `/notes/from-${++sequence}.md`;
});
afterEach(() => {
  editor.destroy();
  vi.useRealTimers();
  useStore.setState(initial, true);
});

it("rechecks a link when its target is created or deleted without editing the source note", async () => {
  vi.mocked(classifyLinks).mockResolvedValue(info("missing"));
  await vi.advanceTimersByTimeAsync(250);
  expect(editor.view.dom.querySelector(".link-missing")).not.toBeNull();
  vi.mocked(classifyLinks).mockResolvedValue(info("inside"));
  useStore.setState((s) => ({ filesVersion: s.filesVersion + 1 }));
  await vi.advanceTimersByTimeAsync(250);
  expect(editor.view.dom.querySelector(".link-missing")).toBeNull();
  vi.mocked(classifyLinks).mockResolvedValue(info("missing"));
  useStore.setState((s) => ({ filesVersion: s.filesVersion + 1 }));
  await vi.advanceTimersByTimeAsync(250);
  expect(editor.view.dom.querySelector(".link-missing")).not.toBeNull();
});

it("ignores a link check that finishes after the filesystem changes again", async () => {
  let finish!: (value: LinkInfo[]) => void;
  vi.mocked(classifyLinks).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await vi.advanceTimersByTimeAsync(250);
  vi.mocked(classifyLinks).mockResolvedValue(info("inside"));
  useStore.setState((s) => ({ filesVersion: s.filesVersion + 1 }));
  await vi.advanceTimersByTimeAsync(250);
  finish(info("missing"));
  await Promise.resolve();
  expect(editor.view.dom.querySelector(".link-missing")).toBeNull();
});


it.each([true, false])("uses the same destinations in editability mode %s", (editable) => {
  editor.setEditable(editable);
  const anchor = editor.view.dom.querySelector("a")!;
  const from = (editor.storage as unknown as { paneNote: { path: string } }).paneNote.path;
  anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
  expect(openLink).toHaveBeenLastCalledWith("target.md", true, from, "tab");
  anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true }));
  expect(openLink).toHaveBeenLastCalledWith("target.md", false, from, "side");
  vi.mocked(openLink).mockClear();
  anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  if (editable) expect(openLink).not.toHaveBeenCalled();
  else expect(openLink).toHaveBeenCalledWith("target.md", false, from, "active");
});

it("routes a wiki link through the same file navigation", () => {
  editor.commands.setContent('<p><a href="[[My note]]">My note</a></p>');
  editor.setEditable(false);
  const anchor = editor.view.dom.querySelector("a")!;
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  anchor.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(openLink).toHaveBeenCalledWith("[[My note]]", false, expect.any(String), "active");
});

it("shows no native tooltip for a title, and keeps it in what is saved and copied", () => {
  vi.mocked(classifyLinks).mockResolvedValue(info("inside"));
  editor.commands.setContent('<p><a href="target.md" title="Read this">Target</a></p>');
  const anchor = editor.view.dom.querySelector("a")!;
  expect(anchor.hasAttribute("title")).toBe(false);
  expect(anchor.dataset.title).toBe("Read this");
  expect(editor.getHTML()).toContain('title="Read this"');
  expect(editor.getHTML()).not.toContain("data-title");
  editor.commands.selectAll();
  const copied = editor.view.serializeForClipboard(editor.state.selection.content()).dom;
  expect(copied.querySelector("a")!.getAttribute("title")).toBe("Read this");
  // Typing in the link reads it back from what is shown.
  editor.commands.insertContentAt(3, "x");
  expect(editor.getHTML()).toContain('title="Read this"');
});
