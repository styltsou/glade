import { useEffect, useState } from "react";
import { dayOf, sameDay, systemWeekStart, type Day, type WeekStart } from "@/lib/calendarDates";
import { useStore } from "@/store";

/** Today, which moves on at midnight, also when the computer slept through it. */
export function useToday(): Day {
  const [today, setToday] = useState(() => dayOf(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const now = new Date();
      setToday((was) => (sameDay(was, dayOf(now)) ? was : dayOf(now)));
      timer = setTimeout(check, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 50);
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
