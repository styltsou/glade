import { describe, expect, it } from "vitest";
import { DEFAULT_GRAPH_FILTERS, graphSession, projectNoteGraph, syncNoteGraph, type NoteGraphSnapshot } from "./graph";

const data: NoteGraphSnapshot = {
  nodes: [
    { path: "a.md", title: "Alpha", tags: ["work"] },
    { path: "sub/b.md", title: "Beta", tags: ["work"] },
    { path: "sub/c.md", title: "Unlinked", tags: [] },
  ],
  edges: [["a.md", "sub/b.md"], ["sub/b.md", "a.md"]], unreadable: 0, limited: false,
};

describe("note graph reconciliation", () => {
  it("collapses reciprocal links and preserves positions through title edits and topology changes", () => {
    const { graph } = graphSession("/test/reconcile");
    expect(syncNoteGraph(graph, data)).toBe(true);
    expect(graph.size).toBe(1);
    graph.mergeNodeAttributes("a.md", { x: 120, y: -42 });
    const updated = { ...data, nodes: data.nodes.map((n) => ({ ...n, title: `${n.title} edited` })) };
    expect(syncNoteGraph(graph, updated)).toBe(false);
    expect(graph.getNodeAttributes("a.md")).toMatchObject({ x: 120, y: -42, label: "Alpha edited" });
    expect(syncNoteGraph(graph, { ...updated, nodes: updated.nodes.slice(0, 2), edges: [] })).toBe(true);
    expect(graph.hasNode("sub/c.md")).toBe(false);
    expect(graph.size).toBe(0);
    expect(graph.getNodeAttributes("a.md")).toMatchObject({ x: 120, y: -42 });
  });

  it("retains a root's camera and filters when returning, releasing them on a root switch", () => {
    const session = graphSession("/test/root-a");
    session.camera = { x: 0.2, y: 0.3, ratio: 0.1, angle: 0 };
    session.filters = { ...DEFAULT_GRAPH_FILTERS, folder: "sub" };
    expect(graphSession("/test/root-a")).toBe(session);
    expect(graphSession("/test/root-b").camera).toBeUndefined();
    expect(graphSession("/test/root-a").filters.folder).toBe("");
  });

  it("filters folders by path boundary and searches visible notes without losing surrounding nodes", () => {
    const projected = projectNoteGraph(data, { ...DEFAULT_GRAPH_FILTERS, folder: "sub", tag: "work" }, "beta");
    expect([...projected.visible]).toEqual(["sub/b.md"]);
    expect([...projected.matches]).toEqual(["sub/b.md"]);
    expect(projected.connections).toBe(0);
    const all = projectNoteGraph(data, DEFAULT_GRAPH_FILTERS, "alpha");
    expect(all.visible.size).toBe(3);
    expect(all.connections).toBe(1);
    expect(all.results.map((n) => n.path)).toEqual(["a.md"]);
    expect(projectNoteGraph(data, { ...DEFAULT_GRAPH_FILTERS, folder: "su" }, "").visible.size).toBe(0);
  });

  it("keeps unlinked notes by default and hides them only when requested", () => {
    const projected = projectNoteGraph(data, { ...DEFAULT_GRAPH_FILTERS, showUnlinked: false }, "");
    expect([...projected.visible]).toEqual(["a.md", "sub/b.md"]);
  });

  it("includes PDFs by default and hides them only when requested", () => {
    const withPdf: NoteGraphSnapshot = {
      ...data,
      nodes: [...data.nodes, { path: "sub/paper.pdf", title: "paper.pdf", tags: [] }],
      edges: [...data.edges, ["a.md", "sub/paper.pdf"]],
    };
    const shown = projectNoteGraph(withPdf, DEFAULT_GRAPH_FILTERS, "paper");
    expect([...shown.visible]).toContain("sub/paper.pdf");
    expect(shown.results.map((n) => n.path)).toEqual(["sub/paper.pdf"]);
    expect(shown.connections).toBe(2);
    const hidden = projectNoteGraph(withPdf, { ...DEFAULT_GRAPH_FILTERS, showPdfs: false }, "paper");
    expect([...hidden.visible]).not.toContain("sub/paper.pdf");
    expect(hidden.results).toEqual([]);
    expect(hidden.connections).toBe(1);
  });

  it("starts notes added to an arranged graph next to the notes they link to", () => {
    const { graph } = graphSession("/test/seeding");
    syncNoteGraph(graph, data);
    graph.mergeNodeAttributes("a.md", { x: 500, y: 500 });
    syncNoteGraph(graph, { ...data, nodes: [...data.nodes, { path: "d.md", title: "Delta", tags: [] }], edges: [...data.edges, ["d.md", "a.md"]] });
    const { x, y } = graph.getNodeAttributes("d.md");
    expect(Math.hypot(x - 500, y - 500)).toBeLessThan(1);
  });

  it("sizes nodes by link count, from unlinked notes up to a cap for hubs", () => {
    const { graph } = graphSession("/test/sizes");
    const hub: NoteGraphSnapshot = {
      nodes: Array.from({ length: 40 }, (_, i) => ({ path: `n${i}.md`, title: `N${i}`, tags: [] })),
      edges: Array.from({ length: 39 }, (_, i) => [`n${i + 1}.md`, "n0.md"] as [string, string]),
      unreadable: 0, limited: false,
    };
    syncNoteGraph(graph, { ...hub, nodes: [...hub.nodes, { path: "alone.md", title: "Alone", tags: [] }] });
    expect(graph.getNodeAttribute("alone.md", "size")).toBe(4);
    expect(graph.getNodeAttribute("n1.md", "size")).toBe(6);
    expect(graph.getNodeAttribute("n0.md", "size")).toBe(13);
  });

  it("caps search results at 12 while matching every visible note", () => {
    const many: NoteGraphSnapshot = { nodes: Array.from({ length: 20 }, (_, i) => ({ path: `idea-${i}.md`, title: `Idea ${i}`, tags: [] })), edges: [], unreadable: 0, limited: false };
    const projected = projectNoteGraph(many, DEFAULT_GRAPH_FILTERS, "  IDEA ");
    expect(projected.results).toHaveLength(12);
    expect(projected.matches.size).toBe(20);
  });
});
