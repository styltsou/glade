import { useLayoutEffect, useRef } from "react";
import { useWindowWidth } from "@/hooks/useWindowWidth";
import { AI_ENABLED } from "@/lib/features";
import { FRAME_GAP } from "@/lib/surfaces";
import { useStore } from "@/store";
import { fitAssistantWidth, useAssistant } from "@/store/assistant";

/** What the pages need beside the open sidebar: one alone, or two sharing it. */
const ONE_PAGE = 560;
const TWO_PAGES = 720;

/**
 * Closes the sidebar when the pages run out of room (a tiled window, the chat opening, a
 * split) and opens it again when they have it back. Room is always counted as if the
 * sidebar were open, so closing it never makes the room that would reopen it.
 */
export function useSidebarRoom() {
  const windowWidth = useWindowWidth();
  const shown = useStore((s) => s.target?.kind === "folder" && !s.homeOpen);
  // Its tabs are still loading, so whether it is split isn't known yet.
  const restoring = useStore((s) => s.target?.kind === "folder" && s.uiLoadedFor !== s.target.path);
  const split = useStore((s) => s.tabsState.groups.length > 1);
  const sidebarWidth = useStore((s) => s.sidebarWidth);
  const chatOpen = useAssistant((s) => AI_ENABLED && s.open);
  const chatWidth = useAssistant((s) => s.width);
  const setCramped = useStore((s) => s.setSidebarCramped);

  const beside = chatOpen ? fitAssistantWidth(chatWidth, windowWidth, sidebarWidth) : FRAME_GAP;
  const cramped = windowWidth - sidebarWidth - beside < (split ? TWO_PAGES : ONE_PAGE);

  const widths = useRef({ sidebarWidth, chatWidth });
  useLayoutEffect(() => {
    // Dragging either panel wider is asking for it, so the sidebar doesn't close under that.
    const dragged = widths.current.sidebarWidth !== sidebarWidth || widths.current.chatWidth !== chatWidth;
    widths.current = { sidebarWidth, chatWidth };
    if (!shown || (restoring && !cramped)) return;
    setCramped(cramped, dragged);
  }, [shown, restoring, cramped, sidebarWidth, chatWidth, setCramped]);
}
