import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { AlignLeft, ChevronDown, ListTodo, Plus, Trash2, X } from "lucide-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { Dialog } from "radix-ui";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CopyIcon } from "@/components/ui/icon-swap";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tip } from "@/components/ui/tooltip";
import { normalizeText } from "@/lib/board";
import { imageMarkdown, linkImageFiles } from "@/lib/insertImage";
import { cn } from "@/lib/utils";
import { sourceCaret, textBefore } from "./caret";
import { CardEditor, type Point } from "./CardEditor";
import { CardInput, DROP_IMAGES } from "./CardInput";
import { CardText } from "./CardText";
import { coverAt, picturesIn, titleOf, toggleCoverIn, withoutPicture } from "./covers";
import { dropEmptyItems, nameItems, type NamedItem } from "./checklist";
import { EASE_OUT, ITEM_IN, ITEM_OUT } from "./motion";
import { cardMarkdown, composeCard, joinChecklist, splitCard, splitChecklist, withPictures, type ChecklistItem } from "./parts";
import { PictureTools } from "./PictureTools";
import { CARD_TEXT, COUNT } from "./styles";
import { useCardFade } from "./useCardFade";
import { useGrow } from "./useGrow";

interface CardDialogProps {
  /** The card's text in the board. */
  text: string;
  notePath: string;
  column: number;
  columns: string[];
  /** Write the card. Writes until `onSettle` are undone together. */
  onWrite: (text: string) => void;
  onSettle: () => void;
  onToggle: (line: number) => void;
  onMove: (column: number) => void;
  onDelete: () => void;
  onClose: () => void;
  /** Give the keyboard back to the board, as the card starts to close. */
  onLeave: () => void;
  /** The card has closed, and is no longer shown. */
  onClosed: () => void;
  open: boolean;
  /** The pane the board is in, which is all the card covers. */
  container?: HTMLElement;
}

/** One card, opened over its pane: its title, description, checklist and column. */
export function CardDialog({ open, onClose, onLeave, onClosed, container, ...card }: CardDialogProps) {
  const content = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);

  // What the card covers can't be reached by the keyboard; other panes still can.
  useLayoutEffect(() => {
    if (!open || !layer?.parentElement) return;
    const covered = [...layer.parentElement.children].filter((child) => child !== layer && !child.hasAttribute("inert"));
    covered.forEach((child) => child.setAttribute("inert", ""));
    return () => covered.forEach((child) => child.removeAttribute("inert"));
  }, [open, layer]);
  useLayoutEffect(() => {
    if (!open) onLeave();
  }, [open]);
  useCardFade({ open, layer, panel: content, scrim, onFaded: onClosed });

  return (
    // Stays until it has faded out; `open` is where it is heading.
    <Dialog.Root modal={false} open onOpenChange={(next) => { if (!next) onClose(); }}>
      <Dialog.Portal container={container}>
        <div
          ref={setLayer}
          // Its top is where the command palette's is, 13vh down the window; a pane starts under the title bar.
          className={cn("absolute inset-0 z-50 flex items-start justify-center overflow-hidden p-4 pt-[max(1rem,calc(13vh-var(--titlebar-height)))]", !open && "pointer-events-none")}
        >
          <div ref={scrim} data-card-scrim className="absolute inset-0 bg-black/30 backdrop-blur-sm dark:bg-black/40" onClick={onClose} />
          <Dialog.Content
            ref={content}
            aria-describedby={undefined}
            className="relative flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border/60 bg-background shadow-xl outline-none"
            // Opening a card is for reading it too, so no field takes the keyboard.
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              content.current?.focus({ preventScroll: true });
            }}
            onCloseAutoFocus={(event) => event.preventDefault()}
            // Another pane, a list of notes or a picture is not a way out of the card.
            onInteractOutside={(event) => event.preventDefault()}
            onEscapeKeyDown={(event) => {
              const target = event.target as Element;
              // Escape ends what is being written first, and another pane's is its own.
              if (target.closest?.("textarea[data-card-input]") || (target !== document.body && !content.current?.contains(target))) {
                event.preventDefault();
              }
            }}
          >
            <CardFields {...card} />
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const REMOVED = "board-image-removed";

