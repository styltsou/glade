import { useEffect, useRef, useState, type RefObject } from "react";
import { PanelTop, X } from "lucide-react";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { ON_PICTURE } from "./styles";

/** Smaller than this, the buttons would cover a picture, so they stand beside it. */
const ROOM = { width: 88, height: 40 };

/**
 * What can be done with the picture under the pointer: make it the card's cover, or not, and
 * remove it. Lies over the text it is in, which must be positioned, whether that is shown or written.
 */
export function PictureTools({ box, look, onCover, onRemove }: {
  box: RefObject<HTMLElement | null>;
  /** Whether a picture is the cover and can be removed; null when nothing can be done with it. */
  look: (picture: HTMLImageElement) => { cover: boolean; removable: boolean } | null;
  onCover: (picture: HTMLImageElement) => void;
  onRemove: (picture: HTMLImageElement) => void;
}) {
  const [over, setOver] = useState<HTMLImageElement | null>(null);
  const tools = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = box.current!;
    const enter = (event: PointerEvent) => {
      const target = event.target as Element;
      if (tools.current?.contains(target)) return;
      setOver(target instanceof HTMLImageElement && !target.classList.contains("ProseMirror-separator") ? target : null);
    };
    const leave = () => setOver(null);
    element.addEventListener("pointerover", enter);
    element.addEventListener("pointerleave", leave);
    // What is typed moves what it lies on.
    element.addEventListener("keydown", leave);
    return () => {
      element.removeEventListener("pointerover", enter);
      element.removeEventListener("pointerleave", leave);
      element.removeEventListener("keydown", leave);
    };
  }, [box]);

  const state = over?.isConnected ? look(over) : null;
  if (!over || !state) return null;
  const picture = over.getBoundingClientRect();
  const around = box.current!.getBoundingClientRect();
  const beside = picture.width < ROOM.width || picture.height < ROOM.height;
  const left = Math.min(beside ? picture.right : picture.right - 62, around.right - 60) - around.left;
  const label = state.cover ? "Remove cover" : "Use as cover";
  return (
    <div
      ref={tools}
      contentEditable={false}
      className={cn("absolute z-10 flex gap-1", beside && "pl-1")}
      style={{ left: left - box.current!.clientLeft, top: picture.top - around.top - box.current!.clientTop + (beside ? 0 : 6) }}
      // Not a press in the text, nor one that takes the keyboard from it.
      onMouseDown={(event) => { event.preventDefault(); event.stopPropagation(); }}
      onClick={(event) => event.stopPropagation()}
    >
      <Tip label={label}>
        <button type="button" tabIndex={-1} aria-label={label} aria-pressed={state.cover} className={cn(ON_PICTURE, state.cover && "text-primary")} onClick={() => onCover(over)}>
          <PanelTop className="size-3.5" />
        </button>
      </Tip>
      {state.removable && (
        <Tip label="Remove image">
          <button type="button" tabIndex={-1} aria-label="Remove image" className={ON_PICTURE} onClick={() => { onRemove(over); setOver(null); }}>
            <X className="size-3.5" />
          </button>
        </Tip>
      )}
    </div>
  );
}
