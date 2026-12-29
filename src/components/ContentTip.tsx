import { useEffect, useState } from "react";
import { HoverTip } from "@/components/ui/tooltip";

/** As long as the app's other tooltips wait. */
const DELAY = 450;

/**
 * Takes a `title` off an element, so that the browser has no tooltip to show, and
 * keeps it as `data-title` for ours. A screen reader still gets it.
 */
function takeTitle(element: Element) {
  const title = element.getAttribute("title")!;
  element.removeAttribute("title");
  if (!title.trim()) return element.removeAttribute("data-title");
  element.setAttribute("data-title", title);
  const named = element.getAttribute("aria-label") || element.getAttribute("alt") || element.textContent?.trim();
  if (named !== title) element.setAttribute(named ? "aria-description" : "aria-label", title);
}

/**
 * Tooltips for what the app doesn't lay out itself: titles written in a note, as in
 * `![](map.png "The old town")`, and those a library sets, such as on a PDF's links.
 * A note's links have theirs beside their card (`LinkPopover`, `NoteLinkPreview`).
 */
export function ContentTip() {
  const [tip, setTip] = useState<{ label: string; at: DOMRect; offset?: number } | null>(null);

  useEffect(() => {
    let over: Element | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let x = 0;
    let y = 0;
    const close = () => {
      clearTimeout(timer);
      over = null;
      setTip(null);
    };
    const move = (event: PointerEvent) => { x = event.clientX; y = event.clientY; };
    const enter = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!target.closest || target.closest("[data-radix-popper-content-wrapper]")) return;
      move(event);
      // The editors redraw what is changed under them, so theirs never have a `title` to begin with.
      const titled = target.closest("[title]");
      if (titled && !titled.closest(".tiptap, .cm-editor")) takeTitle(titled);
      const next = target.closest("[data-title]");
      if (next === over) return;
      close();
      if (!next || event.buttons || event.pointerType === "touch" || next.closest(".tiptap a[href]")) return;
      over = next;
      timer = setTimeout(() => {
        const label = next.getAttribute("data-title");
        if (!label || !next.isConnected) return;
        // A picture can be larger than the window, so by the pointer; a link can wrap, so by the line pointed at.
        if (next instanceof HTMLImageElement) return setTip({ label, at: new DOMRect(x, y), offset: 18 });
        const lines = [...next.getClientRects()];
        setTip({ label, at: lines.find((line) => y >= line.top && y <= line.bottom) ?? next.getBoundingClientRect() });
      }, DELAY);
    };
    const options = { capture: true, passive: true };
    const closing = ["pointerdown", "keydown", "scroll", "blur"] as const;
    window.addEventListener("pointerover", enter, options);
    window.addEventListener("pointermove", move, options);
    document.documentElement.addEventListener("pointerleave", close);
    closing.forEach((name) => window.addEventListener(name, close, options));
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerover", enter, options);
      window.removeEventListener("pointermove", move, options);
      document.documentElement.removeEventListener("pointerleave", close);
      closing.forEach((name) => window.removeEventListener(name, close, options));
    };
  }, []);

  return tip && <HoverTip label={tip.label} at={tip.at} sideOffset={tip.offset} />;
}
