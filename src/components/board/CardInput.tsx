import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { MentionList, type MentionListHandle } from "@/components/editor/MentionList";
import { createNoteSearch, findMentionQuery, findWikiLinkQuery, selectedNoteLink, type SuggestionItem } from "@/components/editor/noteLinking";
import { imageMarkdown, linkImageFiles, pastedImages, type NewImage } from "@/lib/insertImage";
import { cn } from "@/lib/utils";
import { characterBox } from "./caret";

/** Images dropped from the file manager onto the card being written. */
export const DROP_IMAGES = "glade:drop-images";

/** A `[[` or `@` being typed. */
interface Picker {
  from: number;
  /** Written as a wiki link; a mention becomes a Markdown link, as in notes. */
  wiki: boolean;
  query: string;
}

/** The narrowest its list of notes gets. */
const LIST_WIDTH = 200;

/** As tall as its text. */
function fit(field: HTMLTextAreaElement) {
  field.style.height = "0";
  field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
}

export function CardInput({ label, notePath, value, onChange, onFinish, placeholder = "Write a card…", caretAt, field: outer, onImages, className }: {
  label: string;
  notePath: string;
  value: string;
  onChange: (value: string) => void;
  /** `again` asks for another new card, after Enter. */
  onFinish: (again?: boolean) => void;
  placeholder?: string;
  /** Where the caret starts, when the field takes the place of its text; else at the end. */
  caretAt?: number;
  /** Holds the field itself while it is there. */
  field?: MutableRefObject<HTMLElement | null>;
  /** Takes added images, which are otherwise written at the caret. */
  onImages?: (images: NewImage[]) => void;
  className?: string;
}) {
  const input = useRef<HTMLTextAreaElement | null>(null);
  /** Where the caret goes once a change made here has rendered. */
  const caret = useRef<number | null>(null);
  /** An image is on its way, maybe behind a question: the card stays open for it. */
  const adding = useRef(false);
  const change = useRef(onChange);
  change.current = onChange;
  const take = useRef(onImages);
  take.current = onImages;

  const [picker, setPicker] = useState<Picker | null>(null);
  const [position, setPosition] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const [notes, setNotes] = useState<SuggestionItem[] | null>(null);
  const list = useRef<MentionListHandle>(null);
  const search = useRef<ReturnType<typeof createNoteSearch> | null>(null);
  /** The `[[` or `@` whose list was closed with Escape, so letting the key go doesn't reopen it. */
  const dismissed = useRef<number | null>(null);

  useEffect(() => {
    const field = input.current!;
    // In the place of its text it is where the eye is, and nothing should move.
    field.focus({ preventScroll: caretAt !== undefined });
    const at = caretAt ?? field.value.length;
    field.setSelectionRange(at, at);
  }, []);
  useLayoutEffect(() => {
    const field = input.current!;
    fit(field);
    if (caret.current !== null) {
      field.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  }, [value]);
  useEffect(() => {
    // Tests have no ResizeObserver.
    if (typeof ResizeObserver === "undefined") return;
    const field = input.current!;
    let width = field.offsetWidth;
    // Its lines break elsewhere when the pane gets wider or narrower.
    const observer = new ResizeObserver(() => {
      if (field.offsetWidth === width) return;
      width = field.offsetWidth;
      fit(field);
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, []);

  const set = (next: string, at: number) => {
    caret.current = at;
    change.current(next);
  };

  /** Offer notes while the caret is in a `[[` or an `@`. */
  const look = () => {
    const field = input.current!;
    const before = field.value.slice(0, field.selectionStart);
    const wiki = field.selectionStart === field.selectionEnd ? findWikiLinkQuery(before) : null;
    const match = wiki ?? (field.selectionStart === field.selectionEnd ? findMentionQuery(before) : null);
    if (!match) dismissed.current = null;
    if (!match || match.from === dismissed.current) {
      setPicker(null);
      setNotes(null);
      return;
    }
    setPicker({ from: match.from, wiki: wiki !== null, query: match.query });
  };

  // The list hangs from the `[[` or `@` itself, as in notes, and follows it as the card scrolls.
  const from = picker?.from;
  useLayoutEffect(() => {
    if (from === undefined) return;
    const place = () => {
      const box = characterBox(input.current!, from);
      const below = window.innerHeight - box.bottom;
      const left = Math.max(0, Math.min(box.left, window.innerWidth - LIST_WIDTH));
      setPosition(below < 340 && box.top > below
        ? { left, bottom: window.innerHeight - box.top + 4 }
        : { left, top: box.bottom + 4 });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [from, value]);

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
    const { label: name, href, wikiAlias } = selectedNoteLink(notePath, note.id, note.label, picker.wiki);
    const text = `${wikiAlias ? `${href.slice(0, -2)}|${name}]]` : `[${name.replace(/[\[\]]/g, "\\$&")}](${href})`} `;
    set(field.value.slice(0, picker.from) + text + field.value.slice(field.selectionStart), picker.from + text.length);
    setPicker(null);
    setNotes(null);
  };

  /** Put the links to newly added images at the caret. */
  const addImages = async (images: Promise<NewImage[] | null>) => {
    try {
      const added = await images;
      // Gone if the board was changed by something else meanwhile.
      const field = input.current;
      if (!added?.length || !field) return;
      if (take.current) return take.current(added);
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
    const dropped = (event: Event) => {
      adding.current = true;
      void addImages(linkImageFiles(notePath, (event as CustomEvent<string[]>).detail));
    };
    field.addEventListener(DROP_IMAGES, dropped);
    return () => field.removeEventListener(DROP_IMAGES, dropped);
  }, [notePath]);

  return (
    <>
      <textarea
        ref={(element) => {
          input.current = element;
          if (outer && element) outer.current = element;
        }}
        data-card-input
        aria-label={label}
        rows={1}
        placeholder={placeholder}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          look();
        }}
        // The caret can leave a `[[` or an `@` without typing.
        onSelect={look}
        onPaste={(event) => {
          // Before the field loses its focus to what may have to take them.
          const was = adding.current;
          adding.current = true;
          const images = pastedImages(event.nativeEvent, event.currentTarget, notePath);
          if (images) void addImages(images);
          else adding.current = was;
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
              dismissed.current = picker.from;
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
          if (event.key !== "Escape" && event.key !== "Enter") return;
          event.preventDefault();
          event.stopPropagation();
          if (!adding.current) onFinish(event.key === "Enter");
        }}
        className={cn("w-full shrink-0 resize-none overflow-hidden rounded-lg border border-primary bg-background px-3 py-2 text-sm leading-5 shadow-sm outline-none placeholder:text-muted-foreground dark:bg-muted", className)}
      />
      {/* An `@` with no such note is just text, so it says nothing. */}
      {picker && position && notes && (picker.wiki || notes.length > 0) && createPortal(
        // A click in the list must not finish the card.
        <div onMouseDown={(event) => event.preventDefault()}>
          <MentionList ref={list} items={notes} command={link} position={position} />
        </div>,
        document.body,
      )}
    </>
  );
}
