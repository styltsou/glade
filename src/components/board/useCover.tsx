import { useReducer, type ReactNode } from "react";
import { displayImageSrc, sizeKey } from "@/components/editor/extensions/LocalImage";
import { useStore } from "@/store";
import { cn } from "@/lib/utils";

/**
 * The covers seen so far, by address: their size, or null for one that can't be shown.
 * A card that is picked up is drawn anew, and must be as tall as it was from the start.
 */
const covers = new Map<string, { width: number; height: number } | null>();

/** A card's picture, and whether it turned out not to be there. */
export function useCover(address: string | null, notePath: string): { missing: boolean; picture: ReactNode } {
  // A changed picture on disk gets a new address.
  useStore((s) => s.assetsVersion);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const src = address === null ? null : displayImageSrc(address, notePath);
  if (!src) return { missing: false, picture: null };
  const key = sizeKey(src);
  const size = covers.get(key);
  const measured = (next: { width: number; height: number } | null) => {
    covers.set(key, next);
    // Another card with the same picture can have measured it first, which this one wasn't drawn with.
    if (size === next || (size && next && size.width === next.width && size.height === next.height)) return;
    redraw();
  };
  const missing = size === null;
  return {
    missing,
    picture: (
      // As wide as the card and as tall as the picture, up to a point: a taller one shows its top.
      // One that isn't there is only hidden, so that it comes back with its file.
      <div className={cn("max-h-64 overflow-hidden rounded-md bg-foreground/[0.04] outline -outline-offset-1 outline-foreground/10 not-last:mb-2", missing && "hidden")}>
        <img
          src={src}
          alt=""
          draggable={false}
          width={size?.width}
          height={size?.height}
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => measured({ width: naturalWidth || 300, height: naturalHeight || 150 })}
          onError={() => measured(null)}
          // Until its size is known, the place of an ordinary one.
          className={cn("mx-auto block h-auto max-w-full", !size && "aspect-video w-full object-cover")}
        />
      </div>
    ),
  };
}
