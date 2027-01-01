// Development-only graph preview: ?nodes=5000 for a large synthetic network, ?flat for the minimal icon style.
import { createRoot } from "react-dom/client";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import "./index.css";
import type { NoteGraphSnapshot } from "@/lib/graph";

const count = Math.min(20000, Math.max(1, Number(new URLSearchParams(location.search).get("nodes")) || 48));
const titles = ["Product direction", "Quiet interfaces", "Reading list", "Field notes", "Design systems", "Typography", "Research methods", "Weekly review", "Ideas to explore", "Spatial memory", "Writing practice", "Small details"];
const folders = ["Design", "Research", "Writing", "Projects"];
const nodes = Array.from({ length: count }, (_, i) => ({ path: `${folders[Math.floor(i / 12) % 4]}/note-${i}.md`, title: i < 48 ? `${titles[i % 12]}${i >= 12 ? ` ${Math.floor(i / 12) + 1}` : ""}` : `Note ${i + 1}`, tags: [folders[Math.floor(i / 12) % 4].toLowerCase()] }));
const edges: [string, string][] = [];
for (let i = 0; i < count - 4; i++) {
  if (i % 12) edges.push([nodes[i].path, nodes[Math.floor(i / 12) * 12].path]);
  if (i % 5 === 0 && i + 1 < count) edges.push([nodes[i].path, nodes[i + 1].path]);
  if (i % 11 === 0 && i + 12 < count) edges.push([nodes[i].path, nodes[i + 12].path]);
}
// ?orphans=N adds unlinked notes; a few linked pairs sit apart from the main network.
const orphans = Math.max(0, Number(new URLSearchParams(location.search).get("orphans")) || 8);
const nested = ["Inbox", "Inbox/Web clips", "Inbox/Web clips/Articles", "Projects/Glade", "Projects/Glade/Releases"];
const loose = (i: number) => `${nested[i % nested.length]}/loose-${i}.md`;
for (let i = 0; i < orphans + 6; i++) nodes.push({ path: loose(i), title: `Loose note ${i + 1}`, tags: [] });
for (let i = 0; i < 3; i++) edges.push([loose(orphans + i * 2), loose(orphans + i * 2 + 1)]);
const snapshot: NoteGraphSnapshot = { nodes, edges, unreadable: 0, limited: count >= 20000 };
mockWindows("main");
mockIPC((command, args) => {
  if (command === "get_note_graph") return snapshot;
  if (command === "read_note") {
    const note = nodes.find((n) => n.path === (args as { path: string }).path)!;
    return { ...note, id: note.path, body: `# ${note.title}\n\nA note from the graph preview.`, created: null, updated: null, preview: "", frontmatter: [] };
  }
  if (command === "get_backlinks" || command === "get_outgoing_links" || command === "get_notes_in_folder") return [];
  return null;
});

const { useStore } = await import("@/store");
const { openPage, rootTabs } = await import("@/lib/tabs");
const { PaneArea } = await import("@/components/PaneArea");
const { TabStrip } = await import("@/components/TabStrip");
const { CommandPalette } = await import("@/components/CommandPalette");
const { KindIconPaints } = await import("@/components/KindIcon");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const root = "/preview/Notes";
useStore.setState({ target: { kind: "folder", path: root }, tabsState: openPage(rootTabs(), "graph"), workspaceReady: true, iconStyle: new URLSearchParams(location.search).has("flat") ? "minimal" : "rich" });
document.documentElement.dataset.theme = "glade";
document.documentElement.dataset.mode = new URLSearchParams(location.search).has("dark") ? "dark" : "light";
createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <KindIconPaints />
    <div className="flex h-screen flex-col bg-sidebar p-2">
      <div className="h-10 shrink-0"><TabStrip /></div>
      <main className="relative flex min-h-0 flex-1 overflow-hidden rounded-lg border border-border bg-background">
        <PaneArea />
      </main>
      <CommandPalette />
    </div>
  </TooltipProvider>,
);
