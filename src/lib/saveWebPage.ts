import { invoke } from "@tauri-apps/api/core";
import { hasText, loadConverter, pageImages, pageKey, noteSource, pageNote, readWebPage, type PageLink, type PageNote, type SavedPages, type WebPage } from "./webPage";

/** Gentle on the site, and still quick. */
const PAGES_AT_ONCE = 3;

/** Fetch a page and find its article. Rejects with a message to show. */
export async function fetchWebPage(url: string): Promise<WebPage> {
  const [converter, fetched] = await Promise.all([loadConverter(), invoke<{ url: string; html: string }>("fetch_web_page", { url })]);
  const page = readWebPage(converter, fetched.html, fetched.url);
  if (!hasText(page)) throw "No article was found on this page. It may need you to sign in, or load its text with scripts. You can copy the text in your browser and paste it here instead.";
  return page;
}

export interface SaveProgress {
  step: "reading" | "saving";
  done: number;
  total: number;
}

export interface SaveOptions {
  /** Where the notes go; the folder's root when missing. */
  folder?: string;
  signal: AbortSignal;
  onProgress: (progress: SaveProgress) => void;
  /** The note that was given the link, which becomes the first page. */
  own: OwnNote;
  /** Change a note saved here, if it still is as it was written. */
  rewrite: (path: string, before: PageNote, note: PageNote) => Promise<unknown>;
}

export interface OwnNote {
  /** Where it is now; null once it is gone. */
  path: () => string | null;
  /** Someone named the file, so it stays where it is. Otherwise it is named after the page. */
  keepsName: (path: string) => boolean;
  /** There is still nothing else in it. */
  holdsLink: (path: string) => Promise<boolean>;
  move: (from: string, to: string) => Promise<boolean>;
  /** Resolves to false if there was something else in it by then. */
  replace: (path: string, note: PageNote) => Promise<boolean>;
}

export interface SaveResult {
  /** The first page's note; null when stopped before it was written. */
  path: string | null;
  /** That is the note that had the link, not a new one beside it. */
  inPlace: boolean;
  saved: number;
  /** Linked pages that couldn't be read. */
  failed: PageLink[];
}

/**
 * Turn a note into a page, with its images. With linked pages, all of them go into a new
 * folder named after the first, and the links between them point at the notes. A note that
 * was changed meanwhile is left alone, and the page gets a new one.
 */
export async function saveWebPages(first: WebPage, linked: PageLink[], { folder, signal, onProgress, own, rewrite }: SaveOptions): Promise<SaveResult> {
  const read: (WebPage | null)[] = linked.map(() => null);
  const failed: PageLink[] = [];
  let next = 0;
  let done = 0;
  const reader = async () => {
    while (next < linked.length && !signal.aborted) {
      const i = next++;
      try {
        read[i] = await fetchWebPage(linked[i].url);
      } catch {
        failed.push(linked[i]);
      }
      onProgress({ step: "reading", done: ++done, total: linked.length });
    }
  };
  if (linked.length) onProgress({ step: "reading", done: 0, total: linked.length });
  await Promise.all(Array.from({ length: PAGES_AT_ONCE }, reader));
  if (signal.aborted) return { path: null, inPlace: false, saved: 0, failed };

  // Two addresses may have led to one page.
  const pages = new Map([[pageKey(first.url), first]]);
  const alias = new Map<string, WebPage>();
  read.forEach((page, i) => {
    if (!page) return;
    const key = pageKey(page.url);
    if (!pages.has(key)) pages.set(key, page);
    alias.set(pageKey(linked[i].url), pages.get(key)!);
  });
  const list = [...pages.values()];
  const plan = (titles: string[], group: boolean, into = folder) => invoke<string[]>("plan_web_notes", { folder: into ?? null, titles, group });
  const paths = await plan(list.map((page) => page.title), list.length > 1);
  const planned = paths[0];
  const usable = async () => {
    const at = own.path();
    return at !== null && (await own.holdsLink(at)) ? at : null;
  };
  const at = await usable();
  if (at !== null && own.keepsName(at)) paths[0] = at;

  const notes: SavedPages["notes"] = new Map();
  const place = () => {
    list.forEach((page, i) => notes.set(pageKey(page.url), { page, path: paths[i] }));
    for (const [key, page] of alias) notes.set(key, { page, path: paths[list.indexOf(page)] });
  };
  place();

  const converter = await loadConverter();
  const written: { note: PageNote; images: Map<string, string> }[] = [];
  let inPlace = false;

  /** Make the note with the link the page. Null when it can't be, any more. */
  const takeOwn = async (write: () => PageNote): Promise<PageNote | null> => {
    const from = await usable();
    if (from === null || (from !== paths[0] && !(await own.move(from, paths[0])))) return null;
    const note = write();
    return (await own.replace(paths[0], note)) ? note : null;
  };

  for (const [i, page] of list.entries()) {
    if (signal.aborted) break;
    onProgress({ step: "saving", done: i, total: list.length });
    const urls = pageImages(page);
    const files = urls.length ? await invoke<(string | null)[]>("save_web_images", { note: paths[i], page: page.url, urls }) : [];
    if (signal.aborted) break;
    // An image that couldn't be had stays a link to the web.
    const images = new Map(urls.flatMap((url, n) => (files[n] ? [[url, files[n]] as [string, string]] : [])));
    const write = () => pageNote(converter, page, paths[i], { notes }, images);
    let note = i === 0 ? await takeOwn(write) : null;
    if (note) inPlace = true;
    else if (signal.aborted) break;
    else {
      if (i === 0 && (paths[0] !== planned || own.path() === planned)) {
        // That name belongs to the note that is left alone.
        [paths[0]] = await plan([page.title], false, planned.includes("/") ? planned.slice(0, planned.lastIndexOf("/")) : undefined);
        place();
      }
      note = write();
      await invoke("create_note_with", { path: paths[i], content: noteSource(note) });
    }
    written.push({ note, images });
  }

  // Stopped on the way: links to the pages that weren't saved go to the web after all.
  if (written.length && written.length < list.length) {
    for (const [key, { page }] of notes) if (list.indexOf(page) >= written.length) notes.delete(key);
    for (const [i, { note, images }] of written.entries()) {
      const now = pageNote(converter, list[i], paths[i], { notes }, images);
      if (now.body !== note.body) await rewrite(paths[i], note, now);
    }
  }
  return { path: written.length ? paths[0] : null, inPlace, saved: written.length, failed };
}