/** A quiet button, whose hover can be told from its rest. */
const QUIET = "bg-foreground/[0.05] transition-colors duration-150 ease-out hover:bg-foreground/10 data-[state=open]:bg-foreground/10";

/** Text to read and to write takes the same room, so that nothing moves between the two. */
const FIELD = "relative -mx-2 w-[calc(100%+1rem)] rounded-md border px-2 py-1 outline-none transition-colors";

const SHOWN = "cursor-text border-transparent hover:bg-foreground/[0.04] focus-visible:border-primary";

/** Keeps the fill it had under the pointer. */
const WRITING = "block border-primary bg-foreground/[0.04] shadow-none dark:bg-foreground/[0.04]";

const TITLE = "text-[22px] font-semibold leading-8";

const NOTES = "text-base leading-6";

const CHECKBOX = "size-[18px]";

/** Links, boxes and pictures do their own thing, and selected text is being copied. */
function isOwnClick(event: MouseEvent) {
  return !(event.target as Element).closest("a, input, img, button") && !window.getSelection()?.toString();
}

/** Where a click on some shown Markdown lands in its source; from the keyboard, its end. */
function caretIn(source: string, event: { currentTarget: Element; clientX?: number; clientY?: number }) {
  const before = event.clientX === undefined ? null : textBefore(event.currentTarget, event.clientX, event.clientY!);
  return before === null ? source.length : sourceCaret(source, before);
}

/** A checklist item being written: an existing one, or a new one at the end. */
interface ItemEdit {
  adding: boolean;
  /** Null for a new item that has no text yet. */
  index: number | null;
  draft: string;
  caret: number;
}

