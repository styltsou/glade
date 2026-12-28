import { useEffect } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { Editor } from "@tiptap/react";
import { imageSpot } from "@/components/editor/blocks/imagePointerDrag";
import { addImageFiles, isImagePath } from "@/lib/insertImage";
import { DROP_IMAGES } from "@/components/board/CardInput";

/**
 * Image files dropped from the file manager onto a note. The native drop event
 * (which the webview uses instead of HTML drops) gives paths and a position,
 * so find the editor under the pointer and insert there.
 */
export function useImageDrop(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== "drop") return;
      const files = event.payload.paths.filter(isImagePath);
      if (files.length === 0) return;
      const ratio = window.devicePixelRatio || 1;
      const x = event.payload.position.x / ratio;
      const y = event.payload.position.y / ratio;
      const under = document.elementFromPoint(x, y);
      // A card being written takes them as Markdown.
      const card = under?.closest("[data-card-input]");
      if (card) {
        card.dispatchEvent(new CustomEvent(DROP_IMAGES, { detail: files }));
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
      unlisten.then((fn) => fn());
    };
  }, [enabled]);
}
