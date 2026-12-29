import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { CardFront } from "./CardFront";
import { EASE, SHIFT } from "./motion";
import { CARD, LIFTED, TILTED, UNDER } from "./styles";

export interface Carried {
  id: string;
  text: string;
  /** Where it lay, from the card it was picked up by; null when it was out of sight. */
  from: { x: number; y: number } | null;
}

/** Cards on their way to the stack at once. The rest are only counted. */
const FLYING = 12;

/** What follows the pointer: the card it holds, with the others it carries gathered under it. */
export function CardStack({ text, others, notePath, grip, still }: {
  text: string;
  others: Carried[];
  notePath: string;
  /** What it turns around. */
  grip: string;
  /** Moved by keys or with less motion: nothing flies or tilts. */
  still: boolean;
}) {
  const stack = useRef<HTMLDivElement>(null);
  const under = [
    ...others.slice(0, UNDER.length),
    ...(still ? [] : others.slice(UNDER.length).filter((card) => card.from).slice(0, FLYING)),
  ];

  useLayoutEffect(() => {
    if (still) return;
    for (const card of stack.current!.querySelectorAll<HTMLElement>("[data-under]")) {
      const from = under[Number(card.dataset.under)].from;
      if (!from || typeof card.animate !== "function") continue;
      card.animate({ translate: [`${from.x}px ${from.y}px`, "0px 0px"] }, { duration: SHIFT, easing: EASE });
      // Under the cards that show, it is gone once it has arrived.
      if (Number(card.dataset.under) >= UNDER.length) card.animate({ opacity: [1, 0] }, { duration: SHIFT, easing: "ease-in-out" });
    }
  }, []);

  return (
    // This box stays as it is: where to land is measured from it.
    <div ref={stack} className="relative">
      {under.map((card, i) => (
        <div
          key={card.id}
          data-under={i}
          aria-hidden
          className={cn(CARD, "absolute inset-0 overflow-hidden border-input", UNDER[i] ? !still && UNDER[i] : "opacity-0", still && "translate-y-1.5 scale-x-[0.97]")}
          style={{ transformOrigin: grip, zIndex: -1 - i }}
        >
          <CardFront text={card.text} notePath={notePath} />
        </div>
      )).reverse()}
      <div className={cn(CARD, LIFTED, !still && TILTED, "relative border-input")} style={{ transformOrigin: grip }}>
        <CardFront text={text} notePath={notePath} />
        {others.length > 0 && (
          <span className="absolute -top-2.5 -right-2.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground tabular-nums transition-[opacity,scale] duration-150 ease-out starting:scale-90 starting:opacity-0 in-data-landing:opacity-0 in-data-landing:duration-100">
            {others.length + 1}
          </span>
        )}
      </div>
    </div>
  );
}
