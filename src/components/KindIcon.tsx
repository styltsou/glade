import { CalendarDays, FileText, FileType as FilePdf, Folder, FolderOpen, Network, SquareKanban, Tag } from "lucide-react";
import type { ReactNode } from "react";
import { IconSwap } from "@/components/ui/icon-swap";
import { useStore } from "@/store";
import type { IconStyle } from "@/store/slices/settingsSlice";
import type { FileType } from "@/lib/typeQuery";
import { cn } from "@/lib/utils";

/** The things Glade keeps. What you do with them is in ActionIcon. */
export type Kind = FileType | "folder" | "tag" | "graph" | "calendar";

const LINES = { folder: Folder, note: FileText, board: SquareKanban, pdf: FilePdf, tag: Tag, graph: Network, calendar: CalendarDays };

/** Drawn on 24 units for 14 to 20 pixels: only what still reads at that size. */
export const SMALL: Record<Kind, ReactNode> = {
  folder: <>
    <path fill="url(#kind-back)" d="M1.5 6A2.5 2.5 0 0 1 4 3.5h4.6c.7 0 1.3.3 1.8.7l1.2 1.2c.4.4 1 .6 1.6.6H20A2.5 2.5 0 0 1 22.5 8.5v9.5a2.5 2.5 0 0 1-2.5 2.5H4A2.5 2.5 0 0 1 1.5 18Z" />
    <rect className="sheet" fill="url(#kind-paper)" x="4" y="7.4" width="16" height="9" rx="1" />
    <g className="flap">
      <rect fill="url(#kind-front)" x="1.5" y="10" width="21" height="10.5" rx="2.5" />
      <rect className="shine" x="3.5" y="10" width="17" height="1" rx="0.5" />
    </g>
  </>,
  note: <>
    <path className="page" fill="url(#kind-paper)" d="M6.5 1.5H14l6 6V20a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 20V4a2.5 2.5 0 0 1 2.5-2.5Z" />
    <path className="fold" d="M14 1.5V6a1.5 1.5 0 0 0 1.5 1.5H20Z" />
    <rect className="tint" x="7" y="6.5" width="4.5" height="2" rx="1" />
    <rect className="ink" x="7" y="11.5" width="10" height="1.8" rx="0.9" />
    <rect className="ink" x="7" y="16" width="7" height="1.8" rx="0.9" />
  </>,
  board: <>
    <rect fill="url(#kind-deep)" x="1.5" y="3" width="21" height="18" rx="3.5" />
    <rect fill="url(#kind-paper)" x="4.5" y="6" width="4.2" height="11.5" rx="1" />
    <rect fill="url(#kind-paper)" x="9.9" y="6" width="4.2" height="6" rx="1" />
    <rect fill="url(#kind-paper)" x="15.3" y="6" width="4.2" height="8.5" rx="1" />
  </>,
  pdf: <>
    <path className="page" fill="url(#kind-paper)" d="M6.5 1.5H14l6 6V20a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 20V4a2.5 2.5 0 0 1 2.5-2.5Z" />
    <path className="fold" d="M14 1.5V6a1.5 1.5 0 0 0 1.5 1.5H20Z" />
    <rect className="ink" x="7" y="6.5" width="4.5" height="1.8" rx="0.9" />
    <rect fill="url(#kind-pdf)" x="1.5" y="11" width="15.5" height="7.5" rx="1.8" />
  </>,
  tag: <>
    <path fill="url(#kind-back)" d="M4.5 2h7.2c.8 0 1.5.3 2 .8l7.5 7.5a2.9 2.9 0 0 1 0 4.1l-6.8 6.8a2.9 2.9 0 0 1-4.1 0l-7.5-7.5a2.9 2.9 0 0 1-.8-2V4.5A2.5 2.5 0 0 1 4.5 2Z" />
    <path fill="url(#kind-front)" d="M4.5.7h7.2c.8 0 1.5.3 2 .8l7.5 7.5a2.9 2.9 0 0 1 0 4.1l-6.8 6.8a2.9 2.9 0 0 1-4.1 0l-7.5-7.5a2.9 2.9 0 0 1-.8-2V3.2A2.5 2.5 0 0 1 4.5.7Z" />
    <circle fill="url(#kind-paper)" cx="7.3" cy="6" r="2" />
  </>,
  graph: <>
    <path className="link" d="M11.4 12.8 9 3.8M11.4 12.8l8.8-4.6M11.4 12.8l5.8 7.4M11.4 12.8l-7.8 4" />
    <circle fill="url(#kind-front)" cx="11.4" cy="12.8" r="4.5" />
    <circle fill="url(#kind-back)" cx="9" cy="3.8" r="2.7" />
    <circle fill="url(#kind-front)" cx="20.2" cy="8.2" r="3.1" />
    <circle fill="url(#kind-back)" cx="17.2" cy="20.2" r="2.9" />
    <circle fill="url(#kind-front)" cx="3.6" cy="16.8" r="2.5" />
  </>,
  calendar: <>
    <rect className="page" fill="url(#kind-paper)" x="1.5" y="3" width="21" height="19.5" rx="3.5" />
    <path fill="url(#kind-front)" d="M5 3h14a3.5 3.5 0 0 1 3.5 3.5V9h-21V6.5A3.5 3.5 0 0 1 5 3Z" />
    <rect fill="url(#kind-steel)" x="6" y="0.8" width="2.4" height="5" rx="1.2" />
    <rect fill="url(#kind-steel)" x="15.6" y="0.8" width="2.4" height="5" rx="1.2" />
    <rect className="ink" x="5" y="11.8" width="3.6" height="3" rx="0.9" />
    <rect className="ink" x="10.2" y="11.8" width="3.6" height="3" rx="0.9" />
    <rect className="ink" x="15.4" y="11.8" width="3.6" height="3" rx="0.9" />
    <rect className="ink" x="5" y="16.6" width="3.6" height="3" rx="0.9" />
    <rect fill="url(#kind-front)" x="9.7" y="16.1" width="4.6" height="4" rx="1.2" />
  </>,
};

