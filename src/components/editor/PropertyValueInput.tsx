import { forwardRef, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { createPortal } from "react-dom";
import { wikiTarget } from "@/lib/links";
import { MentionList, type MentionListHandle } from "./MentionList";
import { createNoteSearch, findWikiLinkQuery, selectedNoteLink, type SuggestionItem } from "./noteLinking";

interface PropertyValueInputProps extends Omit<ComponentPropsWithoutRef<"input">, "value" | "onChange"> {
  notePath?: string;
  value: string;
  onValueChange: (value: string) => void;
}

export const PropertyValueInput = forwardRef<HTMLInputElement, PropertyValueInputProps>(function PropertyValueInput(
  { notePath, value, onValueChange, onBlur, onKeyDown, onSelect, ...props },
  ref,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<MentionListHandle>(null);
  const pendingCaret = useRef<number | null>(null);
  const menuId = useId();
  const search = useMemo(createNoteSearch, []);
  const [caret, setCaret] = useState<number | null>(null);
  const [dismissedFrom, setDismissedFrom] = useState<number | null>(null);
  const [result, setResult] = useState<{ query: string; items: SuggestionItem[] } | null>(null);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const [activeOption, setActiveOption] = useState<string>();

  const match = notePath && caret !== null && !/^[^\[\]\r\n]*\]\]/.test(value.slice(caret))
    ? findWikiLinkQuery(value.slice(0, caret))
    : null;
  const query = match && match.from !== dismissedFrom ? match.query : null;
  const showing = query !== null;
  const items = result?.query === query ? result.items : null;
  const menuOpen = showing && !!items && !!position;

  useImperativeHandle(ref, () => inputRef.current!, []);

  useLayoutEffect(() => {
    const nextCaret = pendingCaret.current;
    if (nextCaret === null) return;
    inputRef.current?.setSelectionRange(nextCaret, nextCaret);
    pendingCaret.current = null;
  }, [value]);

  useEffect(() => {
    if (query === null) return;
    let current = true;
    void search.items(query, notePath).then((notes) => {
      if (current) setResult({ query, items: notes });
    });
    return () => { current = false; };
  }, [query, search, notePath]);

  useLayoutEffect(() => {
    if (!showing) return;
    const anchorMenu = () => {
      const rect = inputRef.current?.getBoundingClientRect();
      if (!rect) return;
      const spaceBelow = window.innerHeight - rect.bottom;
      const left = Math.max(0, Math.min(rect.left, window.innerWidth - 200));
      setPosition(spaceBelow < 340 && rect.top > spaceBelow
        ? { left, bottom: window.innerHeight - rect.top + 4 }
        : { left, top: rect.bottom + 4 });
    };
    anchorMenu();
    window.addEventListener("scroll", anchorMenu, true);
    window.addEventListener("resize", anchorMenu);
    return () => {
      window.removeEventListener("scroll", anchorMenu, true);
      window.removeEventListener("resize", anchorMenu);
    };
  }, [showing]);

  function updateCaret(input: HTMLInputElement) {
    const next = input.selectionStart === input.selectionEnd ? input.selectionStart : null;
    setCaret(next);
    if (dismissedFrom !== null && (next === null || findWikiLinkQuery(input.value.slice(0, next))?.from !== dismissedFrom)) {
      setDismissedFrom(null);
    }
  }

  function insert(item: SuggestionItem) {
    if (!notePath || !match || caret === null) return;
    const { href, label } = selectedNoteLink(notePath, item.id, item.label, true);
    const target = wikiTarget(href);
    const link = target === null
      ? `[${label.replace(/[\r\n]+/g, " ").replace(/[\\\[\]`*_~&<>]/g, "\\$&")}](${href})`
      : `[[${target}|${label}]]`;
    pendingCaret.current = match.from + link.length;
    setCaret(null);
    setResult(null);
    search.reset();
    onValueChange(value.slice(0, match.from) + link + value.slice(caret));
  }

  return (
    <>
      <input
        {...props}
        ref={inputRef}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        aria-activedescendant={menuOpen ? activeOption : undefined}
        value={value}
        onChange={(event) => {
          updateCaret(event.currentTarget);
          onValueChange(event.currentTarget.value);
        }}
        onSelect={(event) => {
          updateCaret(event.currentTarget);
          onSelect?.(event);
        }}
        onBlur={(event) => {
          setCaret(null);
          setDismissedFrom(null);
          setResult(null);
          search.reset();
          onBlur?.(event);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (showing && match && event.key === "Escape") {
            setDismissedFrom(match.from);
            event.preventDefault();
            event.stopPropagation();
          } else if (items?.length && menuRef.current?.onKeyDown({ event: event.nativeEvent })) {
            event.preventDefault();
            event.stopPropagation();
          } else {
            onKeyDown?.(event);
          }
        }}
      />
      {menuOpen && createPortal(
        <div onMouseDown={(event) => event.preventDefault()}>
          <MentionList ref={menuRef} id={menuId} onActiveOptionChange={setActiveOption} items={items} position={position} command={insert} />
        </div>,
        document.body,
      )}
    </>
  );
});
