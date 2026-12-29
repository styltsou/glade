import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { useStore } from "@/store";
import { dirName, isPdfPath } from "@/lib/paths";
import { encodePath, isOpenableWebHref, wikiTarget } from "@/lib/links";
import { stripLineNumber, webAddress } from "@/lib/autolink";
import { linkSection } from "@/lib/headingAnchors";

export interface LinkInfo {
  href: string;
  kind: "web" | "anchor" | "inside" | "outside" | "missing" | "image" | "file";
  abs: string | null;
  rel: string | null;
  /** Where a schemeless web link (`www.x.com`) really goes. */
  url?: string;
  /** Last modified time of an existing target. */
  modified?: string | null;
}

/**
 * What each link points at. An existing file always wins; a schemeless link to
 * nothing on disk that is clearly an address (`www.x.com`) is a web link.
 */
export async function classifyLinks(from: string, hrefs: string[]): Promise<LinkInfo[]> {
  const infos = await invoke<LinkInfo[]>("classify_links", { from, hrefs: hrefs.map(stripLineNumber) });
  return infos.map((info, i) => {
    const href = hrefs[i];
    if ((info.kind === "missing" || info.kind === "web") && !isOpenableWebHref(href)) {
      const url = webAddress(href);
      if (url) return { ...info, href, kind: "web", url };
    }
    return { ...info, href };
  });
}

/** The href to store for what was typed into a link field. */
export async function resolveTypedHref(input: string, from: string | null): Promise<string> {
  const text = input.trim();
  if (wikiTarget(text) !== null) return text;
  if (isOpenableWebHref(text)) return text.replace(/\s/g, "%20");
  const url = webAddress(text, { typedAsLink: true });
  if (url) {
    if (!from) return url;
    try {
      const [info] = await classifyLinks(from, [text]);
      if (info.kind === "missing" || info.kind === "web") return url;
    } catch {
      return url;
    }
  }
  // A path: markdown can't hold spaces in a destination, and line numbers aren't part of the file.
  return stripLineNumber(text).replace(/\s+/g, (space) => encodePath(space));
}

/** Follow a link from the active note. Never executes anything. */
export async function openLink(href: string, modifier: boolean, fromPath?: string, mode: "active" | "tab" | "side" = "active"): Promise<void> {
  const store = useStore.getState();
  const from = fromPath ?? store.activeNote?.path;
  if (!from) return;

  let info: LinkInfo;
  try {
    [info] = await classifyLinks(from, [href]);
  } catch {
    return;
  }

  switch (info.kind) {
    case "web": {
      const url = info.url ?? href;
      if (isOpenableWebHref(url)) await openUrl(url);
      break;
    }
    case "anchor":
      store.showSection(from, linkSection(href));
      break;
    case "inside":
      store.showSection(info.rel!, linkSection(href));
      if (mode === "active") store.linkNavigate(info.rel!);
      else void store.openNote(info.rel!, mode);
      break;
    case "outside":
      // Plain click: view it here as a loose file. Modifier: open its folder.
      if (mode === "active" && modifier) {
        store.openPath(dirName(info.abs!));
        break;
      }
      store.showSection(info.abs!, linkSection(href));
      if (mode !== "active") void store.openNote(info.abs!, mode);
      else store.linkNavigate(info.abs!);
      break;
    case "missing":
      if (/\.(md|markdown|mdx)$/i.test(info.abs ?? "")) {
        store.setMissingLink({ from, href: stripLineNumber(href), abs: info.abs!, outside: info.rel === null });
      } else {
        toast("File not found");
      }
      break;
    case "image":
    case "file":
      if (info.abs && isPdfPath(info.abs)) {
        await store.openNote(info.rel ?? info.abs, mode);
        break;
      }
      // Reveal in the file manager; never open or run the file.
      await invoke("plugin:opener|reveal_item_in_dir", { paths: [info.abs] }).catch(() => {});
      break;
    default:
      break;
  }
}
