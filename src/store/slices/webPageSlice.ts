import { StateCreator } from "zustand";
import { toast } from "sonner";
import { dirName, isUntitled } from "@/lib/paths";
import { fetchWebPage, saveWebPages, type SaveProgress } from "@/lib/saveWebPage";
import { sendWebPageTitle } from "@/lib/pasteWebPage";
import type { PageLink, WebPage } from "@/lib/webPage";
import type { StoreState } from "../index";

export type WebPageStage =
  | { name: "address"; error?: string }
  /** Save the page? It is read meanwhile, for its title, and to have it at hand. */
  | { name: "offer"; read: { page: WebPage } | { error: unknown } | null }
  | { name: "reading" }
  | { name: "failed"; error: string }
  | { name: "linked"; page: WebPage }
  | { name: "saving"; progress: SaveProgress | null };

/** A note with a web page's link, that is or may be becoming that page. */
export interface WebPageRun {
  url: string;
  /** What the note holds meanwhile. If it no longer does, the note is left alone. */
  link: string;
  /** The address was typed in the card, so it is given back to correct when it fails. */
  typed: boolean;
  stage: WebPageStage;
  stop: AbortController;
}

export interface WebPageSlice {
  /** By note. Kept here, not in the note's pane, so it goes on while another note is shown. */
  webPages: Record<string, WebPageRun>;
  /** Make a note and ask in it for an address. */
  askWebPage: (folder?: string) => Promise<void>;
  /** Read the page whose link was just put in a note, and offer to save it unless that was asked for. */
  readWebPage: (path: string, url: string, link: string) => Promise<void>;
  /** Yes to the offer. */
  acceptWebPage: (path: string) => Promise<void>;
  saveWebPage: (path: string, linked: PageLink[]) => Promise<void>;
  /** Forget the page and leave the note as it is. */
  dropWebPage: (path: string) => void;
}

const errorText = (e: unknown) => String(e).replace(/^[A-Za-z ]*[Ee]rror: |^Invalid path: /, "");
const pages = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;

