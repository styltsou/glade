import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BoardView } from "@/components/board/BoardView";
import { DROP_IMAGES } from "@/components/board/CardInput";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Lightbox } from "@/components/Lightbox";
import { ThemeProvider } from "@/components/ThemeProvider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { applyBoardAction, parseBoard } from "@/lib/board";
import { useStore } from "@/store";
import { setThere } from "./pictures";

const COLUMNS = ["To do", "Doing", "Done"];
const EMPTY = COLUMNS.map((name) => `## ${name}\n`).join("\n");
/** A board with these cards, by column. */
function boardOf(cards: string[][]): string {
  let body = EMPTY;
  cards.forEach((column, i) => column.forEach((text) => {
    const result = applyBoardAction(body, { type: "addCard", column: i, text });
    if (!result.ok) throw new Error(result.reason);
    body = result.body;
  }));
  return body;
}
const cardsIn = (body: string) => { const parsed = parseBoard(body); return parsed.ok ? parsed.board.columns.flatMap((column) => column.cards.map((card) => card.text)) : []; };

// ---- What the buttons beside a case do, on the real thing.
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const CARD = '[data-drag-id]:not([data-drag-id^="c:"])';
interface Case { card: HTMLElement; view: HTMLElement }
const inView = <T extends HTMLElement = HTMLElement>({ view }: Case, selector: string) => view.querySelector<T>(`[role=dialog] ${selector}`);
const byEnter = (element: HTMLElement | null) => { element?.focus({ preventScroll: true }); element?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); };
const drop = (...names: string[]) => ({ card }: Case) => void card.querySelector(CARD)?.dispatchEvent(new CustomEvent(DROP_IMAGES, { detail: names.map((name) => `/home/me/Notes/files/${name}`), bubbles: true }));
const tools = (at = 0) => (it: Case) => void it.view.querySelectorAll('[role=dialog] [data-card-input] img')[at]?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
const pressTool = (at: number, label: string) => async (it: Case) => { tools(at)(it); await wait(60); inView(it, `[aria-label="${label}"]`)?.click(); };
const title = (it: Case) => byEnter(inView(it, '[aria-label="Edit title"]'));
const describe = (it: Case) => byEnter(inView(it, "[data-card-input][role=group]"));
const addItem = (it: Case) => [...it.view.querySelectorAll<HTMLElement>("[role=dialog] button")].find((b) => /^(Add an item|Add checklist)$/.test(b.textContent!.trim()))?.click();
const tick = (it: Case) => it.view.querySelectorAll<HTMLElement>("[role=dialog] [aria-label=Checklist] button[role=checkbox]:not([disabled])")[1]?.click();
const select = ({ card }: Case) => card.querySelectorAll<HTMLElement>(CARD)[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true, metaKey: /Mac/.test(navigator.platform) }));
const menu = async ({ card }: Case) => { const at = card.querySelector<HTMLElement>(CARD)!; const box = at.getBoundingClientRect(); await wait(30); at.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: box.left + 60, clientY: box.top + 30 })); };
const newCard = ({ card }: Case) => [...card.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent!.trim() === "Add card")?.click();

const file = (name: string, there: boolean) => () => { setThere(name, there); useStore.getState().assetsChanged(); };

