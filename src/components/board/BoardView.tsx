import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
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
import { ArrowRight, ListTodo, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { toast } from "sonner";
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { applyBoardAction, normalizeText, parseBoard, type BoardCard, type ColumnAt } from "@/lib/board";
import { isEditableTarget, isMac } from "@/lib/keybindings";
import { cn } from "@/lib/utils";
import { CardInput } from "./CardInput";
import { CardText } from "./CardText";
import { dropEmptyItems } from "./checklist";
import { identify, type Identified } from "./ids";
import { keyboardStep } from "./keyboardMove";
import { CARD, COLUMN, LIFTED } from "./styles";
import { useBoardEdits } from "./useBoardEdits";

interface BoardViewProps {
  /** The note's Markdown without frontmatter; it must parse as a board. */
  body: string;
  notePath: string;
  onChange: (body: string) => void;
  /** Whether undo and redo keys are for this board. */
  focused: boolean;
}

/** The card being written. Its text is in the board as it is typed, so it saves like a note. */
interface CardEdit {
  column: number;
  /** Null for a new card that has no text yet, so isn't in the board. */
  card: number | null;
  isNew: boolean;
  draft: string;
  /** The board before this edit, for undo. */
  before: string;
  recorded: boolean;
}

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

export function BoardView({ body, notePath, onChange, focused }: BoardViewProps) {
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
  const [drag, setDrag] = useState<{ id: string; layout: string[][] } | null>(null);
  const [carriedByKeys, setCarriedByKeys] = useState(false);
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
  }, [revision]);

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

  const newCard = (column: number): CardEdit => ({ column, card: null, isNew: true, draft: "", before: latest.current, recorded: false });

  /** With `add`, the card is opened with that after its text, to be written on. */
  const startEdit = (column: number, card: number, add = "") => {
    const at = columns[column]?.cards[card];
    if (at) setEditing({ column, card, isNew: false, draft: at.text + add, before: latest.current, recorded: false });
  };

  /** Put what is typed into the board, leaving what can't be written for when it is finished. */
  const typed = (draft: string) => {
    const edit = editingRef.current;
    if (!edit) return;
    let { card, recorded } = edit;
    const text = normalizeText(draft);
    const current = latest.current;
    const parsed = parseBoard(current);
    if (!parsed.ok) return;
    if (!text) {
      if (edit.isNew && card !== null) {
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
    setEditing({ ...edit, draft, card, recorded });
  };

  const finish = (again = false) => {
    const edit = editingRef.current;
    if (!edit) return;
    setEditing(null);
    const text = normalizeText(dropEmptyItems(edit.draft));
    if (!text) {
      // An empty card is not written, and an emptied one is left as it was.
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
      });
      // Not the column that was asked about, if the board changed meanwhile.
      if (!yes || latest.current !== before) return;
    }
    act({ type: "deleteColumn", column });
  };

  useEffect(() => {
    if (!focused) return;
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
  }, [focused, undo, redo]);

  const collisions: CollisionDetection = (args) => {
    if (args.pointerCoordinates) return pointerCollisions(args);
    return [{ id: keyTarget.current ?? args.active.id }];
  };

  const coordinateGetter: KeyboardCoordinateGetter = (event, { context }) => {
    const { active, collisionRect, droppableRects } = context;
    if (!active || !collisionRect || !event.code.startsWith("Arrow")) return undefined;
    event.preventDefault();
    const step = keyboardStep(event.code, String(active.id), collisionRect, [...droppableRects].map(([id, box]) => [String(id), box]));
    if (!step) return undefined;
    keyTarget.current = step.id;
    return { x: step.x, y: step.y };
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

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter,
      // Enter is for editing what is focused; Space picks it up.
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );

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
      return { id, layout: next };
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
    const at = positions.get(id);
    if (!at) return;
    const [column, card] = at;
    act({ type: "moveCard", column, card, toColumn, toCard: cards.indexOf(id) });
  };

  const dragged = drag && !drag.id.startsWith("c:") ? cardOf(drag.id) : undefined;
  const draggedColumn = drag?.id.startsWith("c:") ? columns[ids.columns.indexOf(drag.id)] : undefined;

  // Read out while dragging, in place of dnd-kit's messages, which would name ids.
  const named = (id: unknown) => String(id).startsWith("c:")
    ? `column ${columns[ids.columns.indexOf(String(id))]?.name}`
    : cardOf(String(id))?.text.split("\n")[0] ?? "card";
  const place = (id: unknown) => columns[columnOf(layout, String(id))]?.name;
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${named(active.id)}.`,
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
        keyTarget.current = null;
        setCarriedByKeys(activatorEvent instanceof KeyboardEvent);
        setDrag({ id: String(active.id), layout: arrangement });
      }}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={({ active, activatorEvent }) => {
        if (activatorEvent instanceof KeyboardEvent) refocus.current = String(active.id);
        setDrag(null);
      }}
    >
      <div ref={board} data-board className="flex h-full min-h-0 scroll-px-8 items-start gap-3 overflow-x-auto px-8 pb-6 pt-0.5">
        <SortableContext items={ids.columns} strategy={horizontalListSortingStrategy}>
          {columns.map((column, i) => (
            <Column
              key={ids.columns[i]}
              id={ids.columns[i]}
              column={column}
              // Follows what is carried, before it is written.
              count={layout[i]?.length ?? column.cards.length}
              receiving={!!dragged && !!layout[i]?.includes(drag!.id)}
              onRename={(name) => act({ type: "renameColumn", column: i, name })}
              onDelete={() => void deleteColumn(i)}
              onAdd={() => setEditing(newCard(i))}
              adding={editing?.isNew && editing.column === i ? (
                <CardInput label="New card" notePath={notePath} value={editing.draft} onChange={typed} onFinish={finish} />
              ) : null}
            >
              <SortableContext items={layout[i] ?? []} strategy={verticalListSortingStrategy}>
                {(layout[i] ?? []).map((id) => {
                  const card = cardOf(id);
                  if (!card) return null;
                  const [from, index] = positions.get(id)!;
                  // A new card is written in the box at the bottom until it is finished.
                  if (editing?.isNew && editing.column === from && editing.card === index) return null;
                  return editing && !editing.isNew && editing.column === from && editing.card === index ? (
                    <CardInput key={id} label="Card" notePath={notePath} value={editing.draft} onChange={typed} onFinish={() => finish()} />
                  ) : (
                    <Card
                      key={id}
                      id={id}
                      card={card}
                      notePath={notePath}
                      dragging={!!drag}
                      elsewhere={columns.flatMap((other, to) => (to === from ? [] : [{ to, name: other.name }]))}
                      onEdit={() => startEdit(from, index)}
                      onAddChecklist={() => startEdit(from, index, "\n- [ ] ")}
                      onToggle={(line) => act({ type: "toggleTask", column: from, card: index, line })}
                      onMove={(to) => moveTo(from, index, to)}
                      onDelete={() => deleteCard(from, index)}
                    />
                  );
                })}
              </SortableContext>
            </Column>
          ))}
        </SortableContext>
        <AddColumn onAdd={(name) => act({ type: "addColumn", name })} />
      </div>
      {createPortal(
        <DragOverlay
          // The card settles into its place. Not after keys, which should answer at once.
          dropAnimation={carriedByKeys || reduceMotion ? null : {
            duration: 180,
            easing: "cubic-bezier(0.23, 1, 0.32, 1)",
            sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: "0" } } }),
          }}
        >
          {dragged && (
            <div className={cn(CARD, LIFTED, "border-input")}>
              <CardText text={dragged.text} notePath={notePath} />
            </div>
          )}
          {draggedColumn && (
            <div className={cn(COLUMN, LIFTED, "overflow-hidden border pb-1.5")}>
              <div className="flex h-10 shrink-0 items-center gap-2 px-3">
                <span className="truncate text-[13px] font-semibold">{draggedColumn.name}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{draggedColumn.cards.length}</span>
              </div>
              <div className="flex flex-col gap-1.5 px-1.5">
                {draggedColumn.cards.map((card, i) => (
                  <div key={i} className={CARD}>
                    <CardText text={card.text} notePath={notePath} />
                  </div>
                ))}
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
  const sortable = useSortable({ id, animateLayoutChanges: () => false });
  const style = {
    transform: CSS.Translate.toString(sortable.transform),
    transition: reduceMotion ? undefined : sortable.transition,
  };
  return { ...sortable, style };
}

function Column({ id, column, count, receiving, children, adding, onRename, onDelete, onAdd }: {
  id: string;
  column: ColumnAt;
  count: number;
  /** A card is being carried over it. */
  receiving: boolean;
  children: React.ReactNode;
  adding: React.ReactNode;
  onRename: (name: string) => void;
  onDelete: () => void;
  onAdd: () => void;
}) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, style, isDragging } = useSortableStyle(id);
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

  return (
    <section
      ref={setNodeRef}
      style={style}
      aria-label={column.name}
      className={cn(
        COLUMN,
        "group/column ring-1 ring-transparent transition-[box-shadow] duration-150 ease-out",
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
        className="flex h-10 shrink-0 cursor-grab items-center gap-2 rounded-t-xl pr-1.5 pl-3 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {name === null ? (
            <h2 className="truncate text-[13px] font-semibold" onClick={() => update(column.name)}>{column.name}</h2>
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
              className="min-w-0 flex-1 rounded border bg-background px-1 text-[13px] font-semibold outline-none focus:border-primary"
            />
          )}
          <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Options for ${column.name}`} className="size-7 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover/column:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100" onPointerDown={(event) => event.stopPropagation()}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(event) => {
              if (!renameNext.current) return;
              renameNext.current = false;
              event.preventDefault();
              update(column.name);
            }}
          >
            <DropdownMenuItem onSelect={() => { renameNext.current = true; }}>Rename</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>Delete column</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex min-h-0 flex-col gap-1.5 overflow-y-auto px-1.5 py-0.5">
        {children}
        {adding}
      </div>
      {adding ? (
        <div className="h-1.5 shrink-0" />
      ) : (
        <button
          type="button"
          onClick={onAdd}
          // Keeps the card being written from closing under the click.
          onMouseDown={(event) => event.preventDefault()}
          className="m-1.5 mt-1 flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground transition-[color,background-color,scale] duration-150 ease-out outline-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.98]"
        >
          <Plus className="size-4" />
          Add card
        </button>
      )}
    </section>
  );
}