export const createWebPageSlice: StateCreator<StoreState, [], [], WebPageSlice> = (set, get) => {
  /** The note may be renamed while its page is read. */
  const pathOf = (stop: AbortController) => Object.entries(get().webPages).find(([, run]) => run.stop === stop)?.[0] ?? null;
  const show = (stop: AbortController, stage: WebPageStage) => {
    const path = pathOf(stop);
    if (path !== null) set((s) => ({ webPages: { ...s.webPages, [path]: { ...s.webPages[path], stage } } }));
  };
  const forget = (stop: AbortController) => {
    const path = pathOf(stop);
    if (path !== null) set((s) => ({ webPages: Object.fromEntries(Object.entries(s.webPages).filter(([p]) => p !== path)) }));
  };
  const fail = (stop: AbortController, e: unknown) => {
    const path = pathOf(stop);
    if (stop.signal.aborted || path === null) return;
    const error = errorText(e);
    show(stop, get().webPages[path].typed ? { name: "address", error } : { name: "failed", error });
  };

  /** The page is here and wanted: ask about the ones it links to, if any. */
  const proceed = async (stop: AbortController, page: WebPage) => {
    show(stop, { name: "linked", page });
    const path = pathOf(stop);
    if (path !== null && page.linked.article.length + page.linked.nearby.length === 0) await get().saveWebPage(path, []);
  };
  /** The link reads as the page's title, instead of its address. */
  const nameLink = (stop: AbortController, title: string) => {
    const path = pathOf(stop);
    if (path === null) return;
    const run = get().webPages[path];
    const changed = sendWebPageTitle(path, run.url, title);
    // With anything else in the note, it stays a note that was changed.
    if (changed?.from.trim() === run.link.trim()) set((s) => ({ webPages: { ...s.webPages, [path]: { ...s.webPages[path], link: changed.to } } }));
  };

  return {
    webPages: {},

    askWebPage: async (folder) => {
      const path = await get().createNote(folder);
      if (path === null) return;
      set((s) => ({
        focusTitlePath: null,
        webPages: { ...s.webPages, [path]: { url: "", link: "", typed: true, stage: { name: "address" }, stop: new AbortController() } },
      }));
    },

    readWebPage: async (path, url, link) => {
      const before = get().webPages[path];
      before?.stop.abort();
      const stop = new AbortController();
      // An address typed in the card, or a second try: it was asked for already.
      const stage: WebPageStage = before?.typed || before?.stage.name === "failed" ? { name: "reading" } : { name: "offer", read: null };
      set((s) => ({ webPages: { ...s.webPages, [path]: { url, link, typed: before?.typed ?? false, stage, stop } } }));
      const offered = () => {
        const now = pathOf(stop);
        return now !== null && get().webPages[now].stage.name === "offer";
      };
      try {
        const page = await fetchWebPage(url);
        if (stop.signal.aborted) return;
        nameLink(stop, page.title);
        if (offered()) show(stop, { name: "offer", read: { page } });
        else await proceed(stop, page);
      } catch (e) {
        // Nobody asked for the page yet, so what is wrong with it can wait.
        if (offered()) show(stop, { name: "offer", read: { error: e } });
        else fail(stop, e);
      }
    },

    acceptWebPage: async (path) => {
      const run = get().webPages[path];
      if (run?.stage.name !== "offer") return;
      const { read } = run.stage;
      if (!read) show(run.stop, { name: "reading" });
      else if ("page" in read) await proceed(run.stop, read.page);
      else fail(run.stop, read.error);
    },

    saveWebPage: async (path, linked) => {
      const run = get().webPages[path];
      if (run?.stage.name !== "linked") return;
      const { stop, link, stage: { page } } = run;
      const target = get().target;
      show(stop, { name: "saving", progress: null });
      try {
        const result = await saveWebPages(page, linked, {
          folder: path.includes("/") ? dirName(path) : undefined,
          signal: stop.signal,
          onProgress: (progress) => {
            // The window went on to another folder: these notes belong to the first.
            if (get().target !== target) stop.abort();
            else show(stop, { name: "saving", progress });
          },
          own: {
            path: () => pathOf(stop),
            keepsName: (at) => !isUntitled(at),
            holdsLink: async (at) => (await get().noteText(at))?.trim() === link.trim(),
            move: async (from, to) => (await get().moveEntry(from, to, true)) === null,
            replace: (at, note) => get().replaceNote(at, link, note),
          },
          rewrite: (at, before, note) => get().replaceNote(at, before.body, note),
        });
        if (get().target !== target) return;
        forget(stop);
        // An article to read, whose links open with a click.
        if (result.inPlace && result.path !== null) get().setNoteEditMode(result.path, false);
        if (result.saved) await get().refreshTree();
        if (stop.signal.aborted) {
          if (result.saved) toast(`Stopped after saving ${pages(result.saved)}`);
          return;
        }
        const saved = result.path;
        if (saved !== null && get().activeNote?.path !== saved) {
          toast.success(result.inPlace ? `Saved “${page.title}”` : `Saved “${page.title}” as a new note`, {
            description: result.inPlace ? undefined : "The note with the link was changed meanwhile, so it was left alone.",
            action: { label: "Open", onClick: () => void get().linkNavigate(saved) },
          });
        }
        if (result.failed.length) {
          toast.warning(`Couldn't save ${pages(result.failed.length)}`, { description: result.failed.map((l) => l.text).join(", ") });
        }
      } catch (e) {
        if (get().target !== target) return;
        fail(stop, e);
        // Pages written before the one that failed.
        void get().refreshTree();
      }
    },

    dropWebPage: (path) => {
      const run = get().webPages[path];
      if (!run) return;
      run.stop.abort();
      forget(run.stop);
    },
  };
};
