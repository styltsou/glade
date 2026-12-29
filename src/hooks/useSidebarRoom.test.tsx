import { afterEach, beforeEach, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { useAssistant } from "@/store/assistant";
import { useSidebarRoom } from "./useSidebarRoom";

const initial = useStore.getState();
const chat = useAssistant.getState();
const innerWidth = window.innerWidth;
let root: Root;

function Probe() { useSidebarRoom(); return null; }
const resize = (width: number) => act(() => {
  window.innerWidth = width;
  window.dispatchEvent(new Event("resize"));
});
const set = (state: object) => act(() => useStore.setState(state as never));
const open = () => !useStore.getState().sidebarCollapsed;
const toggle = () => act(() => useStore.getState().toggleSidebarCollapsed());
const saved = () => JSON.parse(localStorage.getItem("glade-store")!).state.sidebarCollapsed;
const groups = (count: number) => ({ tabsState: { ...initial.tabsState, groups: Array.from({ length: count }, () => initial.tabsState.groups[0]) } });
const mount = () => act(() => root.render(<Probe />));

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  window.innerWidth = 1536;
  useStore.setState({ target: { kind: "folder", path: "/v" }, uiLoadedFor: "/v", homeOpen: false, sidebarCollapsed: false, sidebarCollapsedBefore: null, sidebarWidth: 260, ...groups(1) } as never);
  useAssistant.setState({ open: false, width: 400 });
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  window.innerWidth = innerWidth;
  useStore.setState(initial, true);
  useAssistant.setState(chat, true);
});

it("closes in half a 13-inch screen and comes back, without changing what is saved", () => {
  mount();
  expect(open()).toBe(true);
  resize(768);
  expect(open()).toBe(false);
  expect(saved()).toBe(false);
  resize(1536);
  expect(open()).toBe(true);
});

it("starts closed in a window that is already narrow", () => {
  window.innerWidth = 768;
  mount();
  expect(open()).toBe(false);
});

it("stays open once opened in a narrow window, through more squeezing, and closes again after a wide one", () => {
  mount();
  resize(768);
  toggle();
  expect(open()).toBe(true);
  resize(600);
  set(groups(2));
  expect(open()).toBe(true);
  resize(1536);
  expect(open()).toBe(true);
  resize(768);
  expect(open()).toBe(false);
});

it("comes back after being opened and closed while narrow", () => {
  mount();
  resize(768);
  toggle();
  toggle();
  expect(open()).toBe(false);
  resize(1536);
  expect(open()).toBe(true);
});

it("leaves a sidebar the user closed alone, but keeps one they opened while narrow", () => {
  useStore.setState({ sidebarCollapsed: true });
  mount();
  resize(768);
  resize(1536);
  expect(open()).toBe(false);
  expect(saved()).toBe(true);
  resize(768);
  toggle();
  resize(1536);
  expect(open()).toBe(true);
  expect(saved()).toBe(false);
});

it("gives way to a split and to the chat, and returns when they go", () => {
  mount();
  resize(960);
  expect(open()).toBe(true);
  set(groups(2));
  expect(open()).toBe(false);
  set(groups(1));
  expect(open()).toBe(true);
  act(() => useAssistant.setState({ open: true }));
  expect(open()).toBe(false);
  expect(useAssistant.getState().open).toBe(true);
  act(() => useAssistant.setState({ open: false }));
  expect(open()).toBe(true);
});

it("does not close under a panel being dragged wider", () => {
  mount();
  resize(900);
  act(() => useStore.getState().setSidebarWidth(400));
  expect(open()).toBe(true);
  resize(880);
  expect(open()).toBe(true);
});

it("waits for a folder's tabs before reopening, and ignores Home and single files", () => {
  mount();
  resize(960);
  set(groups(2));
  expect(open()).toBe(false);
  set({ target: { kind: "folder", path: "/w" }, ...groups(1) });
  expect(open()).toBe(false);
  set({ uiLoadedFor: "/w" });
  expect(open()).toBe(true);
  set({ homeOpen: true });
  resize(600);
  expect(open()).toBe(true);
  set({ homeOpen: false, target: { kind: "file", path: "/a.md" } });
  expect(open()).toBe(true);
});