interface Screen { name: string; say: string; text: string; height: number; file?: boolean; hover?: number; away?: string; act?: [string, (it: Case) => unknown][] }
const GROUPS: { id: string; name: string; say: string; screens: Screen[] }[] = [
  { id: "covers", name: "Which picture is the cover", say: "The first picture is the cover unless you say otherwise. Hover a picture in the window for its two buttons. What you choose is written in the file, shown under each card.", screens: [
    { name: "One picture", say: "It becomes the cover by itself.", text: "Plan the autumn walk\n\n![](autumn.webp)", height: 530, file: true, hover: 0, act: [["Remove the cover", pressTool(0, "Remove cover")], ["Remove the picture", pressTool(0, "Remove image")]] },
    { name: "Several pictures", say: "The first is the cover. Choose another and the card follows.", text: "Pick a header picture\n\n![](pond.png) ![](garden.png) ![](tower.png)", height: 530, file: true, hover: 1, act: [["Use the second", pressTool(1, "Use as cover")], ["Use the third", pressTool(2, "Use as cover")]] },
    { name: "Another one chosen", say: "Marked with “cover” in the file, so Obsidian keeps it too.", text: 'Pick a header picture\n\n![](dunes.png) ![](garden.png "cover")', height: 530, file: true, hover: 1 },
    { name: "No cover, on purpose", say: "The pictures stay in the card. The board shows only its text.", text: 'Compare the two drafts\n\nThe second one is calmer.\n\n![](dunes.png "no-cover") ![](garden.png)', height: 560, file: true, hover: 0, act: [["Use the first", pressTool(0, "Use as cover")]] },
    { name: "Written the Obsidian way", say: "An embed works the same, and keeps its mark before its size.", text: "Autumn header\n\n![[dunes.png]] ![[autumn.webp|cover|200]]", height: 530, file: true, hover: 1 },
    { name: "Only a picture, no title", say: "The card is just the picture. The window offers a title.", text: "![](dunes.png)", height: 530, file: true, act: [["Write a title", title]] },
    { name: "Only a picture, cover removed", say: "The card needs something to go by, so it shows the file's name.", text: '![](dunes.png "no-cover")', height: 530, file: true, hover: 0 },
  ] },
  { id: "shapes", name: "Shapes and sizes", say: "A cover is as wide as the card, and at most 256 pixels tall.", screens: [
    { name: "Tall", say: "The card shows its top. The window shows all of it.", text: "Photo from the tower\n\n![](tower.png)", height: 530 },
    { name: "Very wide", say: "A thin strip, not cropped.", text: "Panorama for the site\n\n![](panorama.png)", height: 360 },
    { name: "Tiny", say: "Stays at its own size, in the middle. In the window its buttons stand beside it.", text: "New app icon\n\n![](icon.png)", height: 350, hover: 0 },
    { name: "See-through", say: "The card's tint shows behind it. Check it in dark too.", text: "Logo ideas\n\n![](logo.png)", height: 530 },
    { name: "White screenshot", say: "In light it is the color of the card, so a thin edge shows where it ends.", text: "Settings page looks empty\n\n![](screenshot.png)", height: 530 },
    { name: "Many pictures with text", say: "The card shows only the cover. The window scrolls.", text: "Trip report\n\nDay one was mostly rain.\n\n![](lake.png) ![](dunes.png) ![](autumn.webp) ![](panorama.png)\n\nDay two was better.\n\n![](tower.png)\n\n- [x] Sort the photos\n- [ ] Send them round", height: 560 },
  ] },
  { id: "missing", name: "When a picture can't be shown", say: "The file was moved, renamed or hasn't arrived yet.", screens: [
    { name: "Missing, with a title", say: "The card just has no cover. The window shows the picture's description, or else its file's name.", text: "Dunes at sunset\n\n![Dunes](moved.png)", height: 360, file: true, act: [["Put the file back", file("moved.png", true)], ["Take it away", file("moved.png", false)]], away: "moved.png" },
    { name: "Missing, and nothing else on the card", say: "Both show the missing file's name.", text: "![](renamed.png)", height: 360, file: true, act: [["Put the file back", file("renamed.png", true)], ["Take it away", file("renamed.png", false)]], away: "renamed.png" },
    { name: "The cover is missing, another picture isn't", say: "It doesn't swap in the other one: the chosen cover is only waiting for its file.", text: 'Dunes at sunset\n\n![](on-its-way.png "cover") ![](pond.png)', height: 530, file: true, act: [["Put the file back", file("on-its-way.png", true)], ["Take it away", file("on-its-way.png", false)]], away: "on-its-way.png" },
  ] },
  { id: "text", name: "Cards with text", say: "What the small signs on a card mean, and what the window shows for each.", screens: [
    { name: "Just a title", say: "The window offers a description and a checklist.", text: "Call the printer", height: 330, act: [["Write a description", describe], ["Add a checklist", addItem]] },
    { name: "With a description", say: "The lines on the card say there is more to read.", text: "Call the printer\n\nAsk about the **matte** paper, and whether `PDF/X-4` is fine.\n\n- Opens at nine\n- Ask for [the price list](https://example.com)", height: 430 },
    { name: "With a checklist", say: "The count follows as you tick.", text: "Pack for the weekend\n\n- [x] Tent\n- [ ] Stove\n- [ ] Rain jacket", height: 430, act: [["Tick one", tick], ["Add an item", addItem]] },
    { name: "Everything at once", say: "Cover, title, description and checklist.", text: "Plan the autumn walk\n\nMeet at the station at ten.\n\n![](autumn.webp)\n\n- [x] Choose the path\n- [x] Check the trains\n- [ ] Tell everyone", height: 600, hover: 0 },
    { name: "A long title", say: "It wraps, and a long word breaks.", text: "Decide whether the export should keep the original file names or use the titles, as in Antidisestablishmentarianism_final_version_2.pdf, before the next release", height: 420 },
  ] },
  { id: "doing", name: "While you work on it", say: "Press a button to get there, or do it yourself.", screens: [
    { name: "Writing the title or description", say: "Nothing should shift when the text turns into a field. Escape or a click elsewhere ends it.", text: "Plan the autumn walk\n\nMeet at the station at ten.\n\n![](autumn.webp)", height: 560, act: [["Title", title], ["Description", describe]] },
    { name: "Adding pictures", say: "As if dropped from the file manager onto the card at the left.", text: "Pick a header picture", height: 540, file: true, act: [["Drop one", drop("lake.png")], ["Drop three", drop("dunes.png", "tower.png", "autumn.webp")]] },
    { name: "On the board", say: "Ctrl+click selects, a right-click opens the menu, and a drag lifts the card.", text: "Plan the autumn walk\n\n![](autumn.webp)", height: 520, act: [["Select", select], ["Open the menu", menu], ["Write a new card", newCard]] },
  ] },
];

