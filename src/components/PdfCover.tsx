import { useEffect, useRef, useState } from "react";
import { KindIcon } from "@/components/KindIcon";
import { knownCover, requestCover } from "@/lib/pdfCover";
import { useStore } from "@/store";
import { cn } from "@/lib/utils";

/** The top of a PDF's first page, drawn once it is near the screen. An icon stands in until then, or when there is no picture. */
export function PdfCover({ path, modified, variant = "card" }: { path: string; modified: string | null; variant?: "card" | "preview" }) {
  const root = useStore((s) => s.target?.path ?? "");
  const key = `${root}/${path}`;
  const stamp = modified ?? "";
  const box = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<{ key: string; stamp: string; url: string | null } | null>(null);
  const known = knownCover(key, stamp);
  const mine = drawn?.key === key ? drawn : null;
  // A changed file keeps its old picture until the new one is drawn.
  const url = known !== undefined ? known : mine?.url ?? null;

  useEffect(() => {
    if (!box.current || knownCover(key, stamp) !== undefined) return;
    let cancel: (() => void) | null = null;
    const observer = new IntersectionObserver(([entry]) => {
      cancel?.();
      cancel = entry.isIntersecting ? requestCover(path, key, stamp, (next) => {
        observer.disconnect();
        setDrawn({ key, stamp, url: next });
      }) : null;
    }, { rootMargin: "200px" });
    observer.observe(box.current);
    return () => {
      observer.disconnect();
      cancel?.();
    };
  }, [path, key, stamp]);

  return (
    // Its corners follow the card's: the card's radius less the 4px gutter between them.
    <div ref={box} aria-hidden className={cn("relative shrink-0 overflow-hidden border border-border/70 bg-background", variant === "preview" ? "h-28 w-full rounded-lg" : "mx-1 mt-1 h-48 rounded-[calc(var(--radius)-4px)]")}>
      <KindIcon kind="pdf" large className="absolute inset-0 m-auto size-7 text-muted-foreground/40" richClassName="size-14" />
      {url && (
        <img
          src={url}
          alt=""
          draggable={false}
          // Paper stays white in dark themes, a little dimmed. One that was already drawn doesn't fade in again.
          className={cn("absolute inset-0 size-full bg-white object-cover object-top dark:brightness-[0.85]", mine && "animate-in fade-in duration-200 motion-reduce:animate-none")}
        />
      )}
    </div>
  );
}
