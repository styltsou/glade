import { useStore } from "@/store";

/** What Settings → Notes and the icon style set for the whole app. */
const SHARED = ["noteLabel", "iconStyle", "showPdfs", "weekStart"] as const;

/**
 * Take over what another window sets. Each window saves all its settings at once, so one that
 * didn't would also put the old ones back. Returns how to stop.
 */
export function followSharedSettings(): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== useStore.persist.getOptions().name || !event.newValue) return;
    let saved: Record<string, unknown>;
    try {
      saved = JSON.parse(event.newValue).state ?? {};
    } catch {
      return;
    }
    const now = useStore.getState();
    // Only what differs: setting anything saves, which the other window hears in turn.
    const changed = SHARED.filter((key) => saved[key] !== undefined && saved[key] !== now[key]);
    if (changed.length) useStore.setState(Object.fromEntries(changed.map((key) => [key, saved[key]])));
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
