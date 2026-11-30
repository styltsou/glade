/** Set expectations before a turn in a window without a folder checkpoint. */
export function SingleFileNotice({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return <p className="px-4 pb-1 text-xs leading-relaxed text-muted-foreground">
    The agent may access other files according to its permissions. Turn-wide Undo is unavailable for a single file; open a folder to use it.
  </p>;
}
