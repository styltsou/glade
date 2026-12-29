import { useEffect } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { Editor } from "@tiptap/react";
import { imageSpot } from "@/components/editor/blocks/imagePointerDrag";
import { addImageFiles, isImagePath } from "@/lib/insertImage";
import { DROP_IMAGES } from "@/components/board/CardInput";

/** A card on a board, and one being written, which take images as Markdown. */
const CARDS = '[data-card-input], [data-drag-id^="k:"]';

/**
 * Image files dropped from the file manager onto a note. The native drop event
 * (which the webview uses instead of HTML drops) gives paths and a position,
 * so find the editor under the pointer and insert there.
 */
export function useImageDrop(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    /** The card the files are over, marked with `data-drop`: on a board it must be clear which one it is. */
    let over: Element | null = null;
    let images = false;
    const mark = (card: Element | null) => {
      if (card === over) return;
      over?.removeAttribute("data-drop");
      card?.setAttribute("data-drop", "");
      over = card;
    };
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "leave") return mark(null);
      const ratio = window.devicePixelRatio || 1;
      const x = payload.position.x / ratio;
      const y = payload.position.y / ratio;
      if (payload.type === "enter") images = payload.paths.some(isImagePath);
      if (payload.type !== "drop") return mark(images ? document.elementFromPoint(x, y)?.closest(CARDS) ?? null : null);
      mark(null);
      const files = payload.paths.filter(isImagePath);
      if (files.length === 0) return;
      const under = document.elementFromPoint(x, y);
      const card = under?.closest(CARDS);
      if (card) {
        card.dispatchEvent(new CustomEvent(DROP_IMAGES, { detail: files, bubbles: true }));
        return;
      }
      const dom = under?.closest(".ProseMirror") as (HTMLElement & { editor?: Editor }) | null;
      const editor = dom?.editor;
      const notePath = (editor?.storage as any)?.paneNote?.path as string | undefined;
      if (!editor || !notePath || !editor.isEditable) return;
      const pos = editor.view.posAtCoords({ left: x, top: y })?.pos;
      void addImageFiles(editor, notePath, files, pos, imageSpot(editor.view, x, y));
    });
    return () => {
      mark(null);
      unlisten.then((fn) => fn());
    };
  }, [enabled]);
}
