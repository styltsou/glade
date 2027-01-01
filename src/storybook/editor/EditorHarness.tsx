import { useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { extensions } from "@/components/editor/extensions";
import { EditorTools } from "@/components/editor/EditorTools";
import { BlockHandles } from "@/components/editor/blocks/BlockHandles";
import { createBlockDragHandleExtension } from "@/components/editor/blocks/blockDragHandle";
import { TableControls } from "@/components/editor/tables/TableControls";
import { useStore } from "@/store";
import type { NoteData, VaultEntry } from "@/types";
import { cn } from "@/lib/utils";

const NOTES_ROOT = "/Users/you/Notes";
const UPDATED = "2026-06-12T09:30:00.000Z";

const STATIC_NOTES = [
  { path: "Editor blocks.md", title: "Editor blocks", tags: ["notes", "editor"] },
  { path: "Daily notes.md", title: "Daily notes", tags: ["journal"] },
  { path: "Project plan.md", title: "Project plan", tags: ["work", "planning"] },
];

const SAMPLE_BODIES: Record<string, string> = {
  "Daily notes.md": "# Daily notes\n\n- [x] Capture ideas\n- [ ] Tidy the desk\n",
  "Project plan.md": "# Project plan\n\nShip the editor improvements this month.\n",
};

export interface EditorHarnessProps {
  /** Markdown loaded into the editor. */
  content: string;
  /** Note path used for relative links and images. */
  notePath?: string;
  editable?: boolean;
  /** Render the floating block gutter controls in edit mode. */
  showBlockHandles?: boolean;
  /** Render the bubble/slash/mention helpers and link popovers. */
  showTools?: boolean;
  /** Receives the live editor once it is mounted. */
  onEditor?: (editor: Editor) => void;
  className?: string;
}

function makeNote(path: string, title: string, body: string, tags: string[]): NoteData {
  const preview = body
    .replace(/[#*`\[\]_-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return {
    id: path,
    path,
    title,
    tags,
    created: UPDATED,
    updated: UPDATED,
    body,
    preview,
    properties: { status: "none", yaml: "", entries: [] },
  };
}

function seedStore(notePath: string, content: string, editable: boolean) {
  const notes = STATIC_NOTES.map(({ path, title, tags }) =>
    makeNote(path, title, path === notePath ? content : (SAMPLE_BODIES[path] ?? ""), tags),
  );
  const activeNote =
    notes.find((note) => note.path === notePath) ??
    makeNote(notePath, notePath.replace(/\.(md|markdown|mdx)$/i, "").split("/").pop() ?? notePath, content, []);
  const allNotes = notes.some((note) => note.path === notePath) ? notes : [...notes, activeNote];
  const noteCache = Object.fromEntries(allNotes.map((note) => [note.path, note]));
  const entries: VaultEntry[] = allNotes.map((note) => ({
    id: note.path,
    name: note.title,
    path: note.path,
    is_dir: false,
    children: [],
    modified: note.updated,
    created_at: note.created,
    tags: note.tags,
  }));
  const idToPath = Object.fromEntries(allNotes.map((note) => [note.path, note.path]));

  useStore.setState({
    target: { kind: "folder", path: NOTES_ROOT },
    activeNote,
    noteCache,
    entries,
    idToPath,
    noteEditMode: { [notePath]: editable },
    isRawMode: { [notePath]: false },
    noteLoadErrors: {},
    noteScrollPositions: {},
    isVaultLoaded: true,
    isVaultLoading: false,
    vaultError: null,
    workspaceReady: true,
    workspaceError: null,
    tags: [
      { name: "notes", count: 2 },
      { name: "editor", count: 1 },
      { name: "planning", count: 1 },
    ],
    tocOpen: { [notePath]: false },
    referencesOpen: { [notePath]: false },
    mermaidFullscreenOpen: false,
    focusTitlePath: null,
    sidebarQuery: "",
    activeTagFilters: [],
    searchResults: [],
  });
}

/** Sonner follows the Storybook mode toolbar, as it does the app's root mode. */
function StoryToaster() {
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.getAttribute("data-mode") === "light" ? "light" : "dark",
  );
  useEffect(() => {
    const sync = () =>
      setTheme(document.documentElement.getAttribute("data-mode") === "light" ? "light" : "dark");
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode"] });
    return () => observer.disconnect();
  }, []);
  return <Toaster className="toaster group" theme={theme} position="top-right" closeButton />;
}

/**
 * A real TipTap editor with the app's extensions and styles, seeded with a
 * small mock vault. Used by the editor block stories.
 */
export function EditorHarness({
  content,
  notePath = "Editor blocks.md",
  editable = true,
  showBlockHandles = true,
  showTools = true,
  onEditor,
  className,
}: EditorHarnessProps) {
  const seeded = useRef(false);
  if (!seeded.current) {
    seeded.current = true;
    seedStore(notePath, content, editable);
  }

  const scrollRef = useRef<HTMLDivElement>(null);
  const onEditorRef = useRef(onEditor);
  onEditorRef.current = onEditor;

  const blockControls = useMemo(createBlockDragHandleExtension, []);
  const editorExtensions = useMemo(
    () => [...extensions, blockControls.extension],
    [blockControls],
  );

  const editor = useEditor({
    extensions: editorExtensions,
    content,
    editable,
    editorProps: {
      attributes: { class: "tiptap-editor" },
    },
    onCreate: ({ editor: created }) => {
      (created.storage as { paneNote?: { path: string | null } }).paneNote!.path = notePath;
    },
  });

  useEffect(() => {
    if (!editor) return;
    (editor.storage as { paneNote?: { path: string | null } }).paneNote!.path = notePath;
    editor.setEditable(editable);
    useStore.setState({
      noteEditMode: { [notePath]: editable },
      activeNote: useStore.getState().noteCache[notePath] ?? useStore.getState().activeNote,
    });
  }, [editor, editable, notePath]);

  useEffect(() => {
    if (editor) onEditorRef.current?.(editor);
  }, [editor]);

  return (
    <TooltipProvider disableHoverableContent>
      <div
        className={cn(
          "@container/pane relative flex min-h-0 flex-col bg-background text-foreground",
          className ?? "h-screen",
        )}
      >
        <div id="note-fullview-portal" className="pointer-events-none absolute inset-0 z-50 overflow-hidden" />
        <div id="note-overlay-portal" className="pointer-events-none absolute inset-0 z-40 overflow-hidden" />
        {editor && editable && showBlockHandles && (
          <BlockHandles editor={editor} blockControls={blockControls} />
        )}
        <div
          ref={scrollRef}
          className="note-scroll min-h-0 flex-1 overflow-auto px-16 py-8 @[46rem]/pane:px-24"
        >
          <div className="mx-auto max-w-215">
            {editor && showTools && <EditorTools editor={editor} scrollRef={scrollRef} />}
            <EditorContent editor={editor} className="tiptap-editor-host" />
            {editor && editable && <TableControls editor={editor} />}
          </div>
        </div>
      </div>
      <StoryToaster />
    </TooltipProvider>
  );
}
