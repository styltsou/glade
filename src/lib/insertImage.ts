import type { Editor } from "@tiptap/react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { confirmDialog } from "@/components/ConfirmDialog";
import { toast } from "sonner";
import { useStore } from "@/store";
import { encodePath, isAbsolutePath, readableHref, relativeLink } from "@/lib/links";
import { imageCount, isPictureParagraph } from "@/lib/imageGrid";
import type { ImageSpot } from "@/components/editor/blocks/imagePointerDrag";

export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"];

export const isImagePath = (p: string) => IMAGE_EXTENSIONS.includes(p.split(".").pop()?.toLowerCase() ?? "");

function noteAbsolute(notePath: string): string {
  const { target } = useStore.getState();
  return isAbsolutePath(notePath) ? notePath : `${target?.path ?? ""}/${notePath}`;
}

/** Whether a file lives inside the folder open in this window. */
function insideOpenFolder(path: string): boolean {
  const { target } = useStore.getState();
  return target?.kind === "folder" && path.startsWith(`${target.path.replace(/\/$/, "")}/`);
}

const altFor = (path: string) => (path.split("/").pop() ?? "").replace(/\.[^.]+$/, "");

/**
 * Links for image files chosen or dropped. Files inside the open folder are
 * linked where they are; for files elsewhere the user decides once whether to
 * copy them next to the note (like a paste) or link to the originals.
 */
export async function linkImageFiles(notePath: string, files: string[]): Promise<{ src: string; alt: string }[] | null> {
  const outside = files.filter((f) => !insideOpenFolder(f));
  let copy = false;
  if (outside.length > 0) {
    const what = outside.length === 1 ? "This image is" : `${outside.length} images are`;
    copy = await confirmDialog({
      title: "Add image",
      message: `${what} outside the open folder. Copy ${outside.length === 1 ? "it" : "them"} next to the note so the note keeps working if the original moves?`,
      confirmLabel: "Copy",
      cancelLabel: outside.length === 1 ? "Link to original" : "Link to originals",
    });
  }
  const from = noteAbsolute(notePath);
  const out: { src: string; alt: string }[] = [];
  for (const file of files) {
    if (copy && !insideOpenFolder(file)) {
      out.push({ src: await invoke<string>("import_image_file", { note: notePath, src: file }), alt: altFor(file) });
    } else {
      out.push({ src: relativeLink(from, file), alt: altFor(file) });
    }
  }
  return out;
}

export type NewImage = { src: string; alt: string };

/**
 * Several images make a grid: one paragraph, as images on consecutive lines are
 * in markdown. Dropped beside an image, or added with the caret in a grid, they join it.
 */
export function insertImages(editor: Editor, images: NewImage[], pos?: number, beside?: ImageSpot | null) {
  const nodes = images.flatMap((attrs, i) => [...(i > 0 ? [{ type: "text", text: " " }] : []), { type: "image", attrs }]);
  const chain = editor.chain().focus();
  const { selection } = editor.state;
  const inGrid = pos === undefined && selection.empty && isPictureParagraph(selection.$from.parent) && imageCount(selection.$from.parent) > 1;
  // The note may have changed since the drop, while a question was on screen.
  const spot = beside && beside.at <= editor.state.doc.content.size && isPictureParagraph(editor.state.doc.resolve(beside.at).parent) ? beside.at : undefined;
  const at = spot ?? (inGrid ? selection.from : undefined);
  if (at !== undefined) {
    const $at = editor.state.doc.resolve(at);
    const space = { type: "text", text: " " };
    const lead = $at.nodeBefore && !$at.nodeBefore.isText ? [space] : [];
    const trail = $at.nodeAfter && !$at.nodeAfter.isText ? [space] : [];
    chain.insertContentAt(at, [...lead, ...nodes, ...trail]).run();
    return;
  }
  const paragraph = { type: "paragraph", content: nodes };
  if (pos === undefined) chain.insertContent(paragraph).run();
  else chain.insertContentAt(pos, paragraph).run();
}

