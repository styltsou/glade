import { useEffect, useState } from "react";
import { dayOf, sameDay, systemWeekStart, type Day, type WeekStart } from "@/lib/calendarDates";
import { useStore } from "@/store";

/** Timers stand still while the computer sleeps, and waking up doesn't always give the window focus. */
const CHECK_MS = 60_000;

/** Today, which moves on at midnight, or within a minute of waking up after it. */
export function useToday(): Day {
  const [today, setToday] = useState(() => dayOf(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const now = new Date();
      setToday((was) => (sameDay(was, dayOf(now)) ? was : dayOf(now)));
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
      timer = setTimeout(check, Math.min(midnight - now.getTime() + 50, CHECK_MS));
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return today;
}

const system = systemWeekStart();

/** As picked in Settings, or else as the system's language has it. */
export const useWeekStart = (): WeekStart => useStore((s) => s.weekStart) ?? system;
