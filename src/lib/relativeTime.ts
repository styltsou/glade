import { useSyncExternalStore } from "react";

const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const relative = (value: number, unit: Intl.RelativeTimeFormatUnit) => {
  const text = formatter.format(value, unit);
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
};

/** "Just now", "12 minutes ago", "Yesterday", then a date. */
export function whenUpdated(updated: number, now = Date.now()): string {
  const minutes = Math.round((now - updated) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return relative(-minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours < 24) return relative(-hours, "hour");
  const days = Math.round(hours / 24);
  if (days < 7) return relative(-days, "day");
  return new Date(updated).toLocaleDateString(undefined, { month: "short", day: "numeric", year: days > 300 ? "numeric" : undefined });
}

/** The full date and time, for a tooltip. */
export function exactTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// One shared minute timer, running only while something shows a relative time.
let minute = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!timer) {
    minute = Date.now();
    timer = setInterval(() => { minute = Date.now(); listeners.forEach((l) => l()); }, 60_000);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && timer) { clearInterval(timer); timer = null; }
  };
}

/** The current time, refreshed every minute, so "5 minutes ago" keeps counting. Every caller shares one timer. */
export function useMinuteClock(): number {
  return useSyncExternalStore(subscribe, () => minute);
}