function Card({ id, card, notePath, dragging, elsewhere, onEdit, onAddChecklist, onToggle, onMove, onDelete }: {
  id: string;
  card: BoardCard;
  notePath: string;
  dragging: boolean;
  /** The other columns, to send the card to. */
  elsewhere: { to: number; name: string }[];
  onEdit: () => void;
  onAddChecklist: () => void;
  onToggle: (line: number) => void;
  onMove: (column: number) => void;
  onDelete: () => void;
}) {
  const { setNodeRef, attributes, listeners, style, isDragging } = useSortableStyle(id);
  const element = useRef<HTMLDivElement | null>(null);
  // What to do once the menu has closed: a field opened under it would lose focus at once.
  const editNext = useRef<(() => void) | null>(null);
  // A menu opened from the keyboard gives focus back to the card.
  const byKeys = useRef(false);

  /** Opens the menu a right-click would, at a point or else under the card. */
  const openMenu = (card: Element, x = 0, y = 0) => {
    const box = card.getBoundingClientRect();
    const at = x || y ? { clientX: x, clientY: y } : { clientX: box.left, clientY: box.bottom };
    card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, ...at }));
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    // Not a key meant for something inside the card, or for the card being carried.
    if (event.target !== event.currentTarget || dragging) return;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      // Not every webview turns these keys into a right-click.
      event.preventDefault();
      byKeys.current = true;
      openMenu(event.currentTarget);
    } else if (event.key === "Enter") {
      event.preventDefault();
      onEdit();
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onDelete();
    } else listeners?.onKeyDown?.(event);
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={(node) => {
            setNodeRef(node);
            element.current = node;
          }}
          data-drag-id={id}
          style={style}
          {...attributes}
          {...listeners}
          aria-haspopup="menu"
          onKeyDown={onKeyDown}
          // A click made by assistive technology has no position.
          onClick={(event) => openMenu(event.currentTarget, event.clientX, event.clientY)}
          className={cn(
            CARD,
            "cursor-pointer outline-none transition-[border-color,box-shadow,scale] duration-150 ease-out hover:border-input hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.99] data-[state=open]:border-ring",
            // Where the carried card will land.
            isDragging && "border-dashed border-input bg-foreground/[0.03] shadow-none *:invisible dark:bg-foreground/[0.03]",
          )}
        >
          <div className="min-w-0 flex-1">
            <CardText text={card.text} notePath={notePath} onToggle={onToggle} />
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        className="min-w-48"
        onCloseAutoFocus={() => {
          if (editNext.current) editNext.current();
          else if (byKeys.current) element.current?.focus();
          editNext.current = null;
          byKeys.current = false;
        }}
      >
        <ContextMenuItem onSelect={() => { editNext.current = onEdit; }}>
          <Pencil />
          Edit
          <ContextMenuShortcut>Enter</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => { editNext.current = onAddChecklist; }}>
          <ListTodo />
          Add checklist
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
}

function AddColumn({ onAdd }: { onAdd: (name: string) => void }) {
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

  if (name === null) {
    return (
      // As wide as a column: it stands where the next one goes.
      <Button variant="ghost" className="h-10 w-68 shrink-0 rounded-xl border border-dashed border-input text-[13px] font-normal text-muted-foreground" onClick={() => update("")}>
        <Plus className="size-4" />
        Add column
      </Button>
    );
  }
  return (
    <input
      autoFocus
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
        else commit();
      }}
      className="h-10 w-68 shrink-0 rounded-xl border border-primary bg-background px-3 text-[13px] font-semibold outline-none"
    />
  );
}
