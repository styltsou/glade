import { memo, useMemo } from "react";
import { AlignLeft, Image, ImageOff, ListTodo } from "lucide-react";
import { embedOf } from "@/lib/embeds";
import { cn } from "@/lib/utils";
import { CardText } from "./CardText";
import { useCover } from "./useCover";
import { summarizeCard } from "./parts";
import { CARD_TEXT } from "./styles";

/** What a picture that doesn't show is called, on a card with nothing else to go by. */
function fileName(src: string): string {
  if (/^data:/i.test(src)) return "Image";
  const embed = embedOf(src);
  if (embed) return embed.target.split("/").pop()!;
  const name = src.split(/[?#]/)[0].split("/").pop() || src;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** What a card shows on the board: its picture, its title and what else it holds. */
export const CardFront = memo(function CardFront({ text, notePath }: { text: string; notePath: string }) {
  const { title, cover, picture: first, notes, tasks } = useMemo(() => summarizeCard(text), [text]);
  const { missing, picture } = useCover(cover, notePath);
  // Something to tell it by: a picture that can't be shown, or that isn't to be.
  const named = title ? null : missing ? cover : cover === null && !notes && !tasks.total ? first : null;
  return (
    <div className="min-w-0 flex-1">
      {picture}
      {named && (
        <div className="flex items-center gap-1.5 text-[13px] leading-6 text-muted-foreground" aria-label={`${missing ? "Missing image" : "Image"}: ${fileName(named)}`}>
          {missing ? <ImageOff aria-hidden className="size-3.5 shrink-0" /> : <Image aria-hidden className="size-3.5 shrink-0" />}
          <span className="truncate">{fileName(named)}</span>
        </div>
      )}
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
