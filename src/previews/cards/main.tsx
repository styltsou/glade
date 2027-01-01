/**
 * Glade's board cards in all their states, for looking at while they are worked on. Uses the
 * app's own components, so it changes as they do. Open /previews/cards.html on the dev server
 * (`bun run tauri dev` or `bun run dev`). Not part of the app that is built.
 */
import ReactDOM from "react-dom/client";
import "@/index.css";
import "./cards.css";
import { addPicture, addressOf, servePictures } from "./pictures";

// What the desktop side answers. Not with Tauri's own mocks: a library the app doesn't
// use would have the dev server reload the app when this page is first opened.
const answer = async (command: string, args: any) => {
  if (command === "plugin:event|listen") return 0;
  if (command === "plugin:clipboard-manager|write_text") return void (await navigator.clipboard?.writeText(args?.text ?? "").catch(() => {}));
  if (command === "save_pasted_image") return addPicture(args);
  if (command === "plugin:dialog|open") return ["/home/me/Notes/files/dunes.png"];
  return /search|list|recent|notes/.test(command) ? [] : null;
};
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: answer,
    convertFileSrc: addressOf,
    transformCallback: () => 0,
    unregisterCallback: () => {},
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
});
servePictures();

// Only now: the app talks to the desktop side as it loads.
const { useStore } = await import("@/store");
const { CardsPage } = await import("./CardsPage");
const MODE = "cards-preview-mode";
useStore.setState({ target: { kind: "folder", path: "/home/me/Notes" }, homeDir: "/home/me", mode: sessionStorage.getItem(MODE) ?? "light" } as never);
useStore.subscribe(({ mode }) => sessionStorage.setItem(MODE, mode));
ReactDOM.createRoot(document.getElementById("root")!).render(<CardsPage />);
