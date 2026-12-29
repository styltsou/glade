import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { CARD, COLUMN, COLUMN_HEAD } from "./styles";

/** The widths of the lines on each card, column by column. */
const COLUMNS = [
  [["w-3/5"], ["w-full", "w-2/3"], ["w-4/5"]],
  [["w-11/12", "w-1/2"], ["w-2/3"]],
  [["w-1/2"], ["w-3/4"], ["w-full", "w-2/5"], ["w-3/5"]],
  [["w-2/3"]],
];

/** A board on its way, laid out as one: what is under a note's toolbar until it is there. */
export function BoardSkeleton() {
  return (
    <div className="flex flex-1 flex-col overflow-hidden px-8 py-8">
      {/* The title, when it was last edited, its tags and its properties. Spaced as they are, so the columns stay put. */}
      <Skeleton className="mt-2 mb-4 h-9 w-40 bg-foreground/10" />
      <Skeleton className="mb-4.5 h-4 w-36 bg-foreground/10" />
      <Skeleton className="mb-5.5 h-7 w-20 rounded-full bg-foreground/10" />
      <Skeleton className="mb-5.5 h-4 w-24 bg-foreground/10" />
      <div className="flex min-h-0 flex-1 items-start gap-3 pt-0.5">
        {COLUMNS.map((cards, i) => (
          <div key={i} className={cn(COLUMN, "pb-1.5")}>
            <div className={cn(COLUMN_HEAD, "px-3")}>
              <Skeleton className="h-4 w-20 bg-foreground/10" />
            </div>
            <div className="flex flex-col gap-1.5 px-1.5 py-0.5">
              {cards.map((lines, j) => (
                <div key={j} className={cn(CARD, "flex-col gap-0")}>
                  {lines.map((width, k) => (
                    // As high as a line of a card's text.
                    <div key={k} className="flex h-6 w-full items-center">
                      <Skeleton className={cn("h-3.5 bg-foreground/10", width)} />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
