import { useEffect, useLayoutEffect, useRef } from "react";
import { Plus, X } from "lucide-react";
import type { NewImage } from "@/lib/insertImage";
import { cn } from "@/lib/utils";
import { CardInput } from "./CardInput";
import { CARD_TEXT, ON_PICTURE } from "./styles";
import { useCover } from "./useCover";

/**
 * The button that adds a card. The field that takes its place has its size, so that nothing
 * moves until there is more to show, and its text where the card will have it.
 */
export function AddCard({ onAdd }: { onAdd: () => void }) {
  return (
    <button
      type="button"
      onClick={onAdd}
      // Keeps the card being written from closing under the click.
      onMouseDown={(event) => event.preventDefault()}
      className="m-1.5 mt-1 flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm text-muted-foreground transition-[color,background-color,scale] duration-150 ease-out outline-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.98]"
    >
      <Plus className="size-4" />
      Add card
    </button>
  );
}

export function NewCard({ notePath, value, images, onChange, onFinish }: {
  notePath: string;
  value: string;
  /** Shown above the text, as they will be on the card. */
  images: NewImage[];
  onChange: (value: string, images: NewImage[]) => void;
  onFinish: (again?: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  /** The browser only keeps the line with the caret in sight, and not the field's edge. */
  const toEnd = () => {
    const list = box.current?.closest("[data-cards]");
    if (list) list.scrollTop = list.scrollHeight;
  };
  useEffect(() => {
    toEnd();
    // Tests have no ResizeObserver.
    if (typeof ResizeObserver === "undefined") return;
    // A picture finds its height only once it has loaded.
    const observer = new ResizeObserver(toEnd);
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  // Added with Enter, the last card pushed it down.
  useLayoutEffect(toEnd, [value]);

  return (
    <div
      ref={box}
      // The cards keep 6px between them, which a first one has nothing to keep from.
      className="shrink-0 rounded-lg border border-primary bg-background shadow-xs first:mt-1.5 dark:bg-muted"
      // A press beside the text is not one elsewhere.
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLTextAreaElement)) event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Backspace" || value || !images.length || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onChange(value, images.slice(0, -1));
      }}
    >
      {images.length > 0 && (
        <div className="flex flex-col gap-1.5 px-3 pt-2.5">
          {images.map((image, i) => (
            <Picture key={i} image={image} notePath={notePath} onRemove={() => onChange(value, images.filter((_, other) => other !== i))} />
          ))}
        </div>
      )}
      <CardInput
        label="New card"
        notePath={notePath}
        value={value}
        onChange={(next) => onChange(next, images)}
        onImages={(added) => onChange(value, [...images, ...added])}
        onFinish={onFinish}
        className={cn(CARD_TEXT, "block rounded-none border-0 bg-transparent px-3 py-[5px] shadow-none dark:bg-transparent")}
      />
    </div>
  );
}

function Picture({ image, notePath, onRemove }: { image: NewImage; notePath: string; onRemove: () => void }) {
  const { picture } = useCover(image.src, notePath);
  return (
    <div className="group/picture relative">
      {picture}
      <button
        type="button"
        // From the keyboard, Backspace in the empty field does this.
        tabIndex={-1}
        aria-label="Remove image"
        onClick={onRemove}
        className={cn(ON_PICTURE, "absolute top-1.5 right-1.5 opacity-0 transition-opacity duration-150 group-hover/picture:opacity-100 [@media(hover:none)]:opacity-100")}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
