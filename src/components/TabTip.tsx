import * as React from "react";
import { Slot } from "radix-ui";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * A tab's tooltip. On the smallest tabs the close button takes the icon's place under
 * the pointer (styles/tabs.css). It counts as the tab then: the tooltip stays, and the
 * button's action slides in before the name. On wider tabs the button is on its own.
 */
export function TabTip({ label, action, close, children }: {
  /** The tooltip, given what to put before the name. Null for none. */
  label: ((action: React.ReactNode) => React.ReactNode) | null;
  action: string;
  /** The close button, rendered after the tab. */
  close: React.ReactElement;
  children: React.ReactElement;
}) {
  const [onClose, setOnClose] = React.useState(false);
  if (!label) return <>{children}{close}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <TabAndClose close={close} onCloseChange={setOnClose}>{children}</TabAndClose>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="start">
        {label(<span className="tab-tip-action" data-shown={onClose ? "" : undefined} aria-hidden={!onClose}><span>{action}&nbsp;</span></span>)}
      </TooltipContent>
    </Tooltip>
  );
}

type TriggerProps = Omit<React.ComponentProps<"button">, "ref">;

/** Gets the trigger's handlers: the tab takes them all, the close button passes on what it stands in for. */
const TabAndClose = React.forwardRef<HTMLButtonElement, TriggerProps & {
  close: React.ReactElement;
  onCloseChange: (over: boolean) => void;
}>(function TabAndClose({ close, onCloseChange, children, ...trigger }, ref) {
  const leave = (e: React.PointerEvent<HTMLButtonElement>) => trigger.onPointerLeave?.(e);
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const pointer = React.useRef({ x: 0, y: 0 });
  // The button shows under a pointer that rests, which the webview reports some 100ms
  // later. Going by its fade instead, the word moves together with it.
  React.useEffect(() => {
    const button = closeRef.current;
    if (!button) return;
    const shows = (e: TransitionEvent) => {
      const tab = button.previousElementSibling;
      if (e.target !== button || e.propertyName !== "opacity" || !tab?.matches(":hover") || !isIconOnly(tab)) return;
      const box = button.getBoundingClientRect();
      const { x, y } = pointer.current;
      if (x >= box.left && x < box.right && y >= box.top && y < box.bottom) onCloseChange(true);
    };
    button.addEventListener("transitionstart", shows);
    return () => button.removeEventListener("transitionstart", shows);
  }, [onCloseChange]);
  return (
    <>
      <Slot.Root
        {...trigger}
        ref={ref}
        onPointerMove={(e: React.PointerEvent<HTMLButtonElement>) => {
          pointer.current = { x: e.clientX, y: e.clientY };
          onCloseChange(false);
          trigger.onPointerMove?.(e);
        }}
        onPointerLeave={(e: React.PointerEvent<HTMLButtonElement>) => {
          const to = e.relatedTarget;
          if (to instanceof Element && to.closest("[data-tab-close]") === e.currentTarget.nextElementSibling && isIconOnly(e.currentTarget)) onCloseChange(true);
          else leave(e);
        }}
      >
        {children}
      </Slot.Root>
      <Slot.Root
        ref={closeRef as React.Ref<HTMLElement>}
        onPointerLeave={(e: React.PointerEvent<HTMLButtonElement>) => {
          const tab = e.currentTarget.previousElementSibling;
          onCloseChange(false);
          if (!(e.relatedTarget instanceof Node && tab?.contains(e.relatedTarget))) leave(e);
        }}
        // Pressing it puts the tooltip away, as pressing the tab does.
        onPointerDown={(e: React.PointerEvent<HTMLButtonElement>) => trigger.onPointerDown?.(e)}
      >
        {close}
      </Slot.Root>
    </>
  );
});

/** Asks the styles, so the width it happens at is in one place. */
function isIconOnly(tab: Element) {
  const name = tab.querySelector(".tab-name");
  return !!name && getComputedStyle(name).display === "none";
}
