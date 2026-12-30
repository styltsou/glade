import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PaneProvider } from "./PaneContext";
import { NoteEditor } from "./NoteEditor";

vi.mock("@tiptap/react", () => ({ EditorContent: () => null }));
vi.mock("./EditorTools", () => ({ EditorTools: () => null }));
vi.mock("@/components/WebPageCard", () => ({ WebPageCard: () => null }));
vi.mock("./RawEditor", () => ({ RawEditor: () => null }));
vi.mock("@/components/editor/tables/TableControls", () => ({ TableControls: () => null }));

const initial = useStore.getState();
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  useStore.setState({ ...initial, activeNote: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

const note = {
  path: "/notes/a.md",
  title: "A note",
  updated: "2026-12-30T10:00:00Z",
  created: null,
};

function show(board?: React.ReactNode) {
  act(() => root.render(
    <TooltipProvider>
      <PaneProvider value={{ path: note.path }}>
        <NoteEditor
          activeNote={note}
          editor={null}
          isRawMode={false}
          rawContent=""
          rawLoad={0}
          onRawChange={() => {}}
          scrollRef={{ current: null }}
          onScroll={() => {}}
          board={board}
        />
      </PaneProvider>
    </TooltipProvider>,
  ));
}

it("gives a board the page from the header down, without the note title or metadata", () => {
  show(<div data-testid="board">Board</div>);
  expect(host.querySelector('[data-testid="board"]')).not.toBeNull();
  expect(host.querySelector("h1")).toBeNull();
  expect(host.textContent).not.toContain("Last edited");
  expect(host.textContent).not.toContain("+ add tag");
});

it("keeps the title and metadata above an ordinary note", () => {
  show();
  expect(host.querySelector("h1")?.textContent).toBe("A note");
  expect(host.textContent).toContain("Last edited");
  expect(host.textContent).toContain("+ add tag");
});