/** The slash-menu command: pick image files. */
export async function pickImage(editor: Editor, notePath: string | null | undefined): Promise<void> {
  if (!notePath) return;
  const selected = await open({ multiple: true, filters: [{ name: "Images", extensions: IMAGE_EXTENSIONS }] });
  const files = typeof selected === "string" ? [selected] : (selected ?? []);
  if (files.length > 0) await addImageFiles(editor, notePath, files);
}

/** Files dropped from the file manager (paths from the native drop event). */
export async function addImageFiles(editor: Editor, notePath: string, files: string[], pos?: number, beside?: ImageSpot | null): Promise<void> {
  try {
    const images = await linkImageFiles(notePath, files);
    if (images?.length) insertImages(editor, images, pos, beside);
  } catch {
    toast.error(files.length === 1 ? "Couldn't add the image" : "Couldn't add the images");
  }
}

/** An image as Markdown, for text that isn't edited through the rich editor. */
export function imageMarkdown({ src, alt }: NewImage): string {
  const destination = readableHref(src).replace(/[\s()]/g, (char) => encodePath(char));
  return `![${alt.replace(/[\[\]]/g, "\\$&")}](${destination})`;
}

/** Save image data from the clipboard next to the note, and return the links to it. */
export async function savePastedImages(notePath: string, files: Blob[]): Promise<NewImage[]> {
  const images: NewImage[] = [];
  for (const file of files) {
    const ext = (file.type.split("/")[1] ?? "png").replace("jpeg", "jpg").replace(/\+.*$/, "");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const src = await invoke<string>("save_pasted_image", bytes, {
      headers: { "x-note": encodeURIComponent(notePath), "x-ext": ext },
    });
    images.push({ src, alt: "" });
  }
  return images;
}

/** Image data from the clipboard: saved next to the note, then linked. */
export async function addPastedImages(editor: Editor, notePath: string, files: Blob[] | Promise<Blob[]>): Promise<void> {
  try {
    insertImages(editor, await savePastedImages(notePath, await files));
  } catch {
    toast.error("Couldn't save the pasted image");
  }
}

/**
 * The images behind `blob:` addresses. WebKitGTK tells a paste nothing about a copied image:
 * no type and no file. It only puts it into what can be edited, under an address that
 * is gone once the window closes and must never reach a file.
 */
export const readBlobs = (addresses: string[]): Promise<Blob[]> =>
  Promise.all(addresses.map(async (address) => (await fetch(address)).blob()));

/** The image, when that is all there is in some HTML, as when one is copied from a web page. */
function loneImage(html: string): NewImage | null {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  const images = body.querySelectorAll("img");
  const src = images[0]?.getAttribute("src") ?? "";
  return images.length === 1 && !body.textContent?.trim() && /^https?:/i.test(src) ? { src, alt: images[0].alt } : null;
}

/**
 * The images in a paste into a plain text field, which shows none by itself. Null when it is
 * text. To be called at once, as the field may have to lend its place to something that takes them.
 */
export function pastedImages(event: ClipboardEvent, field: HTMLElement, notePath: string): Promise<NewImage[]> | null {
  const data = event.clipboardData;
  if (!data) return null;
  const files = Array.from(data.files).filter((file) => file.type.startsWith("image/"));
  const web = data.types.includes("text/html") ? loneImage(data.getData("text/html")) : null;
  // Other rich content is pasted as text, as in notes.
  if (data.types.includes("text/html") && !web) return null;
  if (files.length || web) {
    event.preventDefault();
    return files.length ? savePastedImages(notePath, files) : Promise.resolve([web!]);
  }
  if (data.types.length) return null;
  const catcher = document.createElement("div");
  catcher.contentEditable = "true";
  catcher.style.cssText = "position: fixed; left: -10000px; top: 10px";
  field.parentElement!.append(catcher);
  catcher.focus();
  return new Promise<string[]>((resolve) => setTimeout(() => {
    resolve([...catcher.querySelectorAll("img")].map((image) => image.src).filter((src) => src.startsWith("blob:")));
    catcher.remove();
  }, 50)).then(readBlobs).then((blobs) => savePastedImages(notePath, blobs));
}
