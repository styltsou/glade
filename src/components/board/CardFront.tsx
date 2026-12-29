import { memo, useMemo } from "react";
import { AlignLeft, ListTodo } from "lucide-react";
import { displayImageSrc } from "@/components/editor/extensions/LocalImage";
import { useStore } from "@/store";
import { cn } from "@/lib/utils";
import { CardText } from "./CardText";
import { summarizeCard } from "./parts";
import { CARD_TEXT } from "./styles";

/** What a card shows on the board: its picture, its title and what else it holds. */
export const CardFront = memo(function CardFront({ text, notePath }: { text: string; notePath: string }) {
  const { title, cover, notes, tasks } = useMemo(() => summarizeCard(text), [text]);
  // A changed picture on disk gets a new address.
  useStore((s) => s.assetsVersion);
  const src = cover === null ? null : displayImageSrc(cover, notePath);
  return (
    <div className="min-w-0 flex-1">
      {src && <img src={src} alt="" draggable={false} className="mb-2 h-32 w-full rounded-md object-cover" />}
      {title && <CardText text={title} notePath={notePath} className={CARD_TEXT} />}
      {(notes || tasks.total > 0) && (
        <div className={cn("flex items-center gap-3 text-[13px] text-muted-foreground", title && "mt-1.5")}>
          {notes && <AlignLeft role="img" aria-label="Has a description" className="size-3.5" />}
          {tasks.total > 0 && (
            <span className="flex items-center gap-1 tabular-nums" aria-label={`Checklist: ${tasks.done} of ${tasks.total} done`}>
              <ListTodo aria-hidden className="size-3.5" />
              {tasks.done}/{tasks.total}
            </span>
          )}
        </div>
      )}
    </div>
  );
});