function CardFields({ text, notePath, column, columns, onWrite, onSettle, onToggle, onMove, onDelete }: Omit<CardDialogProps, "open" | "onClose" | "onLeave" | "onClosed" | "container">) {
  const parts = splitCard(text);
  const list = splitChecklist(parts.description);
  const done = list.items.filter((item) => item.mark !== " ").length;
  /** What is in a field while it is being typed; null while it shows the card. */
  const [title, setTitle] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  /** The checklist as it was when the description was opened, to be kept after it. */
  const kept = useRef(list);
  const [item, setItemState] = useState<ItemEdit | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);
  const copyCard = () => {
    void writeText(cardMarkdown(text)).then(() => {
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    }).catch(() => toast.error("Couldn't copy the card"));
  };
  // Read by blur, which must not see an item that was already finished.
  const itemRef = useRef<ItemEdit | null>(null);
  const setItem = (next: ItemEdit | null) => {
    itemRef.current = next;
    setItemState(next);
  };
  /** The card as it was when the title was opened: what is typed can change what counts as one. */
  const titled = useRef(parts);
  const titleCaret = useRef(0);
  const shownTitle = useRef<HTMLDivElement | null>(null);
  /** The title, shown or being written. */
  const titleBox = useRef<HTMLElement | null>(null);
  useGrow(titleBox, title !== null);
  const preview = useRef<HTMLDivElement | null>(null);
  /** Where the description was clicked to write it; null from the keyboard. */
  const notesPoint = useRef<Point | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  /** The description, shown or being written. */
  const notesBox = useRef<HTMLElement | null>(null);
  useGrow(notesBox, notes !== null, { watch: true });
  /** Put the keyboard back on what was written after finishing it with a key. */
  const refocus = useRef(false);

  useEffect(() => {
    if (notes !== null || !refocus.current) return;
    refocus.current = false;
    preview.current?.focus();
  }, [notes]);
  useEffect(() => {
    if (title !== null || !refocus.current) return;
    refocus.current = false;
    shownTitle.current?.focus();
  }, [title]);

  const write = (nextTitle: string, description: string, gap = parts.gap) => {
    const next = composeCard(nextTitle, description, gap);
    if (next.trim()) onWrite(next);
  };
  const writeItems = (items: Omit<ChecklistItem, "line">[]) => write(parts.title, joinChecklist(list.notes, items, list.gap));

  const startTitle = (caret: number) => {
    onSettle();
    titleCaret.current = caret;
    titled.current = parts;
    setTitle(parts.title);
  };
  const typeTitle = (value: string) => {
    const next = value.replace(/\r?\n/g, " ");
    const { title: before, description, gap } = titled.current;
    setTitle(next);
    // An emptied title keeps what it was: a card isn't left without one by retyping it.
    write(next.trim() ? next : before, description, gap);
  };
  const finishTitle = () => {
    if (title === null) return;
    refocus.current = document.activeElement?.matches("[data-card-input]") ?? false;
    setTitle(null);
    onSettle();
  };

  const describe = (point: Point | null) => {
    onSettle();
    // What is written here is the whole description, so it can't be put back from beside it.
    toast.dismiss(REMOVED);
    notesPoint.current = point;
    kept.current = list;
    setNotes(list.notes);
  };
  const writeNotes = (next: string) => write(parts.title, joinChecklist(next, kept.current.items, kept.current.gap));

  const finishNotes = (byKey: boolean) => {
    if (notes === null) return;
    refocus.current = byKey;
    writeNotes(dropEmptyItems(notes));
    setNotes(null);
    onSettle();
  };

  const startItem = (next: ItemEdit) => {
    onSettle();
    setItem(next);
  };

  const typeItem = (value: string) => {
    const current = itemRef.current;
    if (!current) return;
    const draft = value.replace(/\s*\n\s*/g, " ");
    let { index } = current;
    if (draft.trim()) {
      if (index === null) {
        index = list.items.length;
        writeItems([...list.items, { bullet: list.items[0]?.bullet ?? "-", mark: " ", text: draft.trim() }]);
      } else {
        writeItems(list.items.map((other, i) => (i === index ? { ...other, text: draft.trim() } : other)));
      }
    } else if (current.adding && index !== null) {
      writeItems(list.items.filter((_, i) => i !== index));
      index = null;
    }
    setItem({ ...current, index, draft });
  };

  /** `again` keeps the field for another new item. */
  const finishItem = (again = false) => {
    const current = itemRef.current;
    if (!current) return;
    // Emptied, an item is removed.
    if (!current.draft.trim() && current.index !== null) writeItems(list.items.filter((_, i) => i !== current.index));
    setItem(again && current.adding && current.draft.trim() ? { adding: true, index: null, draft: "", caret: 0 } : null);
    onSettle();
  };

  // Pictures dropped on a description that isn't being written go at its end.
  useEffect(() => {
    const target = preview.current;
    if (!target) return;
    const dropped = async (event: Event) => {
      const added = await linkImageFiles(notePath, (event as CustomEvent<string[]>).detail);
      if (!added?.length) return;
      onSettle();
      write(parts.title, withPictures(parts.description, added.map(imageMarkdown).join(" ")));
      onSettle();
    };
    target.addEventListener(DROP_IMAGES, dropped);
    return () => target.removeEventListener(DROP_IMAGES, dropped);
  });

  /** The description's pictures come first in the card, and a title shows none, so both count alike. */
  const placeOf = (picture: HTMLImageElement) => [...preview.current!.querySelectorAll("img")].indexOf(picture);
  /** One press, one change. */
  const change = (next: string) => {
    onSettle();
    onWrite(next);
    // A title still being written goes with the description as it now is.
    titled.current = { ...splitCard(next), title: titled.current.title };
    onSettle();
  };
  const current = useRef(text);
  current.current = text;
  const removePicture = (picture: HTMLImageElement) => {
    const next = withoutPicture(text, placeOf(picture));
    change(next);
    toast("Image removed", {
      id: REMOVED,
      duration: 8000,
      // Only while that is still the last change to the card.
      action: { label: "Undo", onClick: () => { if (current.current === normalizeText(next)) change(text); } },
    });
  };
  // Its undo is for the open card. On the board, Ctrl+Z does it.
  useEffect(() => () => void toast.dismiss(REMOVED), []);

  const openNotes = (event: MouseEvent<HTMLElement>) => {
    if (isOwnClick(event)) describe(list.notes ? { x: event.clientX, y: event.clientY } : null);
  };

  const itemInput = (label: string, placeholder: string) => (
    <CardInput
      label={label}
      placeholder={placeholder}
      notePath={notePath}
      value={item!.draft}
      onChange={typeItem}
      onFinish={finishItem}
      caretAt={item!.caret}
      className={cn(CARD_TEXT, "min-w-0 flex-1 rounded-none border-0 bg-transparent p-0 shadow-none dark:bg-transparent")}
    />
  );

  const addingItem = item?.adding === true;
  const hasChecklist = list.items.length > 0 || addingItem;
  /** The checklist, or the button that starts one. */
  const checklistBox = useRef<HTMLDivElement>(null);
  useGrow(checklistBox, hasChecklist, { opening: ITEM_IN, closing: ITEM_OUT });
  const items = useRef<HTMLUListElement>(null);
  const newItem = useRef<HTMLDivElement>(null);
  // In a card that scrolls, the field for the next item stays in sight as the last one takes its place.
  useEffect(() => {
    // Tests have no ResizeObserver.
    if (!addingItem || !items.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const field = newItem.current?.getBoundingClientRect();
      const view = scroller.current?.getBoundingClientRect();
      if (field && view) scroller.current!.scrollTop += Math.max(0, field.bottom + 8 - view.bottom);
    });
    observer.observe(items.current);
    return () => observer.disconnect();
  }, [addingItem]);
  const named = useRef<NamedItem[]>([]);
  const names = useRef(0);
  named.current = nameItems(named.current, list.items, () => names.current++);

  return (
    <>
      <div className="flex shrink-0 items-center gap-1 px-3 pt-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="sm" className={cn(QUIET, "ml-2 min-w-0 shrink")} aria-label={`Column: ${columns[column]}. Move card`}>
              <span className="truncate">{columns[column]}</span>
              <ChevronDown className="size-3.5 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-72 min-w-40 overflow-y-auto">
            {columns.map((name, i) => (
              <DropdownMenuItem key={i} disabled={i === column} onSelect={() => onMove(i)}>{name}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="flex-1" />
        <Tip label={copied ? "Copied" : "Copy card"}><Button
          variant="ghost"
          size="icon-sm"
          aria-label="Copy card"
          className={cn("text-muted-foreground hover:text-foreground", copied && "bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary")}
          onClick={copyCard}
        >
          <CopyIcon copied={copied} className="size-4" />
        </Button></Tip>
        <Tip label="Delete card"><Button
          variant="ghost"
          size="icon-sm"
          aria-label="Delete card"
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20"
          onClick={onDelete}
        >
          <Trash2 />
        </Button></Tip>
        <Dialog.Close asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Close" className="text-muted-foreground hover:text-foreground">
            <X />
          </Button>
        </Dialog.Close>
      </div>
      <div className="shrink-0 px-5 pt-2 pb-1">
        <Dialog.Title className="sr-only">{parts.title || "Card"}</Dialog.Title>
        {title !== null ? (
          <CardInput
            label="Title"
            field={titleBox}
            placeholder="Title"
            notePath={notePath}
            value={title}
            caretAt={titleCaret.current}
            onChange={typeTitle}
            onFinish={finishTitle}
            className={cn(FIELD, WRITING, TITLE)}
          />
        ) : (
          <div
            ref={(element) => {
              shownTitle.current = element;
              if (element) titleBox.current = element;
            }}
            role="group"
            aria-label="Edit title"
            tabIndex={0}
            onClick={(event) => {
              if (isOwnClick(event)) startTitle(caretIn(parts.title, event));
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.target !== event.currentTarget) return;
              event.preventDefault();
              startTitle(parts.title.length);
            }}
            className={cn(FIELD, SHOWN)}
          >
            {parts.title
              ? <CardText text={parts.title} notePath={notePath} className={TITLE} />
              : <p className={cn(TITLE, "text-muted-foreground")}>Title</p>}
          </div>
        )}
      </div>
      <div ref={scroller} className="flex min-h-0 flex-col gap-5 overflow-y-auto px-5 pt-2 pb-5">
        <section aria-label="Description">
          <SectionHeading icon={<AlignLeft className="size-[18px]" />} name="Description" />
          {notes !== null ? (
            <CardEditor
              label="Description"
              field={notesBox}
              notePath={notePath}
              value={notes}
              at={notesPoint.current}
              scrollRef={scroller}
              onChange={(next) => {
                setNotes(next);
                writeNotes(next);
              }}
              onFinish={finishNotes}
              // Three lines at least, for room to write.
              className={cn(FIELD, WRITING, "min-h-[5.125rem] cursor-text")}
            />
          ) : (
            <div
              ref={(element) => {
                preview.current = element;
                if (element) notesBox.current = element;
              }}
              data-card-input
              role="group"
              aria-label={list.notes ? "Edit description" : "Add a description"}
              tabIndex={0}
              onClick={openNotes}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.target !== event.currentTarget) return;
                event.preventDefault();
                describe(null);
              }}
              className={cn(FIELD, SHOWN)}
            >
              {list.notes
                ? <CardText text={list.notes} notePath={notePath} className="card-notes" onToggle={(line) => onToggle(line + parts.offset)} />
                : <p className={cn(NOTES, "text-muted-foreground")}>Add a description…</p>}
              <PictureTools
                box={preview}
                look={(picture) => {
                  const pictures = picturesIn(text);
                  const at = placeOf(picture);
                  return pictures[at]?.at ? { cover: coverAt(pictures.map(titleOf)) === at, removable: withoutPicture(text, at).trim() !== "" } : null;
                }}
                onCover={(picture) => change(toggleCoverIn(text, placeOf(picture)))}
                onRemove={removePicture}
              />
            </div>
          )}
        </section>

        <div ref={checklistBox} className="-mx-2 flex shrink-0 flex-col px-2">
          {hasChecklist ? (
            <section aria-label="Checklist">
              <SectionHeading icon={<ListTodo className="size-[18px]" />} name="Checklist">
                {list.items.length > 0 && <span className={COUNT}>{done}/{list.items.length}</span>}
              </SectionHeading>
              <div role="progressbar" aria-label="Checklist progress" aria-valuenow={done} aria-valuemin={0} aria-valuemax={list.items.length} data-slot="progress" className="relative mt-0.5 mb-2.5 h-2 overflow-hidden rounded-full bg-muted">
                {/* Slid along and not stretched, which would flatten its round end. Empty, it goes a little further, to take its shadow along. */}
                <div data-slot="progress-fill" className="h-full rounded-full bg-primary transition-transform duration-200 ease-out motion-reduce:transition-none" style={{ transform: `translateX(${done ? (done / list.items.length - 1) * 100 : -102}%)` }} />
              </div>
              <ul ref={items}>
                <AnimatePresence initial={false}>
                  {list.items.map((entry, i) => {
                    // A new item is written in the field below until it is finished.
                    if (item?.adding && item.index === i) return null;
                    const checked = entry.mark !== " ";
                    return (
                      <ChecklistRow key={named.current[i].id}>
                        <label className={ITEM_BOX}>
                          <Checkbox
                            className={CHECKBOX}
                            checked={checked}
                            aria-label={entry.text || "Checklist item"}
                            onCheckedChange={() => {
                              onSettle();
                              onToggle(entry.line + parts.offset);
                            }}
                          />
                        </label>
                        <div className={ITEM_FIELD}>
                          {item && !item.adding && item.index === i ? itemInput("Checklist item", "Item") : (
                            <>
                              <div
                                role="group"
                                tabIndex={0}
                                aria-label={`Edit ${entry.text}`}
                                onClick={(event) => {
                                  if ((event.target as Element).closest("a, img") || window.getSelection()?.toString()) return;
                                  startItem({ adding: false, index: i, draft: entry.text, caret: caretIn(entry.text, event) });
                                }}
                                onKeyDown={(event) => {
                                  if (event.key !== "Enter" || event.target !== event.currentTarget) return;
                                  event.preventDefault();
                                  startItem({ adding: false, index: i, draft: entry.text, caret: entry.text.length });
                                }}
                                className={cn("-my-1 -ml-1.5 min-w-0 flex-1 cursor-text rounded-sm py-1 pl-1.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50", checked && "text-muted-foreground line-through")}
                              >
                                <CardText text={entry.text} notePath={notePath} className={CARD_TEXT} />
                              </div>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Remove ${entry.text}`}
                                className="-my-0.5 -mr-1.5 size-7 shrink-0 text-muted-foreground opacity-0 group-hover/item:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                                onClick={() => {
                                  onSettle();
                                  writeItems(list.items.filter((_, j) => j !== i));
                                  onSettle();
                                }}
                              >
                                <X className="size-4" />
                              </Button>
                            </>
                          )}
                        </div>
                      </ChecklistRow>
                    );
                  })}
                </AnimatePresence>
              </ul>
              {addingItem ? (
                <div ref={newItem} className={cn(ITEM, "-mr-2")}>
                  <span className={ITEM_BOX}><Checkbox className={CHECKBOX} disabled aria-hidden tabIndex={-1} /></span>
                  <div className={ITEM_FIELD}>{itemInput("New item", "Add an item…")}</div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => startItem({ adding: true, index: null, draft: "", caret: 0 })}
                  className={cn(ADD_ITEM, CARD_TEXT, "w-[calc(100%+1rem)] text-left text-muted-foreground outline-none hover:text-foreground focus-visible:border-ring")}
                >
                  <Plus className="my-[3px] size-[18px]" />
                  Add an item…
                </button>
              )}
            </section>
          ) : (
            <Button variant="secondary" size="sm" className={cn(QUIET, "self-start")} onClick={() => startItem({ adding: true, index: null, draft: "", caret: 0 })}>
              <ListTodo className="size-4" />
              Add checklist
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

/** Leaving is a little faster, and its text is gone before the others have closed the gap. */
const ROW_SHOWN = { height: "auto", transition: { duration: ITEM_IN / 1000, ease: EASE_OUT }, transitionEnd: { overflow: "visible" } };
const ROW_EXIT = { height: 0, opacity: 0, overflow: "hidden", transition: { duration: ITEM_OUT / 1000, ease: EASE_OUT, opacity: { duration: 0.08, ease: EASE_OUT } } };
const AT_ONCE = { duration: 0 };

/**
 * Makes room for itself as it is added, and gives it back as it is removed. What is below,
 * and the card's own height, go along with it. The space under it is its own, to go with it too.
 */
function ChecklistRow({ children }: { children: React.ReactNode }) {
  const reduceMotion = useReducedMotion();
  const present = useIsPresent();
  const row = useRef<HTMLLIElement>(null);
  // On its way out it can't be pressed again.
  useLayoutEffect(() => { row.current?.toggleAttribute("inert", !present); }, [present]);
  return (
    <motion.li
      ref={row}
      className="-mr-2"
      initial={reduceMotion ? false : { height: 0, overflow: "hidden" }}
      animate={ROW_SHOWN}
      exit={reduceMotion ? { opacity: 0, transition: AT_ONCE } : ROW_EXIT}
    >
      <div className={cn(ITEM, "pb-0.5")}>{children}</div>
    </motion.li>
  );
}

/** One line of the checklist: its box, and next to it the text, which alone is the field. */
const ITEM = "flex items-start gap-[3px] pl-px";

/** As far down as the first line of the text. */
const ITEM_BOX = "mt-[5px] flex h-6 items-center";

/** Outlined like the other fields while it is written. */
const ITEM_FIELD = "group/item flex min-w-0 flex-1 items-start gap-2.5 rounded-md border border-transparent py-1 pr-2 pl-1.5 transition-colors hover:bg-foreground/[0.04] has-[textarea]:border-primary has-[textarea]:bg-foreground/[0.04]";

/** One button from end to end, with its sign and words where the items have their box and text. */
const ADD_ITEM = "-mx-2 flex items-start gap-2.5 rounded-md border border-transparent px-2 py-1 transition-colors hover:bg-foreground/[0.04]";

function SectionHeading({ icon, name, children }: { icon: React.ReactNode; name: string; children?: React.ReactNode }) {
  return (
    <div className="mb-1.5 flex h-7 items-center gap-2.5 pl-px text-muted-foreground">
      {icon}
      <h3 className="flex-1 text-sm font-semibold text-foreground">{name}</h3>
      {children}
    </div>
  );
}
