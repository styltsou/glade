import { forwardRef, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  closestCenter,
  closestCorners,
  DndContext,
  DragOverlay,
  defaultDropAnimationSideEffects,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DropAnimation,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowRight, Copy, Maximize2, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { toast } from "sonner";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { confirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuPortal,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { applyBoardAction, normalizeText, parseBoard, type BoardCard, type ColumnAt } from "@/lib/board";
import { isEditableTarget, isMac } from "@/lib/keybindings";
import { ShortcutText } from "@/components/ui/kbd";
import { Tip, TruncatedTip } from "@/components/ui/tooltip";
import { imageMarkdown, linkImageFiles, type NewImage } from "@/lib/insertImage";
import { cn } from "@/lib/utils";
import { CardDialog } from "./CardDialog";
import { CardFront } from "./CardFront";
import { DROP_IMAGES } from "./CardInput";
import { CardList } from "./CardList";
import { CardStack, type Carried } from "./CardStack";
import { dropEmptyItems } from "./checklist";
import { identify, type Identified } from "./ids";
import { keyboardStep } from "./keyboardMove";
import { EASE, LAND, SHIFT } from "./motion";
import { CARD, COLUMN, COLUMN_HEAD, COLUMN_NAME, COUNT, LIFTED } from "./styles";
import { AddCard, NewCard } from "./NewCard";
import { cardMarkdown, composeCard, splitCard, summarizeCard, withPictures } from "./parts";
import { stackMoves } from "./stack";
import { useBoardEdits } from "./useBoardEdits";
import { useColumnGlide } from "./useColumnGlide";
import { usePan } from "./usePan";

interface BoardViewProps {
  /** The note's Markdown without frontmatter; it must parse as a board. */
  body: string;
  notePath: string;
  onChange: (body: string) => void;
  /** Whether undo and redo keys are for this board. */
  focused: boolean;
  /** Something has to be answered in the pane, so nothing may cover it. */
  blocked?: boolean;
}

/** A new card being written. Its text is in the board as it is typed, so it saves like a note. */
interface CardEdit {
  column: number;
  /** Null while it has no text, so isn't in the board. */
  card: number | null;
  draft: string;
  /** Pictures added to it, which go under its text. */
  images: NewImage[];
  /** The board before this edit, for undo. */
  before: string;
  recorded: boolean;
}

/** A card's text with pictures added to it. */
function addTo(text: string, images: NewImage[]): string {
  if (!images.length) return text;
  const { title, description, gap } = splitCard(text);
  return composeCard(title, withPictures(description, images.map(imageMarkdown).join(" ")), gap);
}

const POINTER = { activationConstraint: { distance: 5 } };

/** While a column is dragged only columns are targets; a card goes where the pointer is. */
const pointerCollisions: CollisionDetection = (args) => {
  const isColumn = (id: unknown) => String(id).startsWith("c:");
  if (isColumn(args.active.id)) {
    return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => isColumn(c.id)) });
  }
  const under = pointerWithin(args);
  const card = under.find((hit) => !isColumn(hit.id));
  if (card) return [card];
  return under.length ? under : closestCorners(args);
};

/** What was carried goes flat and straight on its way into its place, which stays empty until then. */
const landing: DropAnimation = {
  duration: LAND,
  easing: EASE,
  sideEffects: (args) => {
    args.dragOverlay.node.dataset.landing = "";
    return defaultDropAnimationSideEffects({ styles: { active: { opacity: "0" } } })(args);
  },
};

