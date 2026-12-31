import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useStore } from "@/store";
import { useAssistant } from "@/store/assistant";
import { applyToDOM } from "@/store/slices/themeSlice";
import { ThemeProvider } from "./ThemeProvider";
import { openAISettings, openSettings, SettingsDialog } from "./SettingsDialog";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), Channel: class {}, isTauri: () => false }));
vi.mock("@/components/assistant/AssistantSettings", () => ({ AssistantSettings: () => <p>Agents here</p> }));

let host: HTMLDivElement;
let root: Root;
const section = () => document.querySelector('[role="tab"][data-state="active"]')?.textContent;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView ??= () => {};
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><SettingsDialog /></TooltipProvider>));
});
afterEach(async () => {
  await act(async () => useStore.getState().setSettingsOpen(false));
  act(() => root.unmount());
  host.remove();
});

it("opens on Appearance, and on AI when asked for the agents", async () => {
  await act(async () => openSettings());
  expect(section()).toBe("Appearance");
  expect(document.activeElement?.textContent).toBe("Appearance");
  await act(async () => openAISettings());
  expect(section()).toBe("AI");
  expect(document.body.textContent).toContain("Agents here");
});

// Set any later, the dialog opens on another section first and leaves the focus there.
it("sets the section at once, also outside of a click", async () => {
  await act(async () => openSettings());
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    openAISettings();
    expect(document.querySelector('[role="tab"][data-state="active"]')?.textContent).toBe("AI");
  } finally {
    env.IS_REACT_ACT_ENVIRONMENT = true;
  }
});

it("draws its sections' icons in the chosen style", async () => {
  await act(async () => useStore.setState({ iconStyle: "rich" }));
  await act(async () => openSettings());
  const drawn = () => [...document.querySelectorAll('[role="tab"] svg')].map((icon) => icon.classList.contains("kind-icon"));
  expect(new Set(drawn())).toEqual(new Set([true]));
  await act(async () => useStore.setState({ iconStyle: "minimal" }));
  expect(new Set(drawn())).toEqual(new Set([false]));
  await act(async () => useStore.setState({ iconStyle: "rich" }));
});

it("hides PDFs from the Notes section, and remembers it", async () => {
  await act(async () => openSettings());
  const notes = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) => tab.textContent === "Notes")!;
  await act(async () => notes.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
  const toggle = document.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Show PDFs"]')!;
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  await act(async () => toggle.click());
  expect(useStore.getState().showPdfs).toBe(false);
  expect(JSON.parse(localStorage.getItem("glade-store")!).state.showPdfs).toBe(false);
  await act(async () => toggle.click());
  expect(useStore.getState().showPdfs).toBe(true);
});

it("moves the sidebar, and the chat to the other side", async () => {
  useAssistant.getState().setLayout("chat-right");
  await act(async () => openSettings());
  const appearance = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) => tab.textContent === "Appearance")!;
  await act(async () => appearance.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
  const side = (id: string) => document.querySelector<HTMLElement>(`[aria-label="Sidebar position"] [data-option="${id}"]`)!;
  expect(side("chat-right").textContent).toContain("Left");
  await act(async () => side("chat-left").click());
  expect(useAssistant.getState().layout).toBe("chat-left");
  await act(async () => side("chat-right").click());
  expect(useAssistant.getState().layout).toBe("chat-right");
});

it("switches the whole app between the rich and the minimal look", async () => {
  window.matchMedia ??= vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  await act(async () => root.render(<TooltipProvider><ThemeProvider><SettingsDialog /></ThemeProvider></TooltipProvider>));
  const look = () => document.documentElement.dataset.look;
  await act(async () => openSettings());
  const appearance = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) => tab.textContent === "Appearance")!;
  await act(async () => appearance.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
  const option = (id: string) => document.querySelector<HTMLElement>(`[aria-label="Style"] [data-option="${id}"]`)!;
  expect(useStore.getState().iconStyle).toBe("rich");
  expect(look()).toBe("rich");
  await act(async () => option("minimal").click());
  expect(useStore.getState().iconStyle).toBe("minimal");
  expect(look()).toBe("minimal");
  await act(async () => option("rich").click());
  expect(useStore.getState().iconStyle).toBe("rich");
});

describe("the theme list", () => {
  const shown = () => document.documentElement.dataset.theme;
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>("[cmdk-item]")].find((el) => el.textContent === name)!;
  const search = () => document.querySelector<HTMLInputElement>("[cmdk-input]")!;
  const hover = (name: string) => act(async () => row(name).dispatchEvent(new MouseEvent("pointermove", { bubbles: true })));
  const press = (key: string) => act(async () => search().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search(), text);
    search().dispatchEvent(new Event("input", { bubbles: true }));
  });

  beforeEach(async () => {
    await act(async () => { useStore.getState().setTheme("glade"); applyToDOM("glade", "dark"); openSettings(); });
    const appearance = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) => tab.textContent === "Appearance")!;
    await act(async () => appearance.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label^="Theme:"]')!.click());
  });

  it("previews the highlighted theme and puts the saved one back on Escape", async () => {
    await hover("Nord");
    expect(shown()).toBe("nord");
    expect(useStore.getState().theme).toBe("glade");
    await press("Escape");
    expect(shown()).toBe("glade");
    expect(useStore.getState().settingsOpen).toBe(true);
  });

  it("keeps the theme that is picked", async () => {
    await hover("Nord");
    await act(async () => row("Nord").click());
    expect(useStore.getState().theme).toBe("nord");
    expect(shown()).toBe("nord");
  });

  it("searches without accents, previewing the first match", async () => {
    await type("rose");
    expect(shown()).toBe("rose-pine");
    await type("");
    expect(shown()).toBe("glade");
    await type("zzz");
    expect(document.body.textContent).toContain("No themes found.");
    expect(shown()).toBe("glade");
  });

  it("puts the saved theme back when Settings closes under it", async () => {
    await hover("Nord");
    await act(async () => useStore.getState().setSettingsOpen(false));
    expect(shown()).toBe("glade");
  });
});