const WHOLE = boardOf([
  ["Plan the autumn walk\n\nMeet at ten.\n\n![](autumn.webp)\n\n- [x] Choose the path\n- [ ] Tell everyone", "Call the printer", "New app icon\n\n![](icon.png)"],
  ["Photo from the tower\n\n![](tower.png)", 'Compare the two drafts\n\nThe second one is calmer.\n\n![](lake.png "no-cover")'],
  ["Panorama for the site\n\n![](panorama.png)", "Pack for the weekend\n\n- [x] Tent\n- [x] Stove"],
]);

function Pair({ screen, at }: { screen: Screen; at: number }) {
  const [start] = useState(() => boardOf([[screen.text]]));
  const [{ body, run }, setState] = useState({ body: start, run: 0 });
  const [active, setActive] = useState<"card" | "view" | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const reopen = useRef(true);
  const openView = () => view.current?.querySelector<HTMLElement>(CARD)?.click();
  const isOpen = () => !!view.current?.querySelector("[data-card-scrim]");
  const path = `/home/me/Notes/${at}-${screen.name}.md`;
  // The window is there from the start, and again after a change made on the card beside it.
  useLayoutEffect(() => {
    if (!reopen.current) return;
    reopen.current = false;
    const timer = setTimeout(() => { if (!isOpen()) openView(); }, 40);
    return () => clearTimeout(timer);
  }, [body, run]);
  useEffect(() => {
    if (screen.hover === undefined) return;
    const timer = setTimeout(() => tools(screen.hover)({ card: card.current!, view: view.current! }), 1400);
    return () => clearTimeout(timer);
  }, [run]);
  const fromCard = useCallback((next: string) => { reopen.current = isOpen(); setState((s) => ({ ...s, body: next })); }, []);
  const fromView = useCallback((next: string) => setState((s) => ({ ...s, body: next })), []);
  const text = cardsIn(body).join("\n\n");
  return (
    <article className="case" onPointerDown={(event) => setActive(view.current!.contains(event.target as Node) ? "view" : card.current!.contains(event.target as Node) ? "card" : null)}>
      <div className="head">
        <div><h3>{screen.name}</h3><p>{screen.say}</p></div>
        <div className="acts">
          {screen.act?.map(([name, run]) => (
            <button key={name} onMouseDown={(event) => event.preventDefault()} onClick={async () => {
              if (!isOpen() && view.current!.querySelector(CARD)) { openView(); await wait(250); }
              await run({ card: card.current!, view: view.current! });
            }}>{name}</button>
          ))}
          <button className="reset" onClick={() => { if (screen.away) file(screen.away, false)(); reopen.current = true; setState((s) => ({ body: start, run: s.run + 1 })); }}>Start over</button>
        </div>
      </div>
      <div className="pair">
        <div className="left">
          <div ref={card} className="card-side" key={`c${run}`} onClickCapture={(event) => {
            if (event.ctrlKey || event.metaKey || !(event.target as Element).closest(CARD)) return;
            event.stopPropagation();
            if (!isOpen()) openView();
          }}>
            <BoardView body={body} notePath={path} onChange={fromCard} focused={active === "card"} />
          </div>
          {screen.file && <div className="file"><span>In the file</span><pre>{text || "(no card)"}</pre></div>}
        </div>
        <div ref={view} key={`v${run}`} data-pane-index={at} className="view-side" style={{ height: screen.height }} onKeyDownCapture={(event) => {
          // The library sends Escape only to the window opened last, and here there are many.
          if (event.key !== "Escape" || (event.target as Element).closest("textarea, [contenteditable=true], [role=menu]")) return;
          event.stopPropagation();
          view.current!.querySelector<HTMLElement>('[role=dialog] [aria-label="Close"]')?.click();
        }}>
          <BoardView body={body} notePath={path} onChange={fromView} focused={active === "view"} />
        </div>
      </div>
    </article>
  );
}

