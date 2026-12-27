import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { baseName } from "@/lib/paths";
import { activeTab } from "@/lib/tabs";
import type { PageArea } from "@/lib/pdfEngine";
import { useStore } from "@/store";
import type { NoteData } from "@/types";

/** A table the text couldn't hold, to show as a picture of its page. */
interface PdfTable extends PageArea {
  /** The line that stands for it in the Markdown. */
  token: string;
  alt: string;
  /** The table as text, for when it can't be drawn. */
  markdown: string;
}

type PdfText =
  | { kind: "text"; markdown: string; tables: PdfTable[]; unreadablePages: number[] }
  | { kind: "scanned" }
  | { kind: "locked" };

/** "3", "3 and 5", "3–6 and 9": page numbers with their runs closed up. */
export function pageRanges(pages: number[]): string {
  const runs: [number, number][] = [];
  for (const page of pages) {
    const last = runs[runs.length - 1];
    if (last && page === last[1] + 1) last[1] = page;
    else runs.push([page, page]);
  }
  const shown = runs.map(([from, to]) => (from === to ? `${from}` : to === from + 1 ? `${from}, ${to}` : `${from}–${to}`));
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** The Markdown with each table's line replaced by its picture, or its text when it has none. */
export function placeTables(markdown: string, tables: PdfTable[], hrefs: (string | null)[]): string {
  const blocks = new Map(
    tables.map((table, index) => {
      const href = hrefs[index];
      return [
        table.token,
        href
          ? `![${table.alt.replace(/[[\]\\]/g, "\\$&")}](${href})`
          : `${table.markdown}\n\n> Check this table against page ${table.page} of the PDF: some of it may be missing.`,
      ];
    }),
  );
  return markdown.split("\n").map((line) => blocks.get(line) ?? line).join("\n");
}

/** Draws the tables and saves them where pasted images go. Null for each that didn't work out. */
async function saveTables(pdf: string, tables: PdfTable[]): Promise<(string | null)[]> {
  if (tables.length === 0) return [];
  try {
    // The engine is large; only a PDF with such tables needs it here.
    const { drawPageAreas } = await import("@/lib/pdfEngine");
    const bytes = new Uint8Array(await invoke<ArrayBuffer>("read_pdf", { path: pdf }));
    const pictures = await drawPageAreas(bytes, tables);
    // Named after the note to come, in the same folder.
    const note = pdf.replace(/\.[^./\\]+$/, ".md");
    const hrefs: (string | null)[] = [];
    for (const picture of pictures) {
      hrefs.push(
        picture &&
          (await invoke<string>("save_pasted_image", new Uint8Array(await picture.arrayBuffer()), {
            headers: { "x-note": encodeURIComponent(note), "x-ext": "png" },
          }).catch(() => null)),
      );
    }
    return hrefs;
  } catch {
    return tables.map(() => null);
  }
}

const working = new Set<string>();

/** Make a Markdown note from a PDF's text, next to it, and open it. The PDF is only read. */
export async function createNoteFromPdf(path: string): Promise<void> {
  if (working.has(path)) return;
  working.add(path);
  const name = baseName(path);
  const { target } = useStore.getState();
  // Another folder opened meanwhile: the path would mean another place.
  const left = () => useStore.getState().target !== target;
  const progress = toast.loading(`Creating a note from ${name}…`);
  try {
    const text = await invoke<PdfText>("convert_pdf", { path });
    if (left()) return void toast.dismiss(progress);
    if (text.kind === "scanned") {
      toast.error("This PDF has no text to copy", { id: progress, description: "Its pages are scanned pictures, which Glade can't read." });
      return;
    }
    if (text.kind === "locked") {
      toast.error("This PDF is locked", { id: progress, description: "Glade can't take the text of a PDF that needs a password." });
      return;
    }
    const hrefs = await saveTables(path, text.tables);
    if (left()) return void toast.dismiss(progress);
    const note = await invoke<NoteData>("create_pdf_note", { path, content: placeTables(text.markdown, text.tables, hrefs) });
    if (left()) return void toast.dismiss(progress);

    const store = useStore.getState();
    store.addCreatedNote(note);
    // Beside the PDF where it is on screen, else in a tab of its own.
    const group = store.tabsState.groups.findIndex((_, index) => activeTab({ ...store.tabsState, focused: index }).path === path);
    if (group >= 0) store.focusGroup(group);
    await store.openNote(note.path, group >= 0 ? "side" : "tab", note);

    const skipped = text.unreadablePages;
    if (skipped.length === 0) toast.success("Note created", { id: progress, description: baseName(note.path) });
    else {
      toast.warning(`Note created without ${skipped.length === 1 ? "page" : "pages"} ${pageRanges(skipped)}`, {
        id: progress,
        description: `${skipped.length === 1 ? "It is a scanned picture" : "They are scanned pictures"}, which Glade can't read.`,
      });
    }
  } catch (error) {
    toast.error("Couldn't create the note", { id: progress, description: String(error).replace(/^(Error|Internal error|Invalid path): /, "") });
  } finally {
    working.delete(path);
  }
}