const PAGE = <>
  <ellipse className="shadow" cx="32" cy="54" rx="17" ry="2.2" />
  <path className="page" fill="url(#kind-paper)" d="M19 8h18l11 11v31a4 4 0 0 1-4 4H19a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4Z" />
  <path className="fold" d="M37 8v8a3 3 0 0 0 3 3h8Z" />
</>;

/** Drawn on 64 units, for 32 pixels and up. */
const LARGE: Partial<Record<Kind, ReactNode>> = {
  folder: <>
    <ellipse className="shadow" cx="32" cy="54" rx="27" ry="2.2" />
    <path fill="url(#kind-back)" d="M4 16a5 5 0 0 1 5-5h12.5a5 5 0 0 1 3.5 1.5l2.6 2.6a5 5 0 0 0 3.5 1.4H55a5 5 0 0 1 5 5V48a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5Z" />
    <g className="sheet">
      <rect fill="url(#kind-paper)" x="10" y="19" width="44" height="28" rx="2.5" />
      <rect className="ink" x="15" y="22" width="20" height="2" rx="1" />
    </g>
    <g className="flap">
      <rect fill="url(#kind-front)" x="4" y="25" width="56" height="28" rx="5" />
      <rect className="shine" x="8" y="25" width="48" height="1" rx="0.5" />
    </g>
  </>,
  note: <>
    {PAGE}
    <rect className="tint" x="21" y="17" width="12" height="3" rx="1.5" />
    <rect className="ink" x="21" y="26" width="21" height="2" rx="1" />
    <rect className="ink" x="21" y="32" width="21" height="2" rx="1" />
    <rect className="ink" x="21" y="38" width="16" height="2" rx="1" />
    <rect className="ink" x="21" y="44" width="19" height="2" rx="1" />
  </>,
  board: <>
    <ellipse className="shadow" cx="32" cy="54" rx="24" ry="2.2" />
    <rect fill="url(#kind-deep)" x="7" y="10" width="50" height="43" rx="6" />
    <rect className="shine" x="12" y="10" width="40" height="1" rx="0.5" />
    {[[12, 16, 11], [12, 29.5, 8], [26, 16, 8], [26, 26.5, 8], [26, 37, 8], [40, 16, 14]].map(([x, y, height]) => <g key={`${x} ${y}`}>
      <rect fill="url(#kind-paper)" x={x} y={y} width="12" height={height} rx="2" />
      <rect className="tint" x={x + 2.5} y={y + 3} width="6" height="1.6" rx="0.8" />
    </g>)}
  </>,
  pdf: <>
    {PAGE}
    <rect className="ink" x="21" y="17" width="11" height="2" rx="1" />
    <rect className="ink" x="21" y="23" width="18" height="2" rx="1" />
    <rect className="ink" x="21" y="29" width="21" height="2" rx="1" />
    <rect fill="url(#kind-pdf)" x="9" y="35" width="29" height="13" rx="3" />
    <path fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" d="M14.5 44.5v-6h2.2a1.9 1.9 0 0 1 0 3.8h-2.2M21 38.5h1.6a3 3 0 0 1 0 6H21ZM29 44.5v-6h3.6M29 41.5h3" />
  </>,
};

const tint = (amount: string, other: string) => `color-mix(in oklab, hsl(var(--icon-tint)) ${amount}, ${other})`;

