/**
 * Every screen of Settings → Sync, for looking at while it is worked on. Uses the app's own
 * components, so it changes as they do. Open /previews/sync.html on the dev server
 * (`bun run tauri dev` or `bun run dev`). Not part of the app that is built.
 *
 * Each screen is a frame, as the app has one state for all it shows. What a frame starts with,
 * and what is pressed in it to get to its screen, is in its address: see screen.tsx.
 */
import "./sync.css";

type Screen = [name: string, say: string, start: string];
const PARTS: [name: string, say: string, screens: Screen[]][] = [
  ["1. Sync the folder you have open", "Starts at the top left, in the order you would meet them. The open folder is called Notes.", [
    ["Nothing connected yet", "There is no switch to turn on. The keys are remembered, so it only takes Connect.", "all&none"],
    ["Connected, sync off", "Just the switch. Nothing else shows.", "all&list"],
    ["You turn it on", "Now the setup opens. Nothing syncs until you pick a folder. Cancel turns the switch off again.", "list&do=Sync this folder"],
    ["Dropbox has one with the same name", "That one comes first. It is still you who picks.", "same&list&do=Sync this folder"],
    ["Both folders have different files", "Asked after you pick, before anything happens.", "list&mix&do=Sync this folder|Recipes"],
    ["The first sync", "", "s=syncing"],
    ["Up to date, same name", "", "s=synced"],
    ["Up to date, different name", "Notes here, Recipes in Dropbox. Only then it says which folder it is.", "s=renamed"],
    ["Something went wrong", "Try again is an icon with a tooltip. Hover it.", "s=error"],
  ]],
  ["2. Get another folder from the cloud", "Shows when the open folder already syncs, or when no folder is open.", [
    ["The open folder syncs", "The rest of what is in Dropbox is listed below it.", "list&s=synced"],
    ["No folder is open", "", "home&list"],
    ["You press Download on Recipes", "The same list, with Recipes opened up to ask where it goes.", "home&list&do=Download Recipes"],
    ["The folder you picked is empty", "No more questions.", "home&list&do=Download Recipes|A folder you already have"],
    ["The folder you picked has files", "", "home&list&mix&do=Download Recipes|A folder you already have"],
    ["The folder you picked can't be used", "", "home&list&refuse&do=Download Recipes|A folder you already have"],
  ]],
];

const MODE = "sync-preview-mode";
let mode = sessionStorage.getItem(MODE) ?? "light";
const button = document.querySelector<HTMLButtonElement>("#mode")!;

const add = <K extends keyof HTMLElementTagNameMap>(to: Element, tag: K, text = "") => {
  const element = to.appendChild(document.createElement(tag));
  element.textContent = text;
  return element;
};
const frames: HTMLIFrameElement[] = [];
for (const [name, say, screens] of PARTS) {
  const part = add(document.querySelector("#screens")!, "section");
  add(part, "h2", name);
  add(part, "p", say);
  const grid = add(part, "div");
  grid.className = "grid";
  for (const [title, text, start] of screens) {
    const figure = add(grid, "figure");
    const caption = add(figure, "figcaption");
    add(caption, "h3", title);
    add(caption, "p", text);
    const frame = document.createElement("iframe");
    frame.title = title;
    frame.src = `/previews/sync-screen.html?mode=${mode}&${start}`;
    frames.push(figure.appendChild(frame));
  }
}

function show() {
  document.documentElement.classList.toggle("dark", mode === "dark");
  button.textContent = mode === "dark" ? "Light" : "Dark";
  // Told and not loaded again, so that a screen stays where it was clicked to.
  frames.forEach((frame) => frame.contentWindow?.postMessage({ mode }, location.origin));
}
button.onclick = () => {
  mode = mode === "dark" ? "light" : "dark";
  sessionStorage.setItem(MODE, mode);
  show();
};
show();

window.addEventListener("message", ({ origin, source, data }) => {
  const frame = origin === location.origin && frames.find(({ contentWindow }) => contentWindow === source);
  if (!frame) return;
  if (typeof data.height === "number") frame.style.height = `${data.height + 2}px`;
  // It may have been pressed while the frame was loading.
  if (data.ready) show();
});
