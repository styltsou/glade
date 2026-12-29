import * as React from "react"
import { createPortal } from "react-dom"
import { Tooltip as TooltipPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

/**
 * The first tooltip waits a moment so passing the pointer over a toolbar does
 * not set them off. Once one is open, moving to a neighbour opens it at once
 * and without animation (Radix marks it `instant-open`), for a short while
 * after the last one closes.
 */
function TooltipProvider({
  delayDuration = 450,
  skipDelayDuration = 400,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      skipDelayDuration={skipDelayDuration}
      {...props}
    />
  )
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

const TooltipTrigger = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Trigger>,
  React.ComponentProps<typeof TooltipPrimitive.Trigger>
>(function TooltipTrigger(props, ref) {
  return <TooltipPrimitive.Trigger ref={ref} data-slot="tooltip-trigger" {...props} />
})
TooltipTrigger.displayName = "TooltipTrigger"

/** No arrow. Motion is tuned in globals.css: a short ease-out fade and
 * near-1 scale from the trigger, a quicker exit, none when `instant-open`. */
function TooltipContent({
  className,
  side = "right",
  sideOffset = 6,
  collisionPadding = 8,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        side={side}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          "z-50 w-fit origin-(--radix-tooltip-content-transform-origin) animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 max-w-80 rounded-md bg-foreground px-2 py-1 text-xs text-balance break-words text-background shadow-md select-none",
          className
        )}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

/**
 * The app's replacement for the native `title` attribute: wraps one element
 * (which must accept a ref and props, like a button or span) in a tooltip.
 * With no `label` it renders the child untouched.
 */
function Tip({
  label,
  side = "bottom",
  align,
  className,
  children,
}: {
  label: React.ReactNode
  side?: React.ComponentProps<typeof TooltipPrimitive.Content>["side"]
  align?: React.ComponentProps<typeof TooltipPrimitive.Content>["align"]
  className?: string
  children: React.ReactElement
}) {
  if (label == null || label === "") return children
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} align={align} className={className}>{label}</TooltipContent>
    </Tooltip>
  )
}

/** A tooltip already open at a place on screen, for what React doesn't render, such as a note's text. */
function HoverTip({ label, at, side = "bottom", sideOffset, className }: {
  label: React.ReactNode
  at: DOMRect
  side?: React.ComponentProps<typeof TooltipPrimitive.Content>["side"]
  sideOffset?: number
  className?: string
}) {
  return createPortal(
    <Tooltip open>
      <TooltipTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed" style={{ left: at.left, top: at.top, width: at.width, height: at.height }} />
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={sideOffset} className={className}>{label}</TooltipContent>
    </Tooltip>,
    document.body,
  )
}

/** Whether a text is cut off, on its line or after its last one. `data-truncate` marks the text inside a larger trigger. */
function isCutOff(element: HTMLElement): boolean {
  const text = element.querySelector<HTMLElement>("[data-truncate]") ?? element
  // A hidden line is taller than the few pixels letters may reach past a tight line height.
  return text.scrollWidth > text.clientWidth + 1 || text.scrollHeight > text.clientHeight + 8
}

/**
 * A tooltip with the full text, for text that is cut off. Where all of it shows,
 * there is nothing more to say, so none opens (`always`: the text is not shown at all).
 * Measured as the pointer or focus arrives, before the tooltip may open.
 */
function TruncatedTip({
  label,
  always,
  delay,
  side = "bottom",
  align,
  className,
  children,
}: Omit<React.ComponentProps<typeof Tip>, "children"> & {
  always?: boolean
  /** Milliseconds before it opens, when not the usual wait. */
  delay?: number
  children: React.ReactElement
}) {
  const worth = React.useRef(!!always)
  const measure = (e: React.SyntheticEvent<HTMLElement>) => {
    worth.current = !!always || isCutOff(e.currentTarget)
  }
  // Radix leaves a prevented event alone. Refusing only as it opens would be too late: it would
  // count as a tooltip shown, and the next one anywhere would skip its wait.
  const unlessWorth = (e: React.SyntheticEvent<HTMLElement>) => {
    if (!worth.current) e.preventDefault()
  }
  const { onPointerMove } = children.props as { onPointerMove?: React.PointerEventHandler<HTMLElement> }
  return (
    <Tooltip delayDuration={delay}>
      <TooltipTrigger asChild>
        {React.cloneElement(children, {
          onPointerEnter: measure,
          onPointerMove: (e: React.PointerEvent<HTMLElement>) => { onPointerMove?.(e); unlessWorth(e) },
          onFocus: (e: React.FocusEvent<HTMLElement>) => { measure(e); unlessWorth(e) },
        })}
      </TooltipTrigger>
      <TooltipContent side={side} align={align} className={className}>{label}</TooltipContent>
    </Tooltip>
  )
}

/** A card is a large target the pointer often just rests on, so its tooltip waits longer than a button's. */
const CARD_DELAY = 700

/**
 * The full name of a card whose name (its first `data-truncate` text) is cut off,
 * from anywhere on the card. A cut-off text in it with a tooltip of its own, such as
 * a tag, shows that one instead.
 */
function CardTip({ name, children }: { name: string; children: React.ReactElement }) {
  const yieldToInner = (e: React.PointerEvent<HTMLElement>) => {
    const target = e.target as HTMLElement
    const inner = target.closest<HTMLElement>('[data-slot="tooltip-trigger"], [data-slot="popover-trigger"]')
    const own = inner && inner !== e.currentTarget && (inner.dataset.slot === "popover-trigger" || isCutOff(inner))
    // Radix leaves a prevented move alone. A popover opened from the card reports its moves here too.
    if (own || !e.currentTarget.contains(target)) e.preventDefault()
  }
  return (
    <TruncatedTip label={name} align="start" delay={CARD_DELAY}>
      {React.cloneElement(children, { onPointerMove: yieldToInner })}
    </TruncatedTip>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider, Tip, HoverTip, TruncatedTip, CardTip }
