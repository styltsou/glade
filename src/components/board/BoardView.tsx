import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  closestCenter,
  closestCorners,
  DndContext,
  DragOverlay,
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
import { MoreHorizontal, Plus, X } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { toast } from "sonner";
import { confirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { applyBoardAction, isChecked, normalizeText, parseBoard, type BoardCard, type ColumnAt } from "@/lib/board";
import { isEditableTarget, isMac } from "@/lib/keybindings";
import { cn } from "@/lib/utils";
import { CardText } from "./CardText";
import { keyboardStep } from "./keyboardMove";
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

const cardId = (column: number, card: number) => `k:${column}:${card}`;
const columnId = (column: number) => `c:${column}`;
const indexes = (id: string) => id.split(":").slice(1).map(Number);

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
  const columns = useMemo(() => {
    const parsed = parseBoard(body);
    return parsed.ok ? parsed.board.columns : [];
  }, [body]);

  const [editing, setEditingState] = useState<CardEdit | null>(null);
  const editingRef = useRef<CardEdit | null>(null);
  const setEditing = (next: CardEdit | null) => {
    editingRef.current = next;
    setEditingState(next);
  };
  const [drag, setDrag] = useState<{ id: string; layout: string[][] } | null>(null);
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

  const arrangement = columns.map((column, i) => column.cards.map((_, j) => cardId(i, j)));
  const layout = drag?.layout ?? arrangement;
  const cardOf = (id: string): BoardCard | undefined => {
    const [column, card] = indexes(id);
    return columns[column]?.cards[card];
  };

  const newCard = (column: number): CardEdit => ({ column, card: null, isNew: true, draft: "", before: latest.current, recorded: false });

  const startEdit = (column: number, card: number) => {
    const at = columns[column]?.cards[card];
    if (at) setEditing({ column, card, isNew: false, draft: at.text, before: latest.current, recorded: false });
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
    const text = normalizeText(edit.draft);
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

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter,
      // Enter is for editing what is focused; Space picks it up.
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );

  const columnOf = (cards: string[][], id: string) =>
    id.startsWith("c:") ? indexes(id)[0] : cards.findIndex((column) => column.includes(id));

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
      if (to < 0) return;
      if (byKeys) refocus.current = columnId(to);
      act({ type: "moveColumn", column: indexes(id)[0], to });
      return;
    }
    const toColumn = columnOf(current.layout, id);
    if (toColumn < 0) return;
    let cards = current.layout[toColumn];
    const target = cards.indexOf(String(over.id));
    if (target >= 0) cards = arrayMove(cards, cards.indexOf(id), target);
    const [column, card] = indexes(id);
    if (byKeys) refocus.current = cardId(toColumn, cards.indexOf(id));
    act({ type: "moveCard", column, card, toColumn, toCard: cards.indexOf(id) });
  };

  const dragged = drag && !drag.id.startsWith("c:") ? cardOf(drag.id) : undefined;
  const draggedColumn = drag?.id.startsWith("c:") ? columns[indexes(drag.id)[0]] : undefined;

  // Read out while dragging, in place of dnd-kit's messages, which would name ids.
  const named = (id: unknown) => String(id).startsWith("c:")
    ? `column ${columns[indexes(String(id))[0]]?.name}`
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
      onDragStart={({ active }) => {
        keyTarget.current = null;
        setDrag({ id: String(active.id), layout: arrangement });
      }}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={({ active, activatorEvent }) => {
        if (activatorEvent instanceof KeyboardEvent) refocus.current = String(active.id);
        setDrag(null);
      }}
    >
      <div ref={board} data-board className="flex h-full min-h-0 items-start gap-3 overflow-x-auto pb-3">
        <SortableContext items={columns.map((_, i) => columnId(i))} strategy={horizontalListSortingStrategy}>
          {columns.map((column, i) => (
            <Column
              key={columnId(i)}
              id={columnId(i)}
              column={column}
              onRename={(name) => act({ type: "renameColumn", column: i, name })}
              onDone={(done) => act({ type: "setDone", column: i, done })}
              onDelete={() => void deleteColumn(i)}
              onAdd={() => setEditing(newCard(i))}
              adding={editing?.isNew && editing.column === i ? (
                <CardInput label="New card" value={editing.draft} onChange={typed} onFinish={finish} />
              ) : null}
            >
              <SortableContext items={layout[i] ?? []} strategy={verticalListSortingStrategy}>
                {(layout[i] ?? []).map((id) => {
                  const card = cardOf(id);
                  const [from, index] = indexes(id);
                  if (!card) return null;
                  // A new card is written in the box at the bottom until it is finished.
                  if (editing?.isNew && editing.column === from && editing.card === index) return null;
                  return editing && !editing.isNew && editing.column === from && editing.card === index ? (
                    <CardInput key={id} label="Card" value={editing.draft} onChange={typed} onFinish={() => finish()} />
                  ) : (
                    <Card
                      key={id}
                      id={id}
                      card={card}
                      notePath={notePath}
                      dragging={!!drag}
                      onEdit={() => startEdit(from, index)}
                      onCheck={(checked) => act({ type: "checkCard", column: from, card: index, checked })}
                      onDelete={() => act({ type: "deleteCard", column: from, card: index })}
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
        // No drop animation: ids are places, and after a move this one is another card's.
        <DragOverlay dropAnimation={null}>
          {dragged && (
            <div className="flex cursor-grabbing items-start gap-2 rounded-md border bg-background p-2 shadow-[var(--elev-pop)]">
              <Checkbox checked={isChecked(dragged)} className="mt-0.5" />
              <CardText text={dragged.text} notePath={notePath} />
            </div>
          )}
          {draggedColumn && (
            <div className="cursor-grabbing rounded-lg border bg-muted p-3 text-sm font-semibold shadow-[var(--elev-pop)]">
              {draggedColumn.name}
              <span className="ml-2 font-normal text-muted-foreground tabular-nums">{draggedColumn.cards.length}</span>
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

function Column({ id, column, children, adding, onRename, onDone, onDelete, onAdd }: {
  id: string;
  column: ColumnAt;
  children: React.ReactNode;
  adding: React.ReactNode;
  onRename: (name: string) => void;
  onDone: (done: boolean) => void;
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
      className={cn("flex max-h-full w-72 shrink-0 flex-col rounded-lg border bg-muted/40", isDragging && "opacity-40")}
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
        className="flex shrink-0 cursor-grab items-center gap-2 rounded-t-lg py-2 pr-2 pl-3 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        {name === null ? (
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold" onClick={() => update(column.name)}>{column.name}</h2>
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
            className="min-w-0 flex-1 rounded border bg-background px-1 text-sm font-semibold outline-none focus:border-primary"
          />
        )}
        <span className="text-xs text-muted-foreground tabular-nums">{column.cards.length}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Options for ${column.name}`} className="size-6 text-muted-foreground" onPointerDown={(event) => event.stopPropagation()}>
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
            <DropdownMenuCheckboxItem checked={column.done} onCheckedChange={(checked) => onDone(checked === true)}>
              Mark cards as done
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>Delete column</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto px-2 py-0.5">
        {children}
        {adding}
      </div>
      <button
        type="button"
        onClick={onAdd}
        // Keeps the card being written from closing under the click.
        onMouseDown={(event) => event.preventDefault()}
        className="m-1 flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <Plus className="size-4" />
        Add card
      </button>
    </section>
  );
}

function Card({ id, card, notePath, dragging, onEdit, onCheck, onDelete }: {
  id: string;
  card: BoardCard;
  notePath: string;
  dragging: boolean;
  onEdit: () => void;
  onCheck: (checked: boolean) => void;
  onDelete: () => void;
}) {
  const { setNodeRef, attributes, listeners, style, isDragging } = useSortableStyle(id);
  const done = isChecked(card);
  const keep = (event: { stopPropagation: () => void }) => event.stopPropagation();

  const onKeyDown = (event: ReactKeyboardEvent) => {
    // Not a key meant for something inside the card, or for the card being carried.
    if (event.target !== event.currentTarget || dragging) return;
    if (event.key === "Enter") {
      event.preventDefault();
      onEdit();
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onDelete();
    } else listeners?.onKeyDown?.(event);
  };

  return (
    <div
      ref={setNodeRef}
      data-drag-id={id}
      style={style}
      {...attributes}
      {...listeners}
      onKeyDown={onKeyDown}
      onClick={onEdit}
      className={cn(
        "group/card relative flex shrink-0 cursor-pointer items-start gap-2 rounded-md border bg-background p-2 shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        isDragging && "opacity-40",
      )}
    >
      <Checkbox
        checked={done}
        aria-label={done ? "Mark as not done" : "Mark as done"}
        className="mt-0.5"
        onPointerDown={keep}
        onClick={keep}
        onCheckedChange={(checked) => onCheck(checked === true)}
      />
      <div className={cn("min-w-0 flex-1", done && "text-muted-foreground")}>
        <CardText text={card.text} notePath={notePath} />
      </div>
      <button
        type="button"
        aria-label="Delete card"
        onPointerDown={keep}
        onClick={(event) => {
          keep(event);
          onDelete();
        }}
        className="absolute top-1 right-1 rounded bg-background p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover/card:opacity-100 hover:text-foreground focus-visible:opacity-100"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

function CardInput({ label, value, onChange, onFinish }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** `again` asks for another new card, after Enter. */
  onFinish: (again?: boolean) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const field = input.current!;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, []);
  useLayoutEffect(() => {
    const field = input.current!;
    field.style.height = "0";
    field.style.height = `${field.scrollHeight + 2}px`;
  }, [value]);

  return (
    <textarea
      ref={input}
      aria-label={label}
      rows={1}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => onFinish()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key !== "Escape" && (event.key !== "Enter" || event.shiftKey)) return;
        event.preventDefault();
        event.stopPropagation();
        onFinish(event.key === "Enter");
      }}
      className="w-full shrink-0 resize-none overflow-hidden rounded-md border border-primary bg-background p-2 text-sm leading-5 outline-none"
    />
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
      <Button variant="ghost" className="shrink-0 justify-start text-muted-foreground" onClick={() => update("")}>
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
      className="w-72 shrink-0 rounded-lg border border-primary bg-background px-3 py-2 text-sm font-semibold outline-none"
    />
  );
}
