import { useStore } from "@/store";
import { isAbsolutePath } from "./links";

/**
 * Asks the editor showing a note to put a web page's link in it and offer to turn the note
 * into that page. Sent by the title field and by the card's own address field. The editor
 * that does sets `handled`.
 */
export const WEB_PAGE_EVENT = "glade:web-page";

export interface WebPageDetail {
  path: string;
  url: string;
  handled: boolean;
}

/** Returns whether an editor took it. */
export function sendWebPage(path: string, url: string): boolean {
  const detail: WebPageDetail = { path, url, handled: false };
  window.dispatchEvent(new CustomEvent(WEB_PAGE_EVENT, { detail }));
  return detail.handled;
}

/** Asks the editor showing a note to give a web page's bare link the page's title as its text. */
export const WEB_PAGE_TITLE_EVENT = "glade:web-page-title";

export interface WebPageTitleDetail {
  path: string;
  url: string;
  title: string;
  /** What the note says before and after, once an editor did. */
  changed: { from: string; to: string } | null;
}

export function sendWebPageTitle(path: string, url: string, title: string): WebPageTitleDetail["changed"] {
  const detail: WebPageTitleDetail = { path, url, title, changed: null };
  window.dispatchEvent(new CustomEvent(WEB_PAGE_TITLE_EVENT, { detail }));
  return detail.changed;
}

/**
 * The address, if that is all the pasted text is and the note can become its page. Not a note
 * outside the open folder, which has no place for images and more notes.
 */
export function pastedWebPage(text: string, path: string): string | null {
  const url = text.trim();
  return /^https?:\/\/[^\s/]+\S*$/i.test(url) && useStore.getState().target?.kind === "folder" && !isAbsolutePath(path) ? url : null;
}
