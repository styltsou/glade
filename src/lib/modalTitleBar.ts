import { useLayoutEffect } from "react";

/**
 * Modals leave the title bar uncovered: it still drags the window and its window controls still
 * work, while its other controls don't respond (see `.app-titlebar` in globals.css). These
 * helpers tell the title bar that a modal is open, and keep a press on it from closing the modal.
 */

let openModals = 0;

/** For a modal's overlay, which is mounted only while the modal shows. */
export function useMarkModalOpen(): void {
  useLayoutEffect(() => {
    openModals += 1;
    document.documentElement.dataset.modalOpen = "";
    return () => {
      openModals -= 1;
      if (openModals === 0) delete document.documentElement.dataset.modalOpen;
    };
  }, []);
}

/** For a modal's `onPointerDownOutside`: moving, resizing or minimizing the window keeps it open. */
export function keepOpenOnWindowFrame(event: Event): void {
  const target = event.target;
  if (target instanceof Element && target.closest(".app-titlebar, [data-window-resize-handles]")) event.preventDefault();
}
