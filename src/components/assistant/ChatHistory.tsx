import { useEffect, useMemo, useRef, useState } from "react";
import { MessagesSquare, Search, Trash2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Tip } from "@/components/ui/tooltip";
import { useAssistant, type ChatSummary } from "@/store/assistant";
import { whenUpdated } from "@/lib/relativeTime";

/** Opens the chats drawer. */
export function ChatsButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <Tip label="Chats">
      <button type="button" className="assistant-icon" aria-label="Chats" aria-expanded={open} data-active={open || undefined} onClick={onToggle}>
        <MessagesSquare className="size-4" />
      </button>
    </Tip>
  );
}

const DAY = 86_400_000;

/** Today, Yesterday, Previous 7 days, Earlier: the groups chat apps use. */
export function groupChats(chats: ChatSummary[], now = Date.now()): { label: string; chats: ChatSummary[] }[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const start = today.getTime();
  const groups = [
    { label: "Today", from: start },
    { label: "Yesterday", from: start - DAY },
    { label: "Previous 7 days", from: start - 7 * DAY },
    { label: "Earlier", from: -Infinity },
  ].map((group) => ({ ...group, chats: [] as ChatSummary[] }));
  for (const chat of chats) groups.find((group) => chat.updated >= group.from)!.chats.push(chat);
  return groups.filter((group) => group.chats.length).map(({ label, chats: items }) => ({ label, chats: items }));
}

/** The folder's chats, in place of the chat: search, open, delete (twice, since it is permanent). The chats button toggles it. */
export function ChatsDrawer({ scope, open, onClose }: { scope: string; open: boolean; onClose: () => void }) {
  const history = useAssistant((s) => s.history[scope]);
  const current = useAssistant((s) => s.chats[scope]?.id);
  const [query, setQuery] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState("");
  const reduceMotion = useReducedMotion();
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setConfirming(null);
    setError("");
    void useAssistant.getState().loadScope(scope);
    const id = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open, scope]);

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matching = (history ?? []).filter((chat) => !needle || chat.title.toLowerCase().includes(needle));
    return groupChats(matching);
  }, [history, query]);

  const choose = async (id: string) => {
    setError("");
    try { await useAssistant.getState().openChat(scope, id); onClose(); }
    catch (cause) { setError(String(cause)); }
  };
  const remove = async (id: string) => {
    setError("");
    setConfirming(null);
    try { await useAssistant.getState().deleteChat(scope, id); }
    catch (cause) { setError(String(cause)); }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="chats"
          className="assistant-drawer"
          role="dialog"
          aria-label="Chats"
          // The panel switches views, so a quick fade, not a slide.
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.12, ease: "easeOut" }}
          onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}
        >
          <label className="assistant-drawer-search">
            <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search chats" aria-label="Search chats" />
          </label>
          <div className="assistant-drawer-list">
            {groups.map((group) => (
              <section key={group.label} aria-label={group.label}>
                <h4 className="assistant-drawer-group">{group.label}</h4>
                <ul>
                  {group.chats.map((chat) => (
                    <li key={chat.id} className="assistant-history-row" data-current={chat.id === current || undefined} onMouseLeave={() => setConfirming((c) => (c === chat.id ? null : c))}>
                      <button type="button" className="assistant-history-open" onClick={() => void choose(chat.id)}>
                        <span className="assistant-history-title">{chat.title || "New chat"}</span>
                        <span className="assistant-history-time">{whenUpdated(chat.updated)}</span>
                      </button>
                      {confirming === chat.id ? (
                        <button type="button" className="assistant-history-confirm" onClick={() => void remove(chat.id)}>Delete</button>
                      ) : (
                        <button type="button" className="assistant-icon assistant-history-delete size-7" aria-label={`Delete “${chat.title}”`} onClick={() => setConfirming(chat.id)}><Trash2 className="size-3.5" /></button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {!groups.length && (
              <p className="assistant-drawer-empty">{query.trim() ? "No chats match." : "No saved chats yet. A chat is kept once it has a message."}</p>
            )}
          </div>
          {error && <p role="alert" className="px-4 pb-3 text-[12px] text-destructive">{error}</p>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
