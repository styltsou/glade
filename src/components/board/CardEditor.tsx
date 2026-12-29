import { useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject, type RefObject } from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { exitSuggestion } from "@tiptap/suggestion";
import { EditorTools } from "@/components/editor/EditorTools";
import noteLinking from "@/components/editor/noteLinking";
import { slashCommandsPluginKey } from "@/components/editor/SlashCommands";
import { useMarkdownFidelity } from "@/hooks/useMarkdownFidelity";
import { isDocumentEdit } from "@/lib/editorUpdates";
import { forgetHistory } from "@/lib/editorHistory";
import { removeImage } from "@/components/editor/blocks/imagePointerDrag";
import { cardExtensions } from "./cardExtensions";
import { coverAt, retitled, titleOf, toggleCover } from "./covers";
import { PictureTools } from "./PictureTools";

const LISTS = [noteLinking.pluginKey, slashCommandsPluginKey];

/** A point on screen. */
export interface Point {
  x: number;
  y: number;
}

/**
 * A card's description, written as a note is: rendered, with the same shortcuts and
 * menus. What isn't touched is written back as it was.
 */
export function CardEditor({ label, notePath, value, at, onChange, onFinish, scrollRef, field, className }: {
  label: string;
  notePath: string;
  /** The text to start from; what is typed after that is told to `onChange`. */
  value: string;
  /** Where the text was clicked, for the caret; else it goes at the end. */
  at: Point | null;
  onChange: (value: string) => void;
  /** `byKey` when the keyboard ended it, and not a press elsewhere. */
  onFinish: (byKey: boolean) => void;
  /** What the card scrolls in. */
  scrollRef: RefObject<HTMLElement | null>;
  /** Holds the field itself while it is there. */
  field?: MutableRefObject<HTMLElement | null>;
  className?: string;
}) {
  const { snapshot, getMarkdown } = useMarkdownFidelity(false);
  const box = useRef<HTMLDivElement | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const finish = useRef(onFinish);
  finish.current = onFinish;
  // Kept the same, or every render would set them on the editor again.
  const editorProps = useMemo(() => ({
    attributes: { class: "tiptap-editor card-notes", role: "textbox", "aria-label": label, "aria-multiline": "true" },
    handleKeyDown: (_: unknown, event: KeyboardEvent) => {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return false;
      finish.current(true);
      return true;
    },
  }), [label]);

  const editor = useEditor({
    extensions: cardExtensions,
    content: "",
    editorProps,
    onUpdate: (update) => {
      if (isDocumentEdit(update)) change.current(getMarkdown(update.editor));
    },
  });

  useLayoutEffect(() => {
    (editor.storage as any).paneNote.path = notePath;
    editor.commands.setContent(value, { emitUpdate: false });
    // Undo goes back to this, not to nothing.
    const forget = forgetHistory(editor.state);
    if (forget) editor.view.dispatch(forget);
    snapshot(editor, value);
    const { dom } = editor.view;
    if (!at || typeof document.elementFromPoint !== "function") {
      editor.commands.setTextSelection(lastText(editor));
      dom.focus();
      return;
    }
    // It is where the eye is, and nothing should move.
    const scroller = scrollRef.current;
    const top = scroller?.scrollTop ?? 0;
    // Checklists are drawn a moment later, and until then nothing is where it was clicked.
    queueMicrotask(() => {
      if (editor.isDestroyed) return;
      const place = editor.view.posAtCoords({ left: at.x, top: at.y });
      editor.commands.setTextSelection(place?.pos ?? lastText(editor));
      dom.focus({ preventScroll: true });
      if (scroller) scroller.scrollTop = top;
    });
  }, [editor]);

  useEffect(() => {
    // A press or focus elsewhere in the app ends it. Menus and dialogs of its own are not in the app but beside it.
    const elsewhere = (event: Event) => {
      const target = event.target as Node;
      let app: Element = box.current!;
      while (app.parentElement && app.parentElement !== document.body) app = app.parentElement;
      if (app.contains(target) && !box.current!.contains(target)) finish.current(false);
    };
    // Before the card hears it, which Escape closes, and which would keep it from the editor.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || !editor.view.dom.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const open = LISTS.filter((key) => key.getState(editor.state)?.active);
      if (open.length) open.forEach((key) => exitSuggestion(editor.view, key));
      else finish.current(true);
    };
    document.addEventListener("mousedown", elsewhere, true);
    document.addEventListener("focusin", elsewhere, true);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("mousedown", elsewhere, true);
      document.removeEventListener("focusin", elsewhere, true);
      window.removeEventListener("keydown", escape, true);
    };
  }, [editor]);

  /** The pictures in the text, and which of them one on screen is. */
  const find = (picture: HTMLImageElement) => {
    const all: { pos: number; src: string; title: string | null }[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "image") all.push({ pos, src: node.attrs.src ?? "", title: node.attrs.title });
    });
    const pos = editor.view.dom.contains(picture) ? editor.view.posAtDOM(picture, 0) : -1;
    return { all, at: all.findIndex((entry) => entry.pos === pos) };
  };

  return (
    <div
      ref={(element) => {
        box.current = element;
        if (field && element) field.current = element;
      }}
      className={className}
    >
      <EditorContent editor={editor} />
      <PictureTools
        box={box}
        look={(picture) => {
          const { all, at } = find(picture);
          return at < 0 ? null : { cover: coverAt(all.map(titleOf)) === at, removable: true };
        }}
        onCover={(picture) => {
          const { all, at } = find(picture);
          const { tr } = editor.state;
          toggleCover(all.map(titleOf), at).forEach((title, i) => {
            if ((titleOf(all[i]) ?? "") === title) return;
            const next = retitled(all[i], title);
            tr.setNodeAttribute(all[i].pos, "src", next.src).setNodeAttribute(all[i].pos, "title", next.title);
          });
          editor.view.dispatch(tr);
        }}
        onRemove={(picture) => {
          const { all, at } = find(picture);
          if (at >= 0) editor.view.dispatch(removeImage(editor.state, all[at].pos));
        }}
      />
      {createPortal(<EditorTools editor={editor} scrollRef={scrollRef} detached />, document.body)}
    </div>
  );
}

/** The end of the text, which can be followed by an empty line to go on from. */
function lastText(editor: Editor): number {
  let end = 1;
  editor.state.doc.descendants((node, pos) => {
    if (node.isTextblock && node.content.size) end = pos + 1 + node.content.size;
  });
  return end;
}
