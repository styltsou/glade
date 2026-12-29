import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { applyBoardAction, type BoardAction } from "@/lib/board";

/**
 * Changes to a board's text, with undo. `revision` goes up when the text is
 * changed by anything else (another program, a reload), which ends whatever was
 * under way: its places in the board no longer mean the same.
 */
export function useBoardEdits(body: string, onChange: (body: string) => void) {
  const latest = useRef(body);
  const past = useRef<string[]>([]);
  const future = useRef<string[]>([]);
  const [revision, setRevision] = useState(0);

  useLayoutEffect(() => {
    if (body === latest.current) return;
    latest.current = body;
    past.current = [];
    future.current = [];
    setRevision((n) => n + 1);
  }, [body]);

  const write = useCallback((next: string) => {
    if (next === latest.current) return;
    latest.current = next;
    onChange(next);
  }, [onChange]);

  /** Remember `before` as something to go back to. */
  const remember = useCallback((before: string) => {
    past.current.push(before);
    future.current = [];
  }, []);

  /** Several actions are one change: all of them are made, or none. */
  const act = useCallback((actions: BoardAction | BoardAction[]) => {
    const before = latest.current;
    let body = before;
    for (const action of [actions].flat()) {
      const result = applyBoardAction(body, action);
      if (!result.ok) {
        toast.error("Couldn't change the board", { description: result.reason });
        return false;
      }
      body = result.body;
    }
    if (body !== before) {
      remember(before);
      write(body);
    }
    return true;
  }, [remember, write]);

  const undo = useCallback(() => {
    const before = past.current.pop();
    if (before === undefined) return;
    future.current.push(latest.current);
    write(before);
  }, [write]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (next === undefined) return;
    past.current.push(latest.current);
    write(next);
  }, [write]);

  /** Forget the last thing remembered, when it turned out nothing changed. */
  const forget = useCallback(() => void past.current.pop(), []);

  return { latest, revision, act, write, remember, forget, undo, redo };
}