function Whole() {
  const [{ body, run }, setState] = useState({ body: WHOLE, run: 0 });
  const change = useCallback((next: string) => setState((s) => ({ ...s, body: next })), []);
  return (
    <article className="case">
      <div className="head"><div><h3>All of them on one board</h3><p>Drag cards and columns, select several with Ctrl+click, rename columns, open any card.</p></div><div className="acts"><button className="reset" onClick={() => setState((s) => ({ body: WHOLE, run: s.run + 1 }))}>Start over</button></div></div>
      <div key={run} data-pane-index="whole" className="view-side whole" style={{ height: 660 }}><BoardView body={body} notePath="/home/me/Notes/Whole.md" onChange={change} focused={false} /></div>
    </article>
  );
}

export function CardsPage() {
  const mode = useStore((s: any) => s.mode);
  let at = 0;
  return (
    <ThemeProvider><TooltipProvider>
    <main>
      <header>
        <div><h1>Board cards and their window</h1><p>Glade's real cards with sample notes and pictures. At the left the card on its board, at the right the window it opens. Both share one card, so a change in one shows in the other.</p></div>
        <nav>{GROUPS.map((group) => <a key={group.id} href={`#${group.id}`}>{group.name}</a>)}<a href="#whole">A whole board</a></nav>
        <button onClick={() => useStore.setState({ mode: mode === "dark" ? "light" : "dark" } as never)}>{mode === "dark" ? "Light" : "Dark"}</button>
      </header>
      {GROUPS.map((group) => (
        <section key={group.id} id={group.id}>
          <h2>{group.name}</h2><p>{group.say}</p>
          {group.screens.map((screen) => <Pair key={screen.name} screen={screen} at={at++} />)}
        </section>
      ))}
      <section id="whole"><h2>A whole board</h2><Whole /></section>
    </main>
    <Toaster /><ConfirmDialog /><Lightbox />
    </TooltipProvider></ThemeProvider>
  );
}
