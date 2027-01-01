import { afterEach, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import { followSharedSettings } from "./sharedSettings";

const initial = useStore.getState();
let stop = () => {};
afterEach(() => {
  stop();
  useStore.setState(initial, true);
});

const other = (state: unknown, key = "glade-store") =>
  window.dispatchEvent(new StorageEvent("storage", { key, newValue: typeof state === "string" ? state : JSON.stringify({ state, version: 0 }) }));

it("takes over the settings of another window, and nothing else of it", () => {
  stop = followSharedSettings();
  useStore.setState({ weekStart: null, sidebarWidth: 250 });
  other({ weekStart: "sunday", noteLabel: "filename", sidebarWidth: 400 });
  expect([useStore.getState().weekStart, useStore.getState().noteLabel, useStore.getState().sidebarWidth]).toEqual(["sunday", "filename", 250]);
});

it("doesn't answer when nothing differs, and ignores what it can't read", () => {
  stop = followSharedSettings();
  useStore.setState({ weekStart: "monday" });
  const changes = vi.fn();
  const unsubscribe = useStore.subscribe(changes);
  other({ weekStart: "monday" });
  other("not json");
  other({ weekStart: "sunday" }, "something else");
  window.dispatchEvent(new StorageEvent("storage", { key: "glade-store", newValue: null }));
  unsubscribe();
  expect(changes).not.toHaveBeenCalled();
});
