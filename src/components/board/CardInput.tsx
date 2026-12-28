import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { MentionList, type MentionListHandle } from "@/components/editor/MentionList";
import { createNoteSearch, findWikiLinkQuery, selectedNoteLink, type SuggestionItem } from "@/components/editor/noteLinking";
import { imageMarkdown, linkImageFiles, savePastedImages } from "@/lib/insertImage";
import { nextItem } from "./checklist";

/** Images dropped from the file manager onto the card being written. */
export const DROP_IMAGES = "glade:drop-images";

/** A `[[` being typed, and where its list of notes goes. */
interface Picker {
  from: number;
  query: string;
  position: { top?: number; bottom?: number; left: number };
}

export function CardInput({ label, notePath, value, onChange, onFinish }: {
  label: string;
  notePath: string;
  value: string;
  onChange: (value: string) => void;
  /** `again` asks for another new card, after Enter. */
  onFinish: (again?: boolean) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  /** Where the caret goes once a change made here has rendered. */
  const caret = useRef<number | null>(null);
  /** An image is on its way, maybe behind a question: the card stays open for it. */
  const adding = useRef(false);
  const change = useRef(onChange);
  change.current = onChange;

  const [picker, setPicker] = useState<Picker | null>(null);
  const [notes, setNotes] = useState<SuggestionItem[] | null>(null);
  const list = useRef<MentionListHandle>(null);
  const search = useRef<ReturnType<typeof createNoteSearch> | null>(null);

  useEffect(() => {
    const field = input.current!;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, []);
  useLayoutEffect(() => {
    const field = input.current!;
    field.style.height = "0";
    field.style.height = `${field.scrollHeight + 2}px`;
    if (caret.current !== null) {
      field.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  }, [value]);

  const set = (next: string, at: number) => {
    caret.current = at;
    change.current(next);
  };

  /** Offer notes while the caret is in a `[[`. */
  const look = () => {
    const field = input.current!;
    const match = field.selectionStart === field.selectionEnd ? findWikiLinkQuery(field.value.slice(0, field.selectionStart)) : null;
    if (!match) {
      setPicker(null);
      setNotes(null);
      return;
    }
    const box = field.getBoundingClientRect();
    const above = window.innerHeight - box.bottom < 340 && box.top > window.innerHeight - box.bottom;
    setPicker({
      from: match.from,
      query: match.query,
      position: above ? { bottom: window.innerHeight - box.top + 4, left: box.left } : { top: box.bottom + 4, left: box.left },
    });
  };

  const query = picker?.query;
  useEffect(() => {
    if (query === undefined) return;
    let current = true;
    search.current ??= createNoteSearch();
    void search.current.items(query, notePath).then((found) => { if (current) setNotes(found); });
    return () => { current = false; };
  }, [query, notePath]);

  const link = (note: { id: string; label: string }) => {
    const field = input.current!;
    if (!picker) return;
    const { label: name, href, wikiAlias } = selectedNoteLink(notePath, note.id, note.label, true);
    const text = `${wikiAlias ? `${href.slice(0, -2)}|${name}]]` : `[${name.replace(/[\[\]]/g, "\\$&")}](${href})`} `;
    set(field.value.slice(0, picker.from) + text + field.value.slice(field.selectionStart), picker.from + text.length);
    setPicker(null);
    setNotes(null);
  };

  /** Put the links to newly added images at the caret. */
  const addImages = async (images: () => Promise<{ src: string; alt: string }[] | null>) => {
    adding.current = true;
    try {
      const added = await images();
      // Gone if the board was changed by something else meanwhile.
      const field = input.current;
      if (!added?.length || !field) return;
      const text = added.map(imageMarkdown).join(" ");
      set(field.value.slice(0, field.selectionStart) + text + field.value.slice(field.selectionEnd), field.selectionStart + text.length);
    } catch {
      toast.error("Couldn't add the image");
    } finally {
      adding.current = false;
      input.current?.focus();
    }
  };

  useEffect(() => {
    const field = input.current!;
    const dropped = (event: Event) => void addImages(() => linkImageFiles(notePath, (event as CustomEvent<string[]>).detail));
    field.addEventListener(DROP_IMAGES, dropped);
    return () => field.removeEventListener(DROP_IMAGES, dropped);
  }, [notePath]);

  return (
    <>
      <textarea
        ref={input}
        data-card-input
        aria-label={label}
        rows={1}
        placeholder="Write a card…"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          look();
        }}
        // The caret can leave a `[[` without typing.
        onSelect={look}
        onPaste={(event) => {
          const images = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
          // Rich content is pasted as text, as in notes.
          if (!images.length || event.clipboardData.types.includes("text/html")) return;
          event.preventDefault();
          void addImages(() => savePastedImages(notePath, images));
        }}
        onBlur={() => {
          if (!adding.current) onFinish();
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (picker) {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setPicker(null);
              setNotes(null);
              return;
            }
            const plain = !event.shiftKey || event.key === "Tab";
            // With nothing to pick, the keys mean what they always do.
            if (plain && notes?.length && list.current?.onKeyDown({ event: event.nativeEvent })) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
          }
          if (event.key === "Enter" && event.shiftKey) {
            const next = nextItem(value, event.currentTarget.selectionStart);
            if (!next) return;
            event.preventDefault();
            set(next.value, next.caret);
            return;
          }
          if (event.key !== "Escape" && event.key !== "Enter") return;
          event.preventDefault();
          event.stopPropagation();
          if (!adding.current) onFinish(event.key === "Enter");
        }}
        className="w-full shrink-0 resize-none overflow-hidden rounded-lg border border-primary bg-background px-3 py-2 text-sm leading-5 shadow-sm outline-none placeholder:text-muted-foreground dark:bg-muted"
      />
      {picker && notes && createPortal(
        // A click in the list must not finish the card.
        <div onMouseDown={(event) => event.preventDefault()}>
          <MentionList ref={list} items={notes} command={link} position={picker.position} />
        </div>,
        document.body,
      )}
    </>
  );
}