export function BoardView({ body, notePath, onChange, focused, blocked = false }: BoardViewProps) {
  const { latest, revision, act, write, remember, forget, undo, redo } = useBoardEdits(body, onChange);
  const known = useRef<Identified | null>(null);
  const count = useRef(0);
  const { columns, ids } = useMemo(() => {
    const parsed = parseBoard(body);
    // Reading the same board again names it the same, so writing the ref here is safe.
    known.current = identify(known.current, parsed.ok ? parsed.board.columns : [], () => count.current++);
    return known.current;
  }, [body]);

  const [editing, setEditingState] = useState<CardEdit | null>(null);
  const editingRef = useRef<CardEdit | null>(null);
  const setEditing = (next: CardEdit | null) => {
    editingRef.current = next;
    setEditingState(next);
  };
  /** The card opened in the dialog. Kept, with `open` off, until it has faded out. */
  const [opened, setOpened] = useState<{ column: number; card: number; open: boolean; gone?: boolean; key: number } | null>(null);
  const closeCard = () => {
    session.current = null;
    setOpened((current) => current && { ...current, open: false });
  };
  /** The board before the field being written in the dialog, for one undo. */
  const session = useRef<{ before: string; recorded: boolean } | null>(null);
  const [drag, setDrag] = useState<{
    id: string;
    layout: string[][];
    /** Where it was taken hold of, which it turns around. */
    grip: string;
    /** The selected cards that go with it, in the order they have on the board. */
    others: Carried[];
  } | null>(null);
  const [carriedByKeys, setCarriedByKeys] = useState(false);
  /** The place of a column that was just added, for as long as it takes to appear. */
  const [added, setAdded] = useState<number | null>(null);
  useEffect(() => setAdded(null), [added]);
  /** Cards picked with Ctrl or Cmd held, to be dragged together. */
  const [selection, setSelection] = useState<string[]>([]);
  const reduceMotion = useReducedMotion();
  // Set by the arrow keys, which say where they are going; a pointer has no such thing.
  const keyTarget = useRef<string | null>(null);
  /** What to focus once a keyboard drag has ended. Ids are places, so not always where it began. */
  const refocus = useRef<string | null>(null);
  const board = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!refocus.current || drag) return;
    board.current?.querySelector<HTMLElement>(`[data-drag-id="${refocus.current}"]`)?.focus();
    refocus.current = null;
  });

  useLayoutEffect(() => {
    setEditing(null);
    setDrag(null);
    setOpened(null);
    setSelection([]);
  }, [revision]);
  useLayoutEffect(() => {
    if (blocked) closeCard();
  }, [blocked]);

  const arrangement = ids.cards;
  const layout = drag?.layout ?? arrangement;
  /** Where a card is in the file: its column and its place there. */
  const positions = useMemo(
    () => new Map(ids.cards.flatMap((column, i) => column.map((id, j) => [id, [i, j]] as const))),
    [ids],
  );
  const cardOf = (id: string): BoardCard | undefined => {
    const at = positions.get(id);
    return at && columns[at[0]]?.cards[at[1]];
  };

  // One that has been deleted is not selected.
  const selected = selection.filter((id) => positions.has(id));
  const along = useMemo(() => drag?.others.map((card) => card.id) ?? [], [drag?.others]);
  // They leave their columns only now: dnd-kit places what is carried by where its slot is
  // once the drag has started, and the slot moves up when a card above it goes.
  useEffect(() => {
    if (!along.length) return;
    setDrag((current) => current && { ...current, layout: current.layout.map((column) => column.filter((card) => !along.includes(card))) });
  }, [along]);

  const newCard = (column: number): CardEdit => ({ column, card: null, draft: "", images: [], before: latest.current, recorded: false });

  const openCard = (column: number, card: number) => {
    session.current = null;
    setSelection([]);
    // Opened again on its way back, it turns around.
    setOpened((current) => current && !current.gone && current.column === column && current.card === card
      ? { ...current, open: true }
      : { column, card, open: true, key: count.current++ });
  };

  const writeCard = (column: number, card: number, text: string) => {
    const before = latest.current;
    const result = applyBoardAction(before, { type: "editCard", column, card, text });
    // Text that can't be written yet, such as half of a code fence, waits for the next key.
    if (!result.ok || result.body === before) return;
    session.current ??= { before, recorded: false };
    if (!session.current.recorded) {
      remember(session.current.before);
      session.current.recorded = true;
    }
    write(result.body);
  };

  /** Put what is typed into the board, leaving what can't be written for when it is finished. */
  const typed = (draft: string, images: NewImage[]) => {
    const edit = editingRef.current;
    if (!edit) return;
    let { card, recorded } = edit;
    const text = normalizeText(addTo(draft, images));
    const current = latest.current;
    const parsed = parseBoard(current);
    if (!parsed.ok) return;
    if (!text) {
      if (card !== null) {
        const result = applyBoardAction(current, { type: "deleteCard", column: edit.column, card });
        if (result.ok) {
          write(result.body);
          card = null;
        }
      }
    } else {
      const result = applyBoardAction(current, card === null
        ? { type: "addCard", column: edit.column, text }
        : { type: "editCard", column: edit.column, card, text });
      if (result.ok && result.body !== current) {
        if (!recorded) {
          remember(edit.before);
          recorded = true;
        }
        card ??= parsed.board.columns[edit.column].cards.length;
        write(result.body);
      }
    }
    setEditing({ ...edit, draft, images, card, recorded });
  };

  const finish = (again = false) => {
    const edit = editingRef.current;
    if (!edit) return;
    setEditing(null);
    const text = normalizeText(addTo(dropEmptyItems(edit.draft), edit.images));
    if (!text) {
      // An empty card is not written.
      if (edit.recorded) {
        write(edit.before);
        forget();
      }
      return;
    }
    const current = latest.current;
    const result = applyBoardAction(current, edit.card === null
      ? { type: "addCard", column: edit.column, text }
      : { type: "editCard", column: edit.column, card: edit.card, text });
    if (!result.ok) toast.error("Couldn't write the card", { description: result.reason });
    else if (result.body !== current) {
      if (!edit.recorded) remember(edit.before);
      write(result.body);
    }
    if (again) setEditing(newCard(edit.column));
  };

  const deleteColumn = async (column: number) => {
    const { name, cards } = columns[column];
    const before = latest.current;
    if (cards.length) {
      const yes = await confirmDialog({
        title: `Delete “${name}”?`,
        message: `Its ${cards.length === 1 ? "card" : `${cards.length} cards`} will be deleted with it.`,
        confirmLabel: "Delete column",
        destructive: true,
      });
      // Not the column that was asked about, if the board changed meanwhile.
      if (!yes || latest.current !== before) return;
    }
    act({ type: "deleteColumn", column });
  };

  useEffect(() => {
    if (!focused || opened?.open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || isEditableTarget(event)) return;
      if (!(isMac() ? event.metaKey : event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) undo();
      else if (key === "z" || key === "y") redo();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focused, opened?.open, undo, redo]);

  const selecting = selected.length > 0 && focused && !drag && !opened;
  useEffect(() => {
    if (!selecting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isEditableTarget(event) || (event.target as Element).closest?.("[role=menu], [role=dialog]")) return;
      event.preventDefault();
      setSelection([]);
    };
    // Before dnd-kit hears it, so the Escape that ends a drag doesn't do this too.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [selecting]);

  const collisions: CollisionDetection = (args) => {
    if (args.pointerCoordinates) return pointerCollisions(args);
    return [{ id: keyTarget.current ?? args.active.id }];
  };

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const deleteCard = (column: number, card: number) => {
    act({ type: "deleteCard", column, card });
    const deleted = latest.current;
    toast("Card deleted", {
      id: "board-card-deleted",
      // Long enough to read and reach.
      duration: 8000,
      // Only while the delete is still the last change to this board.
      action: { label: "Undo", onClick: () => { if (mounted.current && latest.current === deleted) undo(); } },
    });
  };

  const moveTo = (column: number, card: number, toColumn: number) =>
    act({ type: "moveCard", column, card, toColumn, toCard: columns[toColumn].cards.length });

  /** The board as last drawn, for what comes back to it later. */
  const drawn = useRef({ positions, cardOf });
  drawn.current = { positions, cardOf };
  const addPictures = async (id: string, files: string[]) => {
    const text = cardOf(id)?.text;
    if (text === undefined) return;
    try {
      const added = await linkImageFiles(notePath, files);
      if (!added?.length) return;
      // There may have been a question to answer, and the board may have changed behind it.
      const at = drawn.current.positions.get(id);
      if (!mounted.current || !at || drawn.current.cardOf(id)?.text !== text) {
        toast.error("Couldn't add the image", { description: "The card was changed meanwhile." });
        return;
      }
      const next = addTo(text, added);
      // When it isn't the cover, nothing on the board would show it.
      if (act({ type: "editCard", column: at[0], card: at[1], text: next }) && summarizeCard(text).cover === summarizeCard(next).cover) {
        toast.success(added.length === 1 ? "Image added to the card" : `${added.length} images added to the card`);
      }
    } catch {
      toast.error(files.length === 1 ? "Couldn't add the image" : "Couldn't add the images");
    }
  };
  useEffect(() => {
    const element = board.current;
    if (!element) return;
    const dropped = (event: Event) => {
      const id = (event.target as HTMLElement).dataset.dragId;
      if (id && !drag && !opened) void addPictures(id, (event as CustomEvent<string[]>).detail);
    };
    element.addEventListener(DROP_IMAGES, dropped);
    return () => element.removeEventListener(DROP_IMAGES, dropped);
  });

  // Kept the same: new options would have every card on the board drawn again.
  const keyboardOptions = useMemo(() => {
    const coordinateGetter: KeyboardCoordinateGetter = (event, { context }) => {
      const { active, collisionRect, droppableRects } = context;
      if (!active || !collisionRect || !event.code.startsWith("Arrow")) return undefined;
      event.preventDefault();
      const step = keyboardStep(event.code, String(active.id), collisionRect, [...droppableRects].map(([id, box]) => [String(id), box]));
      if (!step) return undefined;
      keyTarget.current = step.id;
      return { x: step.x, y: step.y };
    };
    return {
      coordinateGetter,
      // Enter is for opening what is focused; Space picks it up.
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    };
  }, []);
  const sensors = useSensors(useSensor(PointerSensor, POINTER), useSensor(KeyboardSensor, keyboardOptions));

  const columnOf = (cards: string[][], id: string) =>
    id.startsWith("c:") ? ids.columns.indexOf(id) : cards.findIndex((column) => column.includes(id));

  const onDragOver = ({ active, over }: DragOverEvent) => {
    const id = String(active.id);
    if (!over || id.startsWith("c:")) return;
    // Carried into another column, it stays where it was put there.
    const target = keyTarget.current;
    if (target && drag && columnOf(drag.layout, id) !== columnOf(drag.layout, target)) keyTarget.current = id;
    setDrag((current) => {
      if (!current) return current;
      const from = columnOf(current.layout, id);
      const to = columnOf(current.layout, String(over.id));
      if (from < 0 || to < 0 || from === to) return current;
      const next = current.layout.map((column) => column.filter((card) => card !== id));
      const at = next[to].indexOf(String(over.id));
      next[to].splice(at < 0 ? next[to].length : at, 0, id);
      return { ...current, layout: next };
    });
  };

  const onDragEnd = ({ active, over, activatorEvent }: DragEndEvent) => {
    const id = String(active.id);
    const current = drag;
    setDrag(null);
    const byKeys = activatorEvent instanceof KeyboardEvent;
    if (byKeys) refocus.current = id;
    if (!current || !over) return;
    if (id.startsWith("c:")) {
      const to = columnOf(current.layout, String(over.id));
      if (to >= 0) act({ type: "moveColumn", column: ids.columns.indexOf(id), to });
      return;
    }
    const toColumn = columnOf(current.layout, id);
    if (toColumn < 0) return;
    let cards = current.layout[toColumn];
    const target = cards.indexOf(String(over.id));
    if (target >= 0) cards = arrayMove(cards, cards.indexOf(id), target);
    const carried = arrangement.flat().filter((card) => card === id || along.includes(card));
    if (!carried.includes(id)) return;
    act(stackMoves(arrangement, carried, toColumn, cards.indexOf(id)));
    setSelection([]);
  };

  /** What goes with a card that is picked up, and where it comes from. */
  const gather = (id: string): Carried[] => {
    if (!selected.includes(id)) return [];
    const lead = cardElement(id)?.getBoundingClientRect();
    return arrangement.flat().filter((other) => other !== id && selected.includes(other)).map((other) => {
      const element = cardElement(other);
      const box = element?.getBoundingClientRect();
      const list = element?.parentElement?.getBoundingClientRect();
      const seen = lead && box && list && box.bottom > list.top && box.top < list.bottom;
      return { id: other, text: cardOf(other)!.text, from: seen ? { x: box.left - lead.left, y: box.top - lead.top } : null };
    });
  };

  const cardElement = (id: string | undefined) => id ? board.current?.querySelector<HTMLElement>(`[data-drag-id="${id}"]`) ?? null : null;
  // Deleted, it leaves as it was, not as the card now in its place.
  const shown = opened && !opened.gone ? columns[opened.column]?.cards[opened.card] : undefined;
  const shownText = useRef("");
  if (shown) shownText.current = shown.text;

  const dragged = drag && !drag.id.startsWith("c:") ? cardOf(drag.id) : undefined;
  const draggedColumn = drag?.id.startsWith("c:") ? columns[ids.columns.indexOf(drag.id)] : undefined;
  const names = useMemo(() => columns.map((column) => column.name), [columns]);
  // Never a new value, so that opening or writing one card doesn't draw all the others again.
  const actions = useRef<CardActions>({} as CardActions);
  actions.current = {
    dragging: !!drag,
    select: (id) => setSelection((current) => current.includes(id) ? current.filter((other) => other !== id) : [...current, id]),
    open: (id) => openCard(...positions.get(id)!),
    move: (id, to) => moveTo(...positions.get(id)!, to),
    remove: (id) => deleteCard(...positions.get(id)!),
  };
  const glide = useColumnGlide(board, body);
  const moveColumn = (column: number, to: number) => {
    glide(cardElement(ids.columns[column])?.closest("section") ?? null);
    if (!act({ type: "moveColumn", column, to })) glide(null);
  };
  const pan = usePan(board, !!drag || !!opened || blocked);

  // Read out while dragging, in place of dnd-kit's messages, which would name ids.
  const named = (id: unknown) => String(id).startsWith("c:")
    ? `column ${columns[ids.columns.indexOf(String(id))]?.name}`
    : cardOf(String(id))?.text.split("\n")[0] ?? "card";
  const place = (id: unknown) => columns[columnOf(layout, String(id))]?.name;
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${named(active.id)}${selected.length > 1 && selected.includes(String(active.id)) ? ` and ${selected.length - 1} more` : ""}.`,
    onDragOver: ({ active, over }) => over ? `${named(active.id)} is over ${place(over.id)}.` : undefined,
    onDragEnd: ({ active, over }) => `Dropped ${named(active.id)}${over ? ` at ${place(over.id)}` : ""}.`,
    onDragCancel: ({ active }) => `Stopped moving ${named(active.id)}.`,
  };

  return (
    <DndContext
      key={revision}
      sensors={sensors}
      collisionDetection={collisions}
      accessibility={{ announcements, restoreFocus: false }}
      onDragStart={({ active, activatorEvent }) => {
        const id = String(active.id);
        const box = cardElement(id)?.getBoundingClientRect();
        const at = activatorEvent as PointerEvent;
        const byKeys = activatorEvent instanceof KeyboardEvent;
        keyTarget.current = null;
        setCarriedByKeys(byKeys);
        const others = gather(id);
        // Picking up another card is not about the selected ones.
        if (!selected.includes(id)) setSelection([]);
        setDrag({
          id,
          layout: arrangement,
          others,
          grip: box && !byKeys ? `${at.clientX - box.left}px ${at.clientY - box.top}px` : "center",
        });
      }}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={({ active, activatorEvent }) => {
        if (activatorEvent instanceof KeyboardEvent) refocus.current = String(active.id);
        setDrag(null);
      }}
    >
      <div
        ref={board}
        data-board
        data-pan={pan.mode}
        {...pan.handlers}
        onClick={(event) => {
          // Menus and dialogs are not in the board, though their clicks come by here.
          if (!board.current?.contains(event.target as Node) || event.ctrlKey || event.metaKey) return;
          if (!(event.target as Element).closest("[data-drag-id]")) setSelection([]);
        }}
        className="flex h-full min-h-0 scroll-px-8 items-start gap-3 overflow-x-auto px-8 pb-6 pt-0.5 data-mod:cursor-grab data-[pan]:select-none data-[pan=panning]:cursor-grabbing data-[pan=panning]:**:cursor-grabbing! data-[pan=ready]:cursor-grab data-[pan=ready]:**:cursor-grab!"
      >
        <SortableContext items={ids.columns} strategy={horizontalListSortingStrategy}>
          {columns.map((column, i) => (
            <Column
              key={ids.columns[i]}
              id={ids.columns[i]}
              column={column}
              // Follows what is carried, before it is written.
              count={(layout[i] ?? []).filter((card) => !along.includes(card)).length + (drag && layout[i]?.includes(drag.id) ? along.length : 0)}
              receiving={!!dragged && !!layout[i]?.includes(drag!.id)}
              cards={layout[i] ?? []}
              carried={drag?.id ?? null}
              along={along}
              // Keys should answer at once.
              still={!!reduceMotion || (!!drag && carriedByKeys)}
              onRename={(name) => act({ type: "renameColumn", column: i, name })}
              at={i}
              of={columns.length}
              onMove={(to) => moveColumn(i, to)}
              onDelete={() => void deleteColumn(i)}
              onAdd={() => setEditing(newCard(i))}
              isNew={added === i}
              adding={editing?.column === i ? (
                <NewCard notePath={notePath} value={editing.draft} images={editing.images} onChange={typed} onFinish={finish} />
              ) : null}
            >
              <SortableContext items={layout[i] ?? []} strategy={verticalListSortingStrategy}>
                {(layout[i] ?? []).map((id) => {
                  const card = cardOf(id);
                  if (!card) return null;
                  const [from, index] = positions.get(id)!;
                  // A new card is written in the box at the bottom until it is finished.
                  if (editing?.column === from && editing.card === index) return null;
                  return (
                    <Card
                      key={id}
                      id={id}
                      card={card}
                      notePath={notePath}
                      selected={selected.includes(id)}
                      column={from}
                      columns={names}
                      actions={actions}
                    />
                  );
                })}
              </SortableContext>
            </Column>
          ))}
        </SortableContext>
        <AddColumn columns={columns.length} onAdd={(name) => { if (act({ type: "addColumn", name })) setAdded(columns.length); }} />
      </div>
      {opened && (
        <CardDialog
          key={opened.key}
          open={opened.open}
          text={shownText.current}
          notePath={notePath}
          column={opened.column}
          columns={names}
          onWrite={(text) => writeCard(opened.column, opened.card, text)}
          onSettle={() => { session.current = null; }}
          onToggle={(line) => {
            session.current = null;
            act({ type: "toggleTask", column: opened.column, card: opened.card, line });
          }}
          onMove={(to) => {
            session.current = null;
            const card = columns[to].cards.length;
            if (act({ type: "moveCard", column: opened.column, card: opened.card, toColumn: to, toCard: card })) {
              setOpened({ ...opened, column: to, card });
            }
          }}
          onDelete={() => {
            deleteCard(opened.column, opened.card);
            session.current = null;
            setOpened({ ...opened, open: false, gone: true });
          }}
          onClose={closeCard}
          container={board.current?.closest<HTMLElement>("[data-pane-index]") ?? undefined}
          onLeave={() => cardElement(ids.cards[opened.column]?.[opened.card])?.focus()}
          onClosed={() => setOpened(null)}
        />
      )}
      {createPortal(
        <DragOverlay
          // Not after keys, which should answer at once.
          dropAnimation={carriedByKeys || reduceMotion ? null : landing}
        >
          {dragged && (
            <CardStack text={dragged.text} others={drag!.others} notePath={notePath} grip={drag!.grip} still={carriedByKeys || !!reduceMotion} />
          )}
          {draggedColumn && (
            <div>
              <div className={cn(COLUMN, LIFTED, "overflow-hidden pb-1.5 ring-1 ring-border")} style={{ transformOrigin: drag!.grip }}>
                <div className={cn(COLUMN_HEAD, "px-3")}>
                  <span className={cn(COLUMN_NAME, "truncate")}>{draggedColumn.name}</span>
                  <span className={COUNT}>{draggedColumn.cards.length}</span>
                </div>
                <div className="flex flex-col gap-1.5 px-1.5">
                  {draggedColumn.cards.map((card, i) => (
                    <div key={i} className={CARD}>
                      <CardFront text={card.text} notePath={notePath} />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}

function useSortableStyle(id: string) {
  const reduceMotion = useReducedMotion();
  const sortable = useSortable({ id, animateLayoutChanges: () => false, transition: { duration: SHIFT, easing: EASE } });
  const style = {
    transform: CSS.Translate.toString(sortable.transform),
    transition: reduceMotion ? undefined : sortable.transition,
  };
  return { ...sortable, style };
}

/** The same for a name and the field that renames it, so the text stays put between them. */
const NAME_BOX = "-ml-1.5 h-7 rounded-md px-1.5 leading-7";

function Column({ id, column, count, receiving, cards, carried, along, still, isNew, children, adding, at, of, onRename, onMove, onDelete, onAdd }: {
  id: string;
  column: ColumnAt;
  count: number;
  /** A card is being carried over it. */
  receiving: boolean;
  cards: string[];
  carried: string | null;
  along: string[];
  still: boolean;
  /** It takes the place of the field it was named in. */
  isNew: boolean;
  children: React.ReactNode;
  adding: React.ReactNode;
  /** Its place on the board, and how many columns there are. */
  at: number;
  of: number;
  onRename: (name: string) => void;
  onMove: (to: number) => void;
  onDelete: () => void;
  onAdd: () => void;
}) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, style, isDragging } = useSortableStyle(id);
  // As it was when it appeared: columns can change places.
  const [grows] = useState(isNew);
  const [name, setName] = useState<string | null>(null);
  // Read by blur, which must not see a rename that already ended.
  const nameRef = useRef<string | null>(null);
  const update = (next: string | null) => {
    nameRef.current = next;
    setName(next);
  };
  const commit = () => {
    const next = nameRef.current;
    update(null);
    if (next !== null) onRename(next);
  };
  // The menu gives focus back to its button as it closes, after which the field can take it.
  const renameNext = useRef(false);
  const options = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  const moveItem = (label: string, to: number, possible: boolean) => (
    <DropdownMenuItem disabled={!possible} onSelect={() => { moved.current = true; onMove(to); }}>{label}</DropdownMenuItem>
  );

  return (
    <section
      ref={setNodeRef}
      style={style}
      aria-label={column.name}
      className={cn(
        COLUMN,
        // Unlike the board's empty space and the cards, a column isn't dragged by its own.
        "group/column in-data-mod:cursor-default ring-1 ring-transparent transition-[box-shadow] duration-150 ease-out",
        receiving && "ring-input",
        isDragging && "opacity-40",
      )}
    >
      <div
        ref={setActivatorNodeRef}
        data-drag-id={id}
        {...attributes}
        {...listeners}
        aria-label={`Column ${column.name}`}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter") {
            event.preventDefault();
            update(column.name);
          } else listeners?.onKeyDown?.(event);
        }}
        className={cn(COLUMN_HEAD, "relative isolate cursor-grab rounded-t-xl pr-1.5 pl-3 outline-none focus-visible:ring-2 focus-visible:ring-ring/50")}
      >
        {/* The field it was named in, fading from around the name. */}
        {grows && <span aria-hidden className="pointer-events-none absolute inset-x-1.5 top-2 -z-10 h-7 rounded-md bg-background opacity-0 ring-1 ring-primary transition-opacity duration-150 ease-out starting:opacity-100 motion-reduce:hidden" />}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {name === null ? (
            <TruncatedTip label={column.name} align="start"><h2 className={cn(COLUMN_NAME, NAME_BOX, "-mr-1 cursor-pointer truncate transition-[background-color] duration-150 ease-out hover:bg-foreground/[0.06]")} onClick={() => update(column.name)}>{column.name}</h2></TruncatedTip>
          ) : (
            <input
              autoFocus
              aria-label="Column name"
              value={name}
              onChange={(event) => update(event.target.value)}
              onFocus={(event) => event.target.select()}
              onBlur={commit}
              onPointerDown={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
                event.preventDefault();
                event.stopPropagation();
                commit();
              }}
              className={cn(COLUMN_NAME, NAME_BOX, "min-w-0 flex-1 bg-background outline-none ring-1 ring-primary")}
            />
          )}
          <span className={COUNT}>{count}</span>
        </div>
        <DropdownMenu>
          {/* The tooltip takes `data-state` for its own, so an open menu shows by `aria-expanded`. */}
          <Tip label="Column options"><DropdownMenuTrigger asChild>
            <Button ref={options} variant="ghost" size="icon-sm" aria-label={`Options for ${column.name}`} className="size-7 text-muted-foreground opacity-0 transition-[opacity,background-color,color] duration-150 hover:bg-foreground/[0.06] hover:text-foreground dark:hover:bg-foreground/[0.06] group-hover/column:opacity-100 focus-visible:opacity-100 aria-expanded:bg-foreground/[0.09] aria-expanded:text-foreground aria-expanded:opacity-100 [@media(hover:none)]:opacity-100" onPointerDown={(event) => event.stopPropagation()} onFocus={noTip}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger></Tip>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(event) => {
              if (moved.current) {
                // Still on its way there: focusing it as usual would scroll the board to where it is now.
                moved.current = false;
                event.preventDefault();
                options.current?.focus({ preventScroll: true });
              }
              if (!renameNext.current) return;
              renameNext.current = false;
              event.preventDefault();
              update(column.name);
            }}
          >
            <DropdownMenuItem onSelect={() => { renameNext.current = true; }}>Rename</DropdownMenuItem>
            {of > 1 && (
              <>
                <DropdownMenuSeparator />
                {moveItem("Move left", at - 1, at > 0)}
                {moveItem("Move right", at + 1, at < of - 1)}
                {moveItem("Move to start", 0, at > 0)}
                {moveItem("Move to end", of - 1, at < of - 1)}
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>Delete column</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <CardList cards={cards} carried={carried} along={along} still={still} writing={!!adding} isNew={grows}>
        {children}
        {adding}
      </CardList>
      {adding ? (
        <div className="h-1 shrink-0" />
      ) : (
        <AddCard onAdd={onAdd} />
      )}
    </section>
  );
}

/** Focus comes back to a menu's button as the menu closes, which is not asking what the button is. Radix leaves a prevented event alone. */
const noTip = (event: ReactFocusEvent) => event.preventDefault();

interface CardActions {
  dragging: boolean;
  /** Adds it to the selected cards, or takes it out. */
  select: (id: string) => void;
  open: (id: string) => void;
  move: (id: string, column: number) => void;
  remove: (id: string) => void;
}

const Card = memo(function Card({ id, card, notePath, selected, column, columns, actions }: {
  id: string;
  card: BoardCard;
  notePath: string;
  selected: boolean;
  /** The column it is in, and the names of all of them, to send it to another. */
  column: number;
  columns: string[];
  actions: { readonly current: CardActions };
}) {
  const elsewhere = columns.flatMap((name, to) => (to === column ? [] : [{ to, name }]));
  const onOpen = () => actions.current.open(id);
  const onCopy = () => {
    void writeText(cardMarkdown(card.text))
      .then(() => toast.success("Card copied"))
      .catch(() => toast.error("Couldn't copy the card"));
  };
  const onMove = (to: number) => actions.current.move(id, to);
  const onDelete = () => actions.current.remove(id);
  const element = useRef<HTMLDivElement>(null);
  // The dialog opens once the menu has closed, or the two would fight over the keyboard.
  const openNext = useRef(false);
  // A menu opened from the keyboard gives focus back to the card.
  const byKeys = useRef(false);

  /** Opens the menu a right-click would, at a point or else under the card. */
  const openMenu = (card: Element, x = 0, y = 0) => {
    const box = card.getBoundingClientRect();
    const at = x || y ? { clientX: x, clientY: y } : { clientX: box.left, clientY: box.bottom };
    card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, ...at }));
  };

  /** Whether the key was for the card. */
  const onKey = (event: ReactKeyboardEvent) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      // Not every webview turns these keys into a right-click.
      event.preventDefault();
      byKeys.current = true;
      openMenu(event.currentTarget);
    } else if (event.key === "Enter") {
      event.preventDefault();
      onOpen();
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onDelete();
    } else return false;
    return true;
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <CardBox ref={element} id={id} selected={selected} actions={actions} onKey={onKey} onClick={(event) => (isMac() ? event.metaKey : event.ctrlKey) ? actions.current.select(id) : onOpen()}>
          <CardFront text={card.text} notePath={notePath} />
        </CardBox>
      </ContextMenuTrigger>
      <ContextMenuContent
        className="min-w-48"
        onCloseAutoFocus={() => {
          if (openNext.current) onOpen();
          else if (byKeys.current) element.current?.focus();
          openNext.current = false;
          byKeys.current = false;
        }}
      >
        <ContextMenuItem onSelect={() => { openNext.current = true; }}>
          <Maximize2 />
          Open
          <ContextMenuShortcut><ShortcutText shortcut={{ key: "Enter" }} /></ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onSelect={onCopy}>
          <Copy />
          Copy
        </ContextMenuItem>
        {elsewhere.length > 0 && (
          <ContextMenuSub>
            <ContextMenuSubTrigger className="gap-2">
              <ArrowRight />
              Move to
            </ContextMenuSubTrigger>
            {/* Portalled: the menu clips what overflows it. */}
            <ContextMenuPortal>
              <ContextMenuSubContent className="max-h-72 min-w-40 overflow-y-auto">
                {elsewhere.map(({ to, name }) => (
                  <ContextMenuItem key={to} onSelect={() => onMove(to)}>{name}</ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuPortal>
          </ContextMenuSub>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2 />
          Delete
          <ContextMenuShortcut>Del</ContextMenuShortcut>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
});

/**
 * The card itself, apart from its menu and what is on it: this much of every card is
 * drawn again each time a drag starts, passes over something or ends.
 */
const CardBox = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<"div"> & {
  id: string;
  selected: boolean;
  actions: { readonly current: CardActions };
  onKey: (event: ReactKeyboardEvent) => boolean;
}>(function CardBox({ id, selected, actions, onKey, onPointerDown, style: given, children, ...trigger }, ref) {
  const { setNodeRef, attributes, listeners, style, isDragging } = useSortableStyle(id);
  const setRef = useCallback((node: HTMLDivElement | null) => {
    setNodeRef(node);
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  }, [ref, setNodeRef]);
  return (
    <div
      {...trigger}
      ref={setRef}
      data-drag-id={id}
      style={{ ...given, ...style }}
      {...attributes}
      {...listeners}
      aria-haspopup="dialog"
      aria-pressed={selected || attributes["aria-pressed"]}
      onPointerDown={(event) => {
        listeners?.onPointerDown?.(event);
        onPointerDown?.(event);
      }}
      onKeyDown={(event) => {
        // Not a key meant for something inside the card, or for the card being carried.
        if (event.target !== event.currentTarget || actions.current.dragging) return;
        if (!onKey(event)) listeners?.onKeyDown?.(event);
      }}
      className={cn(
        CARD,
        "cursor-pointer in-data-mod:cursor-grab in-data-mod:active:cursor-grabbing outline-none transition-[border-color,box-shadow,scale] duration-150 ease-out hover:border-input hover:shadow-xs focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.99] data-[state=open]:border-ring",
        // Pictures from the file manager are over it.
        "data-drop:border-primary data-drop:ring-1 data-drop:ring-primary",
        selected && !isDragging && "border-primary ring-1 ring-primary hover:border-primary",
        // Where the carried card will land.
        isDragging && "border-dashed border-input bg-foreground/[0.03] shadow-none *:invisible dark:bg-foreground/[0.03]",
      )}
    >
      {children}
    </div>
  );
});

function AddColumn({ columns, onAdd }: { columns: number; onAdd: (name: string) => void }) {
  const reduceMotion = useReducedMotion();
  const field = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const toEnd = (behavior: ScrollBehavior) => {
    const board = (field.current ?? button.current)?.closest("[data-board]");
    board?.scrollTo?.({ left: board.scrollWidth, behavior });
  };
  const [name, setName] = useState<string | null>(null);
  const nameRef = useRef<string | null>(null);
  const update = (next: string | null) => {
    nameRef.current = next;
    setName(next);
  };
  const commit = () => {
    const next = nameRef.current;
    update(null);
    if (next?.trim()) onAdd(next);
  };

  const writing = name !== null;
  useLayoutEffect(() => {
    if (!writing) return;
    // From here and not with @starting-style, which WebKit passes over for what takes focus at once.
    if (typeof card.current!.animate === "function") {
      const timing = { duration: SHIFT, easing: EASE };
      card.current!.animate({ opacity: [0, 1], ...(reduceMotion ? {} : { scale: ["0.97", "1"] }) }, timing);
      card.current!.previousElementSibling!.animate({ opacity: [1, 0] }, timing);
    }
    // Focus would jump there by itself.
    field.current!.focus({ preventScroll: true });
    // Typing replaces the name it starts with.
    field.current!.select();
    toEnd(reduceMotion ? "auto" : "smooth");
  }, [writing]);
  /** Added with Enter, the new column stays in view. Not by a click elsewhere, which is about something else. */
  const follow = useRef(false);
  useLayoutEffect(() => {
    if (follow.current) toEnd(reduceMotion ? "auto" : "smooth");
    follow.current = false;
  }, [columns]);

  if (name === null) {
    return (
      // As wide as a column: it stands where the next one goes.
      <Button ref={button} variant="ghost" className="h-11 w-72 shrink-0 rounded-xl border border-dashed border-input text-sm font-normal text-muted-foreground" onClick={() => update("New column")}>
        <Plus className="size-4" />
        Add column
      </Button>
    );
  }
  return (
    <div className="relative shrink-0">
      {/* The button it takes the place of. */}
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-xl border border-dashed border-input opacity-0" />
      {/* The header of the column it will be, so that the name is already in its place. */}
      <div ref={card} className={COLUMN}>
        <div className={cn(COLUMN_HEAD, "pr-1.5 pl-3")}>
          <input
            ref={field}
            aria-label="New column name"
            placeholder="Column name"
            value={name}
            onChange={(event) => update(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
              event.preventDefault();
              event.stopPropagation();
              if (event.key === "Escape") update(null);
              else {
                follow.current = !!nameRef.current?.trim();
                commit();
              }
            }}
            className={cn(COLUMN_NAME, NAME_BOX, "min-w-0 flex-1 bg-background outline-none ring-1 ring-primary")}
          />
        </div>
      </div>
    </div>
  );
}
