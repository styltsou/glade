import { useEffect, useRef, useState } from "react";
import type { StoryContext } from "@storybook/react-vite";
import { storyNameFromExport, toId } from "storybook/internal/csf";
import "./screens.css";

interface Part {
  name: string;
  say?: string;
  /** The stories, by what they are exported as. */
  screens: Record<string, { name?: string; parameters?: { say?: string } }>;
}
interface Look { mode?: string; theme?: string }

/** Many stories of one title at once. Each is in a frame, as the app has one state for all it shows. */
export function Overview({ of, parts, width = "wide", globals }: { of: string; parts: Part[]; width?: "wide" | "sidebar"; globals: StoryContext["globals"] }) {
  return (
    <main className="story-overview" data-width={width}>
      {parts.map((part) => (
        <section key={part.name}>
          <h2>{part.name}</h2>
          {part.say && <p>{part.say}</p>}
          <div className="grid">
            {Object.entries(part.screens).map(([key, { name = key, parameters }]) => (
              <figure key={key}>
                <figcaption><h3>{name}</h3><p>{parameters?.say}</p></figcaption>
                <Frame id={toId(of, storyNameFromExport(key))} title={name} mode={globals.mode} theme={globals.theme} />
              </figure>
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}

function Frame({ id, title, mode, theme }: Look & { id: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [src] = useState(() => `iframe.html?id=${id}&viewMode=story&globals=${encodeURIComponent([mode && `mode:${mode}`, theme && `theme:${theme}`].filter(Boolean).join(";"))}`);
  // Told and not loaded again, so that a screen stays where it was clicked to.
  const tell = () => (frame.current?.contentWindow as any)?.__STORYBOOK_ADDONS_CHANNEL__?.emit("updateGlobals", { globals: { mode, theme } });
  useEffect(tell, [mode, theme]);
  // As tall as what it shows.
  useEffect(() => {
    const timer = setInterval(() => {
      const page = frame.current?.contentDocument;
      const box = page?.querySelector("[data-story-box]");
      if (!box) return;
      // A question lies over the screen, and needs room.
      const height = `${Math.max(Math.ceil(box.getBoundingClientRect().height), page!.querySelector("[role=alertdialog]") ? 260 : 0) + 2}px`;
      if (frame.current!.style.height !== height) frame.current!.style.height = height;
    }, 50);
    return () => clearInterval(timer);
  }, []);
  return <iframe ref={frame} title={title} src={src} />;
}
