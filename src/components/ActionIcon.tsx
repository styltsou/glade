import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { CLOUD, CLOUD_IN_CORNER, paint, SMALL, type Paint } from "@/components/KindIcon";
import { useStore } from "@/store";
import type { IconStyle } from "@/store/slices/settingsSlice";
import { cn } from "@/lib/utils";

/** A sign as an object of its own, thick and in the theme's accent, for what has no object to draw. */
const solid = (sign: string, { width = 4.4, color = "front", side = "back", fill = false }: { width?: number; color?: Paint; side?: Paint; fill?: boolean } = {}) => (
  <g fill="none" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
    <path stroke={paint(side)} fill={fill ? paint(side) : undefined} transform="translate(0 1.3)" d={sign} />
    <path stroke={paint(color)} fill={fill ? paint(color) : undefined} d={sign} />
    <path stroke="#fff" opacity="0.5" strokeWidth={width / 4.5} transform={`translate(${-width / 6} ${-width / 5})`} d={sign} />
  </g>
);

const PLUS = "M18.2 14v8.4M14 18.2h8.4";

/** What a new thing is, with a plus set into its corner. */
const added = (thing: ReactNode) => <>
  <g mask="url(#kind-corner)">{thing}</g>
  {solid(PLUS, { width: 3 })}
</>;

const PIN = (
  <g transform="rotate(38 12 12)">
    <path fill={paint("steel")} d="M10.8 14h2.4l-.7 9.4a.5.5 0 0 1-1 0Z" />
    <path fill={paint("rosso")} d="M8.7 4h6.6l.8 6.4c1.9.7 3 2 3.2 3.7.1.8-.4 1.4-1.2 1.4H5.9c-.8 0-1.3-.6-1.2-1.4.2-1.7 1.3-3 3.2-3.7Z" />
    <rect fill={paint("rossoShade")} x="7.2" y="1" width="9.6" height="3.8" rx="1.9" />
    <path stroke="#fff" opacity="0.5" strokeWidth="1.2" strokeLinecap="round" d="m10.3 6.4-.5 4.2" />
  </g>
);

const WINDOW = <rect className="page" fill={paint("paper")} x="1.5" y="3" width="21" height="18" rx="3.5" />;

const PENCIL = (
  <g transform="rotate(45 12 12)">
    <rect fill="#ec8f94" x="8.8" y="-0.5" width="6.4" height="5" rx="1.8" />
    <rect fill={paint("steel")} x="8.8" y="3" width="6.4" height="2.6" />
    <rect fill="#f6c244" x="8.8" y="5.6" width="6.4" height="11.4" />
    <rect fill="#ffe29a" x="8.8" y="5.6" width="2" height="11.4" />
    <rect fill="#d3942a" x="13.2" y="5.6" width="2" height="11.4" />
    <path fill="#f0cfa2" d="M8.8 17h6.4L12 24Z" />
    <path fill="#3a3632" d="M10.9 21.6h2.2L12 24Z" />
  </g>
);

const CLOCK = <>
  <circle fill={paint("steel")} cx="12" cy="12" r="10.8" />
  <circle fill={paint("paper")} cx="12" cy="12" r="8.4" />
  <path fill="none" stroke="#3a3f47" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M12 6.8V12l3.6 2.2" />
  <circle fill="#d9483a" cx="12" cy="12" r="1.3" />
</>;

const CLOUD_ART = <>
  <path fill={paint("blue")} d={CLOUD} />
  <path fill={paint("light")} d={CLOUD} />
</>;

const star = (color: "gold" | "front") => <>
  <path fill={paint(color)} d="M9.5 2.5c1.1 5.7 2.9 7.5 8.6 8.6-5.7 1.1-7.5 2.9-8.6 8.6-1.1-5.7-2.9-7.5-8.6-8.6C6.6 10 8.4 8.2 9.5 2.5Z" />
  <path fill={paint(color)} d="M18.8 13.2c.6 3.1 1.5 4 4.6 4.6-3.1.6-4 1.5-4.6 4.6-.6-3.1-1.5-4-4.6-4.6 3.1-.6 4-1.5 4.6-4.6Z" />
  <path fill={paint(color)} d="M18.6 1.2c.4 2.2 1.1 2.9 3.3 3.3-2.2.4-2.9 1.1-3.3 3.3-.4-2.2-1.1-2.9-3.3-3.3 2.2-.4 2.9-1.1 3.3-3.3Z" />
  <path fill="#fff" opacity="0.55" d="M9.5 5.6c-.7 2.9-1.9 4.3-4.6 5.1 2.9-.3 4.5-1.4 4.6-5.1Z" />