/** The rich icons' materials: the colour at the top, where the light falls, and at the bottom. */
const PAINTS = {
  paper: ["var(--icon-paper)", "var(--icon-paper-shade)"],
  // What the theme's own colors are laid out on: pale under deep ones, dark under pastels.
  tray: ["var(--icon-tray)", "var(--icon-tray-shade)"],
  // The theme's accent: lit, in shade, and deep enough to carry white.
  front: [tint("68%", "#fff"), tint("92%", "#808080")],
  back: [tint("80%", "#333"), tint("64%", "#333")],
  deep: [tint("var(--icon-deep)", "#222"), tint("calc(var(--icon-deep) - 14%)", "#222")],
  pdf: ["#f0705f", "#cf3f2e"],
  red: ["#ff8d7b", "#d43a2b"],
  // A pin's lacquer, as on a racing car, and the same in its own shade.
  rosso: ["#ff4b3e", "#cc0e14"],
  rossoShade: ["#dc1a1c", "#960a10"],
  green: ["#86d691", "#2f9a48"],
  blue: ["#8cbff6", "#3a78d0"],
  gold: ["#ffdf80", "#eca524"],
  steel: ["#b9c1cc", "#737d8a"],
  slate: ["#6a727e", "#343a43"],
  wood: ["#e6b985", "#b57b46"],
} satisfies Record<string, [top: string, bottom: string]>;

export type Paint = keyof typeof PAINTS | "light";
export const paint = (name: Paint) => `url(#kind-${name})`;

export const CLOUD = "M18 20.5H7A6 6 0 0 1 5.9 8.6a7 7 0 0 1 13.2 2A5 5 0 0 1 18 20.5Z";
/** Onto the corner that the `kind-cloud` mask keeps free. */
export const CLOUD_IN_CORNER = "translate(9.7 10.5) scale(0.62)";

/**
 * What the rich icons are painted with, once for the whole window: a long list
 * would otherwise carry the same gradients in every row.
 */
export function KindIconPaints() {
  const dimmed = (color: string) => (color.startsWith("#") ? `color-mix(in oklab, ${color} var(--icon-light), #000)` : color);
  return (
    <svg aria-hidden width="0" height="0" className="absolute">
      <defs>
        {Object.entries(PAINTS).map(([name, [top, bottom]]) => (
          <linearGradient key={name} id={`kind-${name}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: dimmed(top) }} />
            <stop offset="1" style={{ stopColor: dimmed(bottom) }} />
          </linearGradient>
        ))}
        {/* Soft light from above, over something round or polished. */}
        <radialGradient id="kind-light" cx="0.5" cy="0" r="0.8">
          <stop offset="0" stopColor="#fff" stopOpacity="0.42" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        {/* Leaves a gap around what sits on an icon's corner. */}
        <mask id="kind-corner" maskUnits="userSpaceOnUse" x="-2" y="-2" width="28" height="28">
          <rect x="-2" y="-2" width="28" height="28" fill="#fff" />
          <circle cx="18.2" cy="18.2" r="7.2" fill="#000" />
        </mask>
        <mask id="kind-cloud" maskUnits="userSpaceOnUse" x="-2" y="-2" width="28" height="28">
          <rect x="-2" y="-2" width="28" height="28" fill="#fff" />
          <path d={CLOUD} transform={CLOUD_IN_CORNER} fill="#000" stroke="#000" strokeWidth="4.8" strokeLinejoin="round" />
        </mask>
      </defs>
    </svg>
  );
}

interface KindIconProps {
  kind: Kind;
  className?: string;
  /** Added in the rich style only, over `className`: its shading needs a little more room, and no fading. */
  richClassName?: string;
  /** The detailed drawing, where there is one, for 32 pixels and up. Outlines are the same at any size. */
  large?: boolean;
  /** An open folder. */
  open?: boolean;
  /** Says what the icon is, where nothing beside it does. */
  label?: string;
  /** Overrides the style in the store, for showing both styles side by side. */
  iconStyle?: IconStyle;
}

/** The icon of a folder, a file, the tags, the graph or the calendar, in the style picked in Settings → Appearance. */
export function KindIcon({ kind, className, richClassName, large, open, label, iconStyle }: KindIconProps) {
  const storedStyle = useStore((s) => s.iconStyle);
  const setting = iconStyle ?? storedStyle;
  const named = label ? { role: "img", "aria-label": label } : { "aria-hidden": true };

  if (setting === "minimal") {
    if (kind === "folder" && open !== undefined) {
      return <IconSwap show={open ? "open" : "closed"} icons={{ closed: <Folder className={className} />, open: <FolderOpen className={className} /> }} />;
    }
    const Line = LINES[kind];
    return <Line className={className} {...named} />;
  }
  const detailed = large ? LARGE[kind] : undefined;
  return (
    <svg viewBox={detailed ? "0 0 64 64" : "0 0 24 24"} data-kind={kind} data-open={open || undefined} className={cn("kind-icon overflow-visible", className, richClassName)} {...named}>
      {detailed ?? SMALL[kind]}
    </svg>
  );
}
