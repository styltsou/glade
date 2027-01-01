import { useEffect, useRef, useState } from "react";
import { storyNameFromExport, toId } from "storybook/internal/csf";
import * as stories from "./SyncScreens.stories";
import "./sync.css";

type Globals = { mode?: string; theme?: string };
const PARTS = [
  {
    name: "1. Sync the folder you have open",
    say: "Starts at the top left, in the order you would meet them. The open folder is called Notes.",
    screens: ["NothingConnected", "Off", "TurnedOn", "SameName", "Merge", "Syncing", "Synced", "Renamed", "Failed"],
  },
  {
    name: "2. Get another folder from the cloud",
    say: "Shows when the open folder already syncs, or when no folder is open.",
    screens: ["Others", "NoFolderOpen", "Download", "IntoEmpty", "IntoFull", "Refused"],
  },
] satisfies { name: string; say: string; screens: Exclude<keyof typeof stories, "default">[] }[];

/** Every screen at once. Each is its story in a frame, as the app has one state for all it shows. */
export function SyncOverview({ mode, theme }: Globals) {
  return (
    <main className="sync-overview">
      {PARTS.map((part) => (
        <section key={part.name}>
          <h2>{part.name}</h2>
          <p>{part.say}</p>
          <div className="grid">
            {part.screens.map((key) => {
              const story = stories[key];
              return (
                <figure key={key}>
                  <figcaption><h3>{story.name}</h3><p>{story.parameters?.say}</p></figcaption>
                  <Frame id={toId(stories.default.title, storyNameFromExport(key))} title={story.name!} mode={mode} theme={theme} />
                </figure>
              );
            })}
          </div>
        </section>
      ))}
    </main>
  );
}

function Frame({ id, title, mode, theme }: Globals & { id: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [src] = useState(() => `iframe.html?id=${id}&viewMode=story&globals=${encodeURIComponent([mode && `mode:${mode}`, theme && `theme:${theme}`].filter(Boolean).join(";"))}`);
  // Told and not loaded again, so that a screen stays where it was clicked to.
  const tell = () => (frame.current?.contentWindow as any)?.__STORYBOOK_ADDONS_CHANNEL__?.emit("updateGlobals", { globals: { mode, theme } });
  useEffect(tell, [mode, theme]);
  // As tall as what it shows.
  useEffect(() => {
    const timer = setInterval(() => {
      const page = frame.current?.contentDocument;
      const box = page?.querySelector("[data-sync-box]");
      if (!box) return;
      // A question lies over the screen, and needs room.
      const height = `${Math.max(Math.ceil(box.getBoundingClientRect().height), page!.querySelector("[role=alertdialog]") ? 260 : 0) + 2}px`;
      if (frame.current!.style.height !== height) frame.current!.style.height = height;
    }, 50);
    return () => clearInterval(timer);
  }, []);
  return <iframe ref={frame} title={title} src={src} />;
}
