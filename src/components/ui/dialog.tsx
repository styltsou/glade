import * as React from "react"
import { XIcon } from "lucide-react"
import { Dialog as DialogPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { holdEnter } from "@/lib/holdEnter"
import { keepOpenOnWindowFrame, useMarkModalOpen } from "@/lib/modalTitleBar"
import { Button } from "@/components/ui/button"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

// Forwards its ref: the portal finds each of its children by ref to wait for its
// exit animation. A plain function component (React 18) dropped it, so the
// overlay was removed at once while the box faded out.
// Starts below the title bar, which no modal covers.
const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentProps<typeof DialogPrimitive.Overlay> & { dim?: boolean }
>(function DialogOverlay({ className, dim = false, ...props }, ref) {
  useMarkModalOpen()
  // Held like the content, and still given to the portal.
  const holdAndForward = React.useCallback(
    (node: React.ElementRef<typeof DialogPrimitive.Overlay> | null) => {
      holdEnter(node)
      if (typeof ref === "function") ref(node)
      else if (ref) ref.current = node
    },
    [ref]
  )
  return (
    <DialogPrimitive.Overlay
      ref={holdAndForward}
      data-slot="dialog-overlay"
      data-dim={dim ? "" : undefined}
      className={cn(
        "fixed inset-x-0 top-(--titlebar-height) bottom-0 z-50",
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 duration-150 ease-out",
        dim ? "bg-black/10 dark:bg-black/25" : "bg-black/40 backdrop-blur-sm",
        className
      )}
      {...props}
    />
  )
})

function DialogContent({
  className,
  children,
  showCloseButton = true,
  overlay = "scrim",
  placement = "top",
  onPointerDownOutside,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  /**
   * `scrim` dims and blurs the app. `dim` darkens it a little and leaves it sharp.
   */
  overlay?: "scrim" | "dim"
  /**
   * `top` sits where the command palette does, for a prompt that is answered and gone. `center` is
   * for a panel you stay in and read.
   */
  placement?: "top" | "center"
}) {
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay dim={overlay === "dim"} />
      <DialogPrimitive.Content
        ref={holdEnter}
        data-slot="dialog-content"
        onPointerDownOutside={(event) => {
          onPointerDownOutside?.(event)
          keepOpenOnWindowFrame(event)
        }}
        className={cn(
          "fixed left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] gap-4 rounded-lg border border-border/60 bg-background p-5 outline-none max-w-sm",
          // `center` is the middle of the area below the title bar.
          placement === "top" ? "top-[13vh]" : "top-[calc(50%+var(--titlebar-height)/2)] translate-y-[-50%]",
          "duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 data-[state=open]:zoom-in-95 data-[state=closed]:zoom-out-95",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          // The same ghost icon button as the note toolbar's.
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Close"
              className="absolute top-3 right-3 text-muted-foreground hover:text-foreground"
            >
              <XIcon />
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-base leading-tight font-semibold", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
