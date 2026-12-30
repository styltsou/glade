import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import { TooltipProvider } from "@/components/ui/tooltip";
import { HomeView } from "./HomeView";

const initial = useStore.getState();
afterEach(() => { useStore.setState(initial, true); vi.unstubAllGlobals(); });

const file = (path: string, children?: any[]): any => ({ id: path, name: path, path, is_dir: !!children, children: children ?? [], modified: null, created_at: null, tags: [] });
const card = (path: string, pinned = false): any => ({ id: path, path, title: path, tags: [], modified: null, preview: "PDF document", excerpt: "", pinned });

async function show(state: object) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  useStore.setState({ isVaultLoaded: true, isVaultLoading: false, loadAll: async () => {}, ...state });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><HomeView folder={null} /></TooltipProvider>));
  const sections = [...host.querySelectorAll("section")].map((s) => [s.querySelector("h2")!.textContent, ...[...s.querySelectorAll("[role=button]")].map((c) => c.textContent)]);
  const text = host.textContent;
  const buttons = [...host.querySelectorAll("button")].map((button) => button.textContent?.trim());
  const actions = [...host.querySelectorAll("[data-action]")].map((el) => el.getAttribute("data-action"));
  act(() => root.unmount());
  return { sections, text, buttons, actions };
}

it("offers new note and folder buttons without inline shortcuts", async () => {
  const empty = await show({ iconStyle: "rich", entries: [], folderNotes: { "": [] } });
  expect(empty.buttons).toEqual(["New folder", "New note"]);
  expect(empty.text).not.toContain("Ctrl+");
  expect(empty.actions).toEqual([]);
});

it("lists PDFs apart from notes, pinned first, and counts them apart in a folder", async () => {
  const { sections } = await show({
    entries: [file("Work", [file("Work/a.md"), file("Work/b.pdf"), file("Work/c", [])]), file("z.md"), file("a.pdf"), file("b.PDF")],
    folderNotes: { "": [card("z.md"), card("a.pdf"), card("b.PDF", true)] },
  });
  expect(sections).toEqual([["Folders", "Work1 note1 PDF1 folder"], ["Notes", "z.mdPDF document"], ["PDFs", "b.PDF", "a.pdf"]]);
});

it("shows no empty sections", async () => {
  expect((await show({ entries: [file("a.pdf")], folderNotes: { "": [card("a.pdf")] } })).sections.map(([name]) => name)).toEqual(["PDFs"]);
  const empty = await show({ entries: [], folderNotes: { "": [] } });
  expect(empty.sections).toEqual([]);
  expect(empty.text).toContain("This folder is empty");
});

it("lists no PDFs when they are hidden, but keeps their folders and says what an empty one holds", async () => {
  const { sections } = await show({
    showPdfs: false,
    entries: [file("Papers", [file("Papers/b.pdf")]), file("z.md"), file("a.pdf")],
    folderNotes: { "": [card("z.md"), card("a.pdf", true)] },
  });
  expect(sections).toEqual([["Folders", "PapersEmpty"], ["Notes", "z.mdPDF document"]]);
  const empty = await show({ showPdfs: false, entries: [file("a.pdf")], folderNotes: { "": [card("a.pdf")] } });
  expect(empty.sections).toEqual([]);
  expect(empty.text).toContain("This folder is empty");
  expect(empty.text).toContain("1 PDF is hidden. Show PDFs");
});

it("counts the cards in a board's columns, and shows its text when it can't be read", async () => {
  const board = (path: string, excerpt: string) => ({ ...card(path), excerpt });
  const { sections } = await show({
    entries: [{ ...file("a.md"), board: true }, { ...file("b.md"), board: true }],
    folderNotes: { "": [
      board("a.md", "## Todo\n\n- [ ] one\n    - [ ] part of one\n- [ ] two\n\n## Doing\n\n## Done\n\n**Complete**\n- [x] three\n\n***\n\n## Archive\n\n- [x] old"),
      board("b.md", "Loose text\n\n## Todo"),
    ] },
  });
  expect(sections).toEqual([["Notes", "a.mdTodo2Doing0Done1", expect.stringContaining("Loose text")]]);
});
