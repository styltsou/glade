import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WebPage } from "@/lib/webPage";

const { fetchWebPage, saveWebPages, invoke } = vi.hoisted(() => ({ fetchWebPage: vi.fn(), saveWebPages: vi.fn(), invoke: vi.fn() }));
vi.mock("@/lib/saveWebPage", () => ({ fetchWebPage, saveWebPages }));
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (p: string) => p }));

import { useStore } from "@/store";
import { pastedWebPage, WEB_PAGE_TITLE_EVENT } from "@/lib/pasteWebPage";
import { registerEditor } from "@/lib/fileChanges";
import { WebPageCard } from "./WebPageCard";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as any;

const url = "https://x.dev/a";
const path = "notes/untitled.md";
const page = (article: string[] = [], nearby: string[] = []) => {
  const links = (names: string[]) => names.map((n) => ({ url: `https://x.dev/${n}`, text: n }));
  return { url, title: "A", linked: { article: links(article), nearby: links(nearby) } } as unknown as WebPage;
};

let root: Root;
beforeEach(async () => {
  vi.clearAllMocks();
  saveWebPages.mockResolvedValue({ path: "notes/a.md", inPlace: true, saved: 1, failed: [] });
  useStore.setState({ target: { kind: "folder", path: "/root" } as any, webPages: {}, refreshTree: vi.fn() });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<><WebPageCard path={path} place="above" /><hr /><WebPageCard path={path} place="below" /></>));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

const text = () => document.body.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!;
const click = (name: string) => act(async () => button(name).click());
const paste = () => act(async () => void useStore.getState().readWebPage(path, url, `<${url}>\n`));
const pasteAndSave = async () => {
  await paste();
  await click("Save page");
};

it("offers to save the page below its link, and saves nothing before the answer", async () => {
  fetchWebPage.mockResolvedValue(page());
  expect(text()).toBe("");
  await paste();
  expect(text()).toContain("Save this page as a note?");
  expect(document.querySelector("hr + [role=group]")).not.toBeNull();
  expect(saveWebPages).not.toHaveBeenCalled();
  await click("Save page");
  expect(saveWebPages).toHaveBeenCalledWith(expect.anything(), [], expect.objectContaining({ folder: "notes" }));
  expect(useStore.getState().webPages).toEqual({});
  // Ready to be read, not typed in.
  expect(useStore.getState().noteEditMode["notes/a.md"]).toBe(false);
  expect(text()).toBe("");
});

it("saves at the top of the folder for a note that is there", async () => {
  fetchWebPage.mockResolvedValue(page());
  await act(async () => void (await useStore.getState().readWebPage("untitled.md", url, "")));
  await act(async () => void (await useStore.getState().acceptWebPage("untitled.md")));
  expect(saveWebPages.mock.calls[0][2].folder).toBeUndefined();
});

it("asks about linked pages, with none chosen for you", async () => {
  fetchWebPage.mockResolvedValue(page(["b", "c"], ["d"]));
  await pasteAndSave();
  expect(text()).toContain("Also save linked pages? There are 3 on x.dev.");
  expect(document.querySelector("[role=checkbox]")).toBeNull();
  await click("Choose pages");
  expect(button("Save pages").disabled).toBe(true);
  const boxes = document.querySelectorAll<HTMLButtonElement>("[role=checkbox]");
  // Two in a row, before the first is drawn.
  await act(async () => {
    boxes[2].click();
    boxes[3].click();
  });
  await click("Save 3 pages");
  expect(saveWebPages.mock.calls[0][1].map((l: { text: string }) => l.text)).toEqual(["c", "d"]);
});

it("saves only the page when that is the answer", async () => {
  fetchWebPage.mockResolvedValue(page(["b"]));
  await pasteAndSave();
  await click("Only this page");
  expect(saveWebPages.mock.calls[0][1]).toEqual([]);
});

it("says what went wrong and tries again", async () => {
  fetchWebPage.mockRejectedValueOnce("The page was not found").mockResolvedValue(page());
  await pasteAndSave();
  expect(document.querySelector("[role=alert]")?.textContent).toBe("The page was not found");
  await click("Try again");
  expect(saveWebPages).toHaveBeenCalledTimes(1);
});

it("goes away when the link is all that was wanted, even while the page is being read", async () => {
  let arrive!: (page: WebPage) => void;
  fetchWebPage.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
  await pasteAndSave();
  expect(text()).toContain("Reading x.dev");
  await click("Keep link");
  expect(text()).toBe("");
  await act(async () => arrive(page()));
  expect(saveWebPages).not.toHaveBeenCalled();
});

