import * as React from "react"
import { Separator as SeparatorPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

function Separator({
  className,
  orientation = "horizontal",
  decorative = true,
  ...props
}: React.ComponentProps<typeof SeparatorPrimitive.Root>) {
  return (
    <SeparatorPrimitive.Root
      data-slot="separator"
      decorative={decorative}
      orientation={orientation}
      className={cn(
        "bg-border shrink-0 data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-px",
        className
      )}
      {...props}
    />
  )
}

/** A thin line between two facts in one line of text, for the eye only: they stay apart as words. */
function InlineSeparator() {
  return <>{" "}<span aria-hidden data-slot="inline-separator" className="mx-1 inline-block h-3 w-px shrink-0 bg-foreground/20 align-[-0.125em]" />{" "}</>
}

export { InlineSeparator, Separator }
