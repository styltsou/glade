import { Component, createRef, type ReactNode } from "react";
import { EASE, SHIFT } from "./motion";

interface CardListProps {
  /** The ids of the cards, in order. */
  cards: string[];
  /** The card being carried, which finds its place by itself. */
  carried: string | null;
  /** The cards carried with it, which are in no column until they land. */
  along: string[];
  /** Everything goes to its place at once. */
  still: boolean;
  /** A new card is being written here. */
  writing: boolean;
  /** The column was just named, so only its header has been on screen. */
  isNew: boolean;
  children: ReactNode;
}

interface Before {
  height: number;
  /** Where each card was on screen; null when the cards are the same. */
  tops: Map<string, number> | null;
}

/**
 * The cards of a column. When they change, the column eases to its new height and the
 * cards to their new places. A class, because only a class can see where things are on
 * screen, halfway through a move included, right before React changes them.
 */
export class CardList extends Component<CardListProps> {
  private list = createRef<HTMLDivElement>();
  private resizing: { animation: Animation; to: number } | null = null;
  private sliding = new Map<string, Animation>();

  private elements() {
    return [...this.list.current!.querySelectorAll<HTMLElement>("[data-drag-id]")];
  }

  /** From the top of the column, which may be moving itself. */
  private topOf(card: HTMLElement) {
    return card.getBoundingClientRect().top - this.list.current!.parentElement!.getBoundingClientRect().top;
  }

  componentDidMount() {
    const { list } = this;
    if (!this.props.isNew || typeof list.current!.animate !== "function") return;
    this.resize((list.current!.previousElementSibling as HTMLElement).offsetHeight, this.props.still);
  }

  getSnapshotBeforeUpdate(previous: CardListProps): Before {
    const { cards } = this.props;
    const same = cards.length === previous.cards.length && cards.every((id, i) => id === previous.cards[i]);
    return {
      height: this.list.current!.parentElement!.offsetHeight,
      tops: same ? null : new Map(this.elements().map((card) => [card.dataset.dragId!, this.topOf(card)])),
    };
  }

  componentDidUpdate(previous: CardListProps, _: unknown, before: Before) {
    if (typeof this.list.current!.animate !== "function") return;
    const still = this.props.still || previous.still;
    // A field grows at once with what is typed in it.
    this.resize(before.height, still || (this.props.writing && previous.writing));
    if (before.tops) {
      // What lands with the carried card comes out from under it.
      const slot = previous.carried === null ? undefined : before.tops.get(previous.carried);
      if (slot !== undefined) previous.along.forEach((id) => before.tops!.set(id, slot));
      this.slide(before.tops, still, [this.props.carried, previous.carried]);
    }
  }

  private resize(from: number, still: boolean) {
    const column = this.list.current!.parentElement!;
    const list = this.list.current!;
    const { resizing } = this;
    const time = resizing?.animation.currentTime ?? null;
    resizing?.animation.cancel();
    const to = column.offsetHeight;
    if (resizing && resizing.to === to && !still) {
      // Drawn again on its way there: it carries on.
      resizing.animation.play();
      resizing.animation.currentTime = time;
      return;
    }
    this.resizing = null;
    column.style.overflow = list.style.overflow = "";
    if (still || from === to) return;
    // What is below its cards comes out from its lower edge.
    column.style.overflow = "clip";
    // No scrollbar for the moment its cards don't fit, nor scrolling to one of them.
    if (list.scrollHeight <= list.clientHeight) list.style.overflow = "clip";
    const animation = column.animate({ height: [`${from}px`, `${to}px`] }, { duration: SHIFT, easing: EASE });
    animation.onfinish = () => {
      this.resizing = null;
      column.style.overflow = list.style.overflow = "";
    };
    this.resizing = { animation, to };
  }

  private slide(tops: Map<string, number>, still: boolean, carried: (string | null)[]) {
    this.sliding.forEach((animation) => animation.cancel());
    this.sliding.clear();
    if (still) return;
    const height = this.list.current!.parentElement!.offsetHeight;
    const moved = this.elements().flatMap((card) => {
      const id = card.dataset.dragId!;
      const from = tops.get(id);
      if (from === undefined || carried.includes(id)) return [];
      const to = this.topOf(card);
      // What is scrolled out of sight need not move.
      const seen = Math.min(from, to) < height && Math.max(from, to) > -card.offsetHeight;
      return seen && Math.abs(from - to) >= 1 ? [{ card, id, by: from - to }] : [];
    });
    for (const { card, id, by } of moved) {
      // Added to the transform dnd-kit sets to make room, which goes on under it.
      const animation = card.animate(
        { transform: [`translateY(${by}px)`, "translateY(0px)"] },
        { duration: SHIFT, easing: EASE, composite: "add" },
      );
      animation.onfinish = () => { this.sliding.delete(id); };
      this.sliding.set(id, animation);
    }
  }

  render() {
    return (
      <div ref={this.list} data-cards className="flex min-h-0 grow flex-col gap-1.5 overflow-y-auto px-1.5 py-0.5">
        {this.props.children}
      </div>
    );
  }
}