</>;

const turned = (count: number, draw: (key: number, transform: string) => ReactNode) =>
  Array.from({ length: count }, (_, i) => draw(i, `rotate(${(360 / count) * i} 12 12)`));

/** Drawn on 24 units, like the small file icons. */
const ART = {
  "new-note": added(SMALL.note),
  "new-board": added(SMALL.board),
  "new-folder": added(SMALL.folder),
  "open-file": SMALL.note,
  "open-folder": SMALL.folder,
  "switch-folder": <>
    {SMALL.folder}
    {/* White with an edge in the folder's shade, which a pale accent needs. */}
    {([["back", 3.9], [null, 1.9]] as const).map(([edge, width]) => (
      <path key={width} fill="none" stroke={edge ? paint(edge) : "#fff"} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" d="M6.4 15.3h11.2M9 12.7l-2.6 2.6L9 17.9M15 12.7l2.6 2.6-2.6 2.6" />
    ))}
  </>,
  "open-graph": SMALL.graph,
  "open-calendar": SMALL.calendar,
  // One leaf of a tear-off calendar: a single day, where the calendar has them all.
  "daily-note": <>
    <rect className="page" fill={paint("paper")} x="2.5" y="2" width="19" height="20.5" rx="3.5" />
    <path fill={paint("red")} d="M6 2h12a3.5 3.5 0 0 1 3.5 3.5V8h-19V5.5A3.5 3.5 0 0 1 6 2Z" />
    <rect fill="#fff" opacity="0.5" x="5.5" y="2.6" width="13" height="1" rx="0.5" />
    <path className="ink-line" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" d="m9.8 13 2.7-1.7v8" />
  </>,
  "pdf-to-note": <>
    <rect fill={paint("pdf")} x="1.5" y="1" width="13" height="17" rx="2.5" />
    <rect fill="#fff" opacity="0.7" x="4" y="3.2" width="6" height="1.8" rx="0.9" />
    <rect className="page" fill={paint("paper")} x="7" y="6" width="15.5" height="17" rx="2.5" />
    <rect className="tint" x="10" y="9.5" width="6" height="2" rx="1" />
    <rect className="ink" x="10" y="14" width="9.5" height="1.8" rx="0.9" />
    <rect className="ink" x="10" y="18" width="7" height="1.8" rx="0.9" />
  </>,
  "save-web-page": <>
    <circle fill={paint("blue")} cx="12" cy="12" r="10.8" />
    <path fill={paint("green")} d="M3.2 7.5C5 4 8 2 11.5 1.3c1.8.8 1.4 2.5 0 3.3-1.2.7-.4 2.2-2 2.9-1.5.7-.6 2.4-2.3 3.1-1.6.6-3.4-.9-4-3.1Z" />
    <path fill={paint("green")} d="M13.5 9.6c2-1.3 5.3-1.2 7 .1 1 .8 2 1 2.2 2.3-.1 4-2.3 7.3-5.4 9.2-1.7-.3-1.3-2.6-1.9-4-.6-1.3-2.5-1.3-3.1-3-.5-1.7-.2-3.7 1.2-4.6Z" />
    <path fill={paint("green")} d="M4.8 14.3c1.9-.4 4 .9 4.3 2.9.2 1.7-.9 2.9-1.3 4.6-2.3-1.1-4.2-3-5.3-5.4.5-1.1 1.2-1.9 2.3-2.1Z" />
    <circle fill={paint("light")} cx="12" cy="12" r="10.8" />
  </>,
  "rename-file": <>
    <rect fill={paint("steel")} x="12" y="20.4" width="11" height="2.4" rx="1.2" />
    {PENCIL}
  </>,
  edit: PENCIL,
  read: <>
    <path className="page" fill={paint("paper")} d="M.8 12S4.8 4.2 12 4.2 23.2 12 23.2 12 19.2 19.8 12 19.8.8 12 .8 12Z" />
    <circle fill={paint("blue")} cx="12" cy="12" r="5.8" />
    <circle fill="#22262c" cx="12" cy="12" r="2.7" />
    <circle fill="#fff" opacity="0.9" cx="10" cy="9.7" r="1.5" />
  </>,
  "duplicate-note": <>
    <rect className="page" fill={paint("steel")} x="8.5" y="1" width="14" height="17" rx="2.5" />
    <rect className="page" fill={paint("paper")} x="1.5" y="6" width="15" height="17" rx="2.5" />
    <rect className="tint" x="4.5" y="9.5" width="6" height="2" rx="1" />
    <rect className="ink" x="4.5" y="14" width="9" height="1.8" rx="0.9" />
    <rect className="ink" x="4.5" y="18" width="6.5" height="1.8" rx="0.9" />
  </>,
  "add-property": added(<>
    <rect className="page" fill={paint("paper")} x="1.5" y="2.5" width="19" height="18" rx="3" />
    {[5.6, 10.6, 15.6].map((y) => <g key={y}>
      <circle className="tint" cx="5.6" cy={y + 0.9} r="1.5" />
      <rect className="ink" x="8.8" y={y} width="8.5" height="1.8" rx="0.9" />
    </g>)}
  </>),
  "toggle-toc": <>
    <path fill={paint("back")} d="M.8 7a2 2 0 0 1 2-2h18.4a2 2 0 0 1 2 2v12.2a2 2 0 0 1-2 2H2.8a2 2 0 0 1-2-2Z" />
    <path className="page" fill={paint("paper")} d="M12 5.8C9.8 3.6 6.2 2.9 2.8 3.5v14.8c3.4-.6 7 .1 9.2 1.9Z" />
    <path className="page" fill={paint("paper")} d="M12 5.8c2.2-2.2 5.8-2.9 9.2-2.3v14.8c-3.4-.6-7 .1-9.2 1.9Z" />
    <path fill="none" stroke="#3a3632" opacity="0.4" strokeWidth="1.5" strokeLinecap="round" d="M5.2 7.6c1.5 0 2.9.3 4 .9M5.2 11.6c1.5 0 2.9.3 4 .9M18.8 7.6c-1.5 0-2.9.3-4 .9M18.8 11.6c-1.5 0-2.9.3-4 .9" />
  </>,
  "toggle-references": (
    <g transform="rotate(-45 12 12)" fill="none">
      <rect stroke={paint("steel")} strokeWidth="3.4" x="-0.5" y="7.8" width="13.5" height="8.4" rx="4.2" />
      <rect stroke={paint("front")} strokeWidth="3.4" x="11" y="7.8" width="13.5" height="8.4" rx="4.2" />
      <path stroke={paint("steel")} strokeWidth="3.4" d="M8.8 7.8a4.2 4.2 0 0 1 4.2 4.2v.01" />
      <path stroke="#fff" opacity="0.6" strokeWidth="1" strokeLinecap="round" d="M3.5 7.2h5M16 7.2h4.5" />
    </g>
  ),
  "toggle-raw-mode": <>
    <rect fill={paint("slate")} x="1" y="2.5" width="22" height="19" rx="4.5" />
    <rect fill="#fff" opacity="0.35" x="4.5" y="2.8" width="15" height="1" rx="0.5" />
    <g fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path stroke="#fff" d="M8 8.3 4.6 12 8 15.7M16 8.3l3.4 3.7-3.4 3.7" />
      <path className="tint-line" d="m13.4 7.3-2.8 9.4" />
    </g>
  </>,
  delete: <>
    <path fill="none" stroke="#b5362a" strokeWidth="2.2" strokeLinejoin="round" d="M8.8 4V3a1.5 1.5 0 0 1 1.5-1.5h3.4A1.5 1.5 0 0 1 15.2 3v1" />
    <path fill={paint("red")} d="M4.5 8.5h15l-1.2 12a2.8 2.8 0 0 1-2.8 2.5h-7a2.8 2.8 0 0 1-2.8-2.5Z" />
    <path stroke="#7d1c12" opacity="0.45" strokeWidth="1.6" strokeLinecap="round" d="m9 11.8.5 7.5M15 11.8l-.5 7.5M12 11.8v7.5" />
    <rect fill={paint("red")} x="2.3" y="4" width="19.4" height="4" rx="2" />
    <rect fill="#fff" opacity="0.5" x="4.5" y="4.6" width="15" height="1" rx="0.5" />
  </>,
  "go-back": solid("M20 12H4.6M11 5l-7 7 7 7"),
  "go-forward": solid("M4 12h15.4M13 5l7 7-7 7"),
  "reopen-closed-tab": solid("M4 12.4a8 8 0 1 0 2.6-6L4 8.6M4 3.4v5.2h5.2", { width: 3.8 }),
  "open-recent": CLOCK,
  "folder-overview": ([["front", 1.5, 1.5], ["back", 12.6, 1.5], ["back", 1.5, 12.6], ["front", 12.6, 12.6]] as const).map(([color, x, y]) => <g key={`${x} ${y}`}>
    <rect fill={paint(color)} x={x} y={y} width="9.9" height="9.9" rx="2.8" />
    <rect fill={paint("light")} x={x} y={y} width="9.9" height="9.9" rx="2.8" />
  </g>),
  "pin-folder": PIN,
  "unpin-folder": <>
    <g mask="url(#kind-corner)">{PIN}</g>
    <rect fill="#5d6672" x="12.6" y="18" width="11.2" height="3.2" rx="1.6" />
    <rect fill={paint("steel")} x="12.6" y="16.7" width="11.2" height="3.2" rx="1.6" />
  </>,
  "reveal-folder": <>
    <g mask="url(#kind-corner)">{SMALL.folder}</g>
    <path stroke="#737d8a" strokeWidth="3" strokeLinecap="round" d="m20.2 20.2 2.6 2.6" />
    <circle fill="#d6eaff" stroke="#737d8a" strokeWidth="2" cx="17" cy="17" r="4.4" />
    <path fill="none" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" d="M14.8 16.8a2.3 2.3 0 0 1 2-2.1" />
  </>,
  "toggle-home": <>
    <rect fill={paint("rossoShade")} x="16" y="2.5" width="3.4" height="7" rx="0.8" />
    <path className="page" fill={paint("paper")} d="M4 10.5 12 4l8 6.5v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
    <path fill="none" stroke={paint("rosso")} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" d="M2.2 11.8 12 3.2l9.8 8.6" />
    <path fill={paint("wood")} d="M9.3 22.5v-6.2a1.5 1.5 0 0 1 1.5-1.5h2.4a1.5 1.5 0 0 1 1.5 1.5v6.2Z" />
    <circle fill="#fff" opacity="0.8" cx="13.3" cy="18.8" r="0.7" />
  </>,
  "toggle-sidebar": <>
    {WINDOW}
    <path fill={paint("deep")} d="M5 3h4.5v18H5a3.5 3.5 0 0 1-3.5-3.5v-11A3.5 3.5 0 0 1 5 3Z" />
    <path stroke="#fff" opacity="0.85" strokeWidth="1.5" strokeLinecap="round" d="M4.3 7.3h2.5M4.3 11h2.5M4.3 14.7h2.5" />
    <rect className="ink" x="12.5" y="6.6" width="7" height="1.8" rx="0.9" />
    <rect className="ink" x="12.5" y="11" width="5" height="1.8" rx="0.9" />
  </>,
  "split-right": <>
    <rect className="page" fill={paint("paper")} x="1" y="3" width="10.2" height="18" rx="2.8" />
    <rect className="ink" x="3.6" y="6.8" width="5" height="1.8" rx="0.9" />
    <rect className="ink" x="3.6" y="11" width="3.6" height="1.8" rx="0.9" />
    <rect fill={paint("front")} x="12.8" y="3" width="10.2" height="18" rx="2.8" />
    <rect fill={paint("light")} x="12.8" y="3" width="10.2" height="18" rx="2.8" />
  </>,
  "toggle-assistant": star("front"),
  "show-welcome": star("gold"),
  "open-settings": <>
    {turned(8, (key, transform) => <rect key={key} transform={transform} fill="#8b95a2" x="9.8" y="0.6" width="4.4" height="6" rx="1.3" />)}
    <circle fill={paint("steel")} cx="12" cy="12" r="8.4" />
    <path fill="none" stroke="#fff" opacity="0.55" strokeWidth="1" strokeLinecap="round" d="M5.2 9.2a7.4 7.4 0 0 1 13.6 0" />
    <circle fill={paint("slate")} cx="12" cy="12" r="3.7" />
  </>,
  "sync-now": solid("M4 11.2a8 8 0 0 1 13.8-4.6L20 8.6M20 3.4v5.2h-5.2M20 12.8a8 8 0 0 1-13.8 4.6L4 15.4M4 20.6v-5.2h5.2", { width: 3.6 }),
  "sync-pause": solid("M7.2 5v14M16.8 5v14", { width: 6 }),
  "sync-resume": solid("M7 5v14l12-7Z", { width: 4, fill: true }),
  "sync-connect": solid("M14.6 4h3A2.6 2.6 0 0 1 20.2 6.6v10.8a2.6 2.6 0 0 1-2.6 2.6h-3M3.6 12h9.8M9.4 7.6l4.4 4.4-4.4 4.4", { width: 3.6 }),
  "sync-review": <>
    <path fill={paint("gold")} d="M9.9 2.9a2.4 2.4 0 0 1 4.2 0l8.5 15.4a2.4 2.4 0 0 1-2.1 3.6h-17a2.4 2.4 0 0 1-2.1-3.6Z" />
    <path fill={paint("light")} d="M9.9 2.9a2.4 2.4 0 0 1 4.2 0l8.5 15.4a2.4 2.4 0 0 1-2.1 3.6h-17a2.4 2.4 0 0 1-2.1-3.6Z" />
    <path fill="none" stroke="#5b3a06" strokeWidth="2.6" strokeLinecap="round" d="M12 8.4v5.4M12 18v.01" />
  </>,
  "sync-settings": CLOUD_ART,
  "sync-folder": <>
    <g mask="url(#kind-cloud)">{SMALL.folder}</g>
    <g transform={CLOUD_IN_CORNER}>{CLOUD_ART}</g>
  </>,
  "change-theme": <>
    <path className="page" fill={paint("tray")} d="M12 1.4C6 1.4 1.2 6.1 1.2 12S6 22.6 12 22.6c1.9 0 3-1.2 3-2.7 0-.8-.3-1.4-.8-2-.4-.5-.7-1-.7-1.6 0-1.3 1-2.2 2.3-2.2h2.4c2.6 0 4.6-2 4.6-4.6 0-4.7-4.8-8.1-10.8-8.1Z" />
    {/* The theme's own colors, so the icon changes with it. */}
    {[["--icon-tint", 6.1, 13.4], ["--syntax-string", 7.5, 7.7], ["--syntax-function", 13, 5.6], ["--syntax-keyword", 18, 9]].map(([color, x, y]) => <g key={color}>
      <circle style={{ fill: `hsl(var(${color}))` }} cx={x} cy={y} r="2.7" />
      <circle fill={paint("light")} cx={x} cy={y} r="2.7" />
    </g>)}
  </>,
  "show-shortcuts": <>
    <rect fill={paint("slate")} x="0.5" y="4.5" width="23" height="16" rx="3.5" />
    <rect fill={paint("steel")} x="0.5" y="3.5" width="23" height="15.5" rx="3.5" />
    {[3, 7.8, 12.6, 17.4].flatMap((x) => [6, 10.2].map((y) => <rect key={`${x} ${y}`} fill={paint("paper")} x={x} y={y} width="3.6" height="3.2" rx="0.9" />))}
    <rect fill={paint("paper")} x="6.6" y="14.4" width="10.8" height="2.8" rx="0.9" />
  </>,
  sun: <>
    {turned(8, (key, transform) => <rect key={key} transform={transform} fill="#f0a32a" x="10.7" y="0.3" width="2.6" height="4.6" rx="1.3" />)}
    <circle fill={paint("gold")} cx="12" cy="12" r="6.3" />
    <circle fill={paint("light")} cx="12" cy="12" r="6.3" />
  </>,
  moon: <>
    <path fill={paint("gold")} d="M22.7 13.2A10.8 10.8 0 1 1 10.8 1.3c.9-.1 1.3.9.7 1.5a7 7 0 0 0 9.7 9.7c.7-.5 1.6-.1 1.5.7Z" />
    <circle fill="#c98a1c" opacity="0.4" cx="6.8" cy="10.5" r="1.9" />
    <circle fill="#c98a1c" opacity="0.4" cx="10.5" cy="16.8" r="2.3" />
    <circle fill="#c98a1c" opacity="0.4" cx="15.8" cy="18.3" r="1.2" />
  </>,
  monitor: <>
    <path fill={paint("steel")} d="M9.5 17h5l.8 4h1.2a1 1 0 0 1 0 2h-9a1 1 0 0 1 0-2h1.2Z" />
    <rect fill={paint("slate")} x="0.8" y="2" width="22.4" height="16" rx="3" />
    <rect fill={paint("blue")} x="2.8" y="4" width="18.4" height="12" rx="1.3" />
    <path fill="#fff" opacity="0.25" d="M4.1 4h9.4L7.8 16H4.1a1.3 1.3 0 0 1-1.3-1.3V5.3A1.3 1.3 0 0 1 4.1 4Z" />
  </>,
} satisfies Record<string, ReactNode>;

export type Action = keyof typeof ART;

/** What a command does: a shaded drawing, or with Minimal icons its outline, `line`. */
export function ActionIcon({ action, line: Line, className, iconStyle }: { action: Action; line: LucideIcon; className?: string; iconStyle?: IconStyle }) {
  const storedStyle = useStore((s) => s.iconStyle);
  const rich = (iconStyle ?? storedStyle) === "rich";
  if (!rich) return <Line aria-hidden className={className} />;
  return (
    <svg aria-hidden viewBox="0 0 24 24" data-action={action} data-open={action === "open-folder" || undefined} className={cn("kind-icon overflow-visible", className)}>
      {ART[action]}
    </svg>
  );
}