it("keeps quiet about a page that can't be read until it is asked for", async () => {
  fetchWebPage.mockRejectedValue("The page was not found");
  await paste();
  expect(document.querySelector("[role=alert]")).toBeNull();
  await click("Save page");
  expect(document.querySelector("[role=alert]")?.textContent).toBe("The page was not found");
});

it("goes on by itself when the answer came before the page", async () => {
  let arrive!: (page: WebPage) => void;
  fetchWebPage.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
  await pasteAndSave();
  await act(async () => arrive(page(["b"])));
  expect(text()).toContain("Also save linked pages?");
});

it("counts the link named after the page as the link, but not a note with more in it", async () => {
  fetchWebPage.mockResolvedValue(page());
  const named = `[A](${url})\n`;
  let from = `<${url}>\n`;
  const name = (e: Event) => ((e as CustomEvent).detail.changed = { from, to: named });
  window.addEventListener(WEB_PAGE_TITLE_EVENT, name);
  await paste();
  expect(useStore.getState().webPages[path].link).toBe(named);
  await click("Keep link");
  from += "\nmine";
  await paste();
  expect(useStore.getState().webPages[path].link).toBe(`<${url}>\n`);
  window.removeEventListener(WEB_PAGE_TITLE_EVENT, name);
});

it("is above the article once that is in the note", async () => {
  fetchWebPage.mockResolvedValue(page());
  saveWebPages.mockImplementation((_page, _linked, { onProgress }) => {
    onProgress({ step: "saving", done: 1, total: 3 });
    return new Promise(() => {});
  });
  await pasteAndSave();
  expect(document.querySelector("[role=group] + hr")).not.toBeNull();
  expect(text()).toContain("Saving page 2 of 3");
});

it("follows the note when it is renamed meanwhile", async () => {
  fetchWebPage.mockResolvedValue(page(["b"]));
  await paste();
  invoke.mockImplementation(async (command: string) => (command === "rename_note_file" ? "notes/new.md" : command === "read_note" ? { path: "notes/new.md", body: "" } : []));
  await act(async () => void (await useStore.getState().renameFile(path, "new")));
  expect(Object.keys(useStore.getState().webPages)).toEqual(["notes/new.md"]);
});

it("asks for an address when started from the command palette, and gives it back when it fails", async () => {
  useStore.setState({ createNote: async () => path });
  fetchWebPage.mockRejectedValue("The page was not found");
  await act(async () => void useStore.getState().askWebPage("notes"));
  const input = document.querySelector<HTMLInputElement>("[aria-label='Web address']")!;
  expect(button("Save page").disabled).toBe(true);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "x.dev/a");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Save page");
  expect(fetchWebPage).toHaveBeenCalledWith("https://x.dev/a");
  expect(document.querySelector("[role=alert]")?.textContent).toBe("The page was not found");
  expect(document.querySelector<HTMLInputElement>("[aria-label='Web address']")?.value).toContain("x.dev/a");
});

it("puts the page in the note only if it still holds just the link", async () => {
  const disk = { body: `<${url}>\n` };
  invoke.mockImplementation(async (command: string, args: any) => {
    if (command === "read_note") return { path, body: disk.body };
    if (command === "write_note") disk.body = args.content;
  });
  const note = { properties: [["source", url]] as [string, string][], body: "# A\n\nText\n" };
  const { replaceNote } = useStore.getState();
  expect(await replaceNote(path, `<${url}>\n`, note)).toBe(true);
  expect(disk.body).toBe(note.body);
  expect(invoke).toHaveBeenCalledWith("set_property", { path, key: "source", value: { kind: "scalar", value: url }, mode: "create" });
  expect(await replaceNote(path, `<${url}>\n`, note)).toBe(false);
});

it("counts a link that isn't saved yet as in the note", async () => {
  const disk = { body: "" };
  let saved = "";
  const typed = `<${url}>\n`;
  invoke.mockImplementation(async (command: string, args: any) => {
    if (command === "read_note") return { path, body: disk.body };
    if (command === "write_note") disk.body = args.content;
  });
  const close = registerEditor({
    path: () => path,
    content: () => typed,
    unsaved: () => saved !== typed,
    blocked: () => false,
    markSaved: (content) => { saved = content; return () => {}; },
    follow: () => {},
  });
  expect(await useStore.getState().noteText(path)).toBe(typed);
  close();
});

it("only takes a lone web address in the open folder", () => {
  expect(pastedWebPage(` ${url}\n`, "a.md")).toBe(url);
  expect(pastedWebPage(`see ${url}`, "a.md")).toBeNull();
  expect(pastedWebPage("mailto:a@x.dev", "a.md")).toBeNull();
  expect(pastedWebPage(url, "/elsewhere/a.md")).toBeNull();
});
