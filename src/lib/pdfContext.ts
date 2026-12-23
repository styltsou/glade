import type { AssistantSnapshot } from "@/lib/assistant";

/** What an open PDF viewer can tell the chat: the page in view and any selected text. */
export interface PdfReader {
  path: string;
  /** 1-based page in view, and the page count; null before the document opens. */
  place(): { page: number; pages: number } | null;
  selected(): Promise<string>;
}

const readers = new Set<PdfReader>();

export function registerPdfReader(reader: PdfReader): () => void {
  readers.add(reader);
  return () => { readers.delete(reader); };
}

/** The most recently opened viewer showing `path` (a PDF can be open in two panes). */
export function pdfReaderFor(path: string): PdfReader | undefined {
  let found: PdfReader | undefined;
  for (const reader of readers) if (reader.path === path) found = reader;
  return found;
}

export function pdfTitle(path: string): string {
  return path.split("/").pop() || path;
}

/**
 * A PDF goes to the agent as its path, never its text: agents read files with their own tools.
 * An open viewer adds the page in view and the selected text.
 */
export async function pdfSnapshot(scope: string, path: string, title = pdfTitle(path)): Promise<AssistantSnapshot> {
  const reader = pdfReaderFor(path);
  const place = reader?.place() ?? null;
  const selected = reader ? await reader.selected().catch(() => "") : "";
  return {
    scope, path, title, content: "", selected, document: "", from: 0, to: 0, editable: false, raw: false, blocked: false,
    pdf: place ? { page: place.page, pages: place.pages } : {},
  };
}
