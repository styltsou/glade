import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import Sigma from "sigma";
import { animateNodes } from "sigma/utils";
import { useReducedMotion } from "motion/react";
import { useStore } from "@/store";
import { syncNoteGraph, type GraphSession, type NoteGraphSnapshot, type NoteNode } from "@/lib/graph";
import { litNodeLayers } from "@/lib/graphNodeLight";
import { runGraphLayout, type LayoutRun } from "@/lib/graphLayoutRunner";

export interface GraphControls {
  fit(): void;
  zoom(direction: "in" | "out"): void;
  focus(path: string): void;
}

interface Props {
  session: GraphSession;
  snapshot: NoteGraphSnapshot;
  visible: Set<string>;
  matches: Set<string>;
  searching: boolean;
  showLabels: boolean;
  onHover?(path: string | null): void;
}

function themeColors(container: HTMLElement) {
  const probe = document.createElement("span");
  container.append(probe);
  const color = (token: string) => {
    probe.style.color = `hsl(var(--${token}))`;
    return getComputedStyle(probe).color;
  };
  const ink = color("foreground");
  // Resting labels are softer than the hovered note and its neighbours.
  const label = ink.replace(/^rgba?\(([^,]+),([^,]+),([^,)]+).*$/, "rgba($1,$2,$3, 0.72)");
  const colors = { node: color("muted-foreground"), ink, label, background: color("background"), accent: color("primary") };
  probe.remove();
  return colors;
}

type BBox = { x: [number, number]; y: [number, number] };

function bounds(session: GraphSession, paths: Iterable<string>): BBox | null {
  const graph = session.graph;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const path of paths) {
    if (!graph.hasNode(path)) continue;
    const { x, y } = graph.getNodeAttributes(path);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  if (!Number.isFinite(minX)) return null;
  const pad = Math.max(maxX - minX, maxY - minY, 1) * 0.06;
  return { x: [minX - pad, maxX + pad], y: [minY - pad, maxY + pad] };
}

export const GraphCanvas = forwardRef<GraphControls, Props>(function GraphCanvas(props, ref) {
  const { session } = props;
  const container = useRef<HTMLDivElement>(null);
  const renderer = useRef<Sigma<NoteNode> | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const hovered = useRef<string | null>(null);
  const focused = useRef<string | null>(null);
  const neighbors = useRef(new Set<string>());
  const run = useRef<LayoutRun | null>(null);
  const stopAnimation = useRef<(() => void) | null>(null);
  const reducedMotion = useReducedMotion();
  // The nodes follow the icons: shaded, or flat with the minimal ones.
  const shaded = useStore((s) => s.iconStyle === "rich");
  const motion = useRef(reducedMotion);
  motion.current = reducedMotion;
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(() => session.laidOut);
  const [fontReady, setFontReady] = useState(() => !document.fonts || document.fonts.check('12px "IBM Plex Sans"'));

  useEffect(() => {
    if (fontReady) return;
    let cancelled = false;
    const done = () => { if (!cancelled) setFontReady(true); };
    // Sigma rasterizes its label atlas once. Wait for the app font so it does
    // not keep fallback glyphs after the bundled font finishes loading.
    void document.fonts.load('12px "IBM Plex Sans"').then(done, done);
    return () => { cancelled = true; };
  }, [fontReady]);

  useImperativeHandle(ref, () => ({
    fit() {
      const sigma = renderer.current;
      const box = bounds(session, latest.current.visible);
      if (!sigma || !box) return;
      sigma.setCustomBBox(box);
      sigma.getCamera().animate({ x: 0.5, y: 0.5, ratio: 1, angle: 0 }, { duration: motion.current ? 0 : 250 });
    },
    zoom(direction) {
      const camera = renderer.current?.getCamera();
      if (!camera) return;
      const options = { factor: 1.5, duration: motion.current ? 0 : 150 };
      void (direction === "in" ? camera.zoomIn(options) : camera.zoomOut(options));
    },
    focus(path) {
      const sigma = renderer.current;
      const graph = session.graph;
      if (!sigma || !graph.hasNode(path)) return;
      focused.current = path;
      neighbors.current = new Set(graph.neighbors(path));
      latest.current.onHover?.(path);
      const point = sigma.viewportToFramedGraph(sigma.graphToViewport(graph.getNodeAttributes(path)));
      sigma.getCamera().setState({ ...point, ratio: Math.min(sigma.getCamera().ratio, 0.25) });
      sigma.refresh();
    },
  }), [session]);

  // Data reconciliation and layout. A new snapshot only interrupts the layout
  // when its topology differs; otherwise the running layout carries on.
  useEffect(() => {
    const graph = session.graph;
    const changed = syncNoteGraph(graph, props.snapshot);
    if (!changed && (session.laidOut || run.current)) {
      renderer.current?.refresh();
      return;
    }
    run.current?.cancel();
    if (graph.order < 2) {
      session.laidOut = true;
      setReady(true);
      renderer.current?.refresh();
      return;
    }
    const incremental = session.laidOut;
    const current = runGraphLayout(graph, incremental);
    run.current = current;
    void current.result.then((positions) => {
      if (run.current !== current) return;
      run.current = null;
      if (!positions) return;
      const sigma = renderer.current;
      stopAnimation.current?.();
      stopAnimation.current = null;
      if (sigma && incremental && !motion.current) {
        const targets: Record<string, { x: number; y: number }> = {};
        positions.forEach((p, path) => { if (graph.hasNode(path)) targets[path] = p; });
        stopAnimation.current = animateNodes(graph, targets, { duration: 450, easing: "quadraticInOut" });
      } else {
        positions.forEach((p, path) => { if (graph.hasNode(path)) graph.mergeNodeAttributes(path, p); });
      }
      if (!session.laidOut || !session.bbox) session.bbox = bounds(session, graph.nodes()) ?? undefined;
      session.laidOut = true;
      setReady(true);
    });
  }, [session, props.snapshot]);

  useEffect(() => () => {
    run.current?.cancel();
    run.current = null;
    stopAnimation.current?.();
  }, []);

  useLayoutEffect(() => {
    const host = container.current;
    if (!host || !fontReady || !ready) return;
    const graph = session.graph;
    let colors = themeColors(host);
    let sigma: Sigma<NoteNode>;
    try {
      sigma = new Sigma(graph, host, {
        ...(shaded && { primitives: { nodes: { layers: litNodeLayers() } } }),
        settings: {
          // Labels come from a collision grid: roughly one per cell at the fitted
          // zoom (the most-linked notes first), filling in as you zoom in.
          stagePadding: 40, labelDensity: 1, labelGridCellSize: 70, labelRenderedSizeThreshold: 0,
          enableCameraRotation: false, enableCameraMouseRotation: false,
          minCameraRatio: 0.02, maxCameraRatio: 8,
          itemSizesReference: "screen",
          // Nodes grow as you zoom in and shrink as you zoom out, within limits.
          zoomToSizeRatioFunction: (ratio) => Math.min(2, Math.max(0.4, Math.sqrt(ratio))),
          // Labels blinking on every scroll tick reads as flicker; only large
          // graphs need to drop them while the camera moves.
          hideLabelsOnMove: graph.order > 2000, enableNodeDrag: false,
          // Separate label picking keeps hover on the node itself, while labels stay clickable.
          nodeLabelEvents: { click: "separate" },
          zoomDuration: reducedMotion ? 0 : 150,
          doubleClickZoomingDuration: reducedMotion ? 0 : 150,
        },
        styles: { nodes: { size: { attribute: "size" }, label: { attribute: "label" }, labelFont: '"IBM Plex Sans", sans-serif', labelSize: 12.5, labelPosition: "below", backdropColor: colors.background, backdropShadowBlur: 0, cursor: "pointer" }, edges: { size: 1 } },
        nodeReducer(path) {
          const current = latest.current;
          if (!current.visible.has(path)) return { visibility: "hidden", labelVisibility: "hidden" };
          const active = hovered.current ?? focused.current;
          const connected = !active || path === active || neighbors.current.has(path);
          const match = current.matches.has(path);
          const lit = !!active && connected;
          let labelVisibility: "auto" | "visible" | "hidden" = current.showLabels ? "auto" : "hidden";
          // While hovering, name the note and everything it links with, and nothing else.
          if (active) labelVisibility = lit ? "visible" : "hidden";
          if (match) labelVisibility = "visible";
          return {
            color: path === active || match ? colors.accent : colors.node,
            opacity: connected && (!current.searching || match || path === active) ? 1 : 0.15,
            labelColor: lit || match ? colors.ink : colors.label, labelVisibility,
            backdropColor: colors.background,
          };
        },
        edgeReducer(edge) {
          const current = latest.current;
          const [a, b] = graph.extremities(edge);
          if (!current.visible.has(a) || !current.visible.has(b)) return { visibility: "hidden" };
          const active = hovered.current ?? focused.current;
          const lit = !!active && (a === active || b === active);
          let opacity = 0.4;
          if (active) opacity = lit ? 0.85 : 0.08;
          return { color: lit ? colors.accent : colors.node, opacity, size: lit ? 1.5 : 1 };
        },
      });
    } catch {
      host.replaceChildren();
      setError("The graph couldn’t start. Check that hardware acceleration is enabled, then reopen this tab.");
      return;
    }
    renderer.current = sigma;
    // A fixed frame keeps the camera still while positions refine and when the
    // pane changes size; Fit recomputes it on request.
    if (session.bbox) sigma.setCustomBBox(session.bbox);
    if (session.camera) sigma.getCamera().setState(session.camera);
    const highlight = (path: string | null) => {
      hovered.current = path;
      const active = path ?? focused.current;
      neighbors.current = new Set(active && graph.hasNode(active) ? graph.neighbors(active) : []);
      latest.current.onHover?.(active);
      sigma.refresh();
    };
    sigma.on("enterNode", ({ node }) => highlight(node));
    sigma.on("leaveNode", () => highlight(null));
    sigma.on("clickStage", () => { focused.current = null; highlight(null); });
    const openNode = (node: string, side: boolean) => {
      const mode = side ? "side" : "tab";
      const store = useStore.getState();
      const note = session.snapshot?.nodes.find((item) => item.path === node);
      void store.openNote(node, mode, note ? { path: node, title: note.title, tags: note.tags } : undefined);
    };
    sigma.on("clickNode", ({ node, event }) => openNode(node, "altKey" in event.original && event.original.altKey));
    sigma.on("clickNodeLabel", ({ node, event }) => openNode(node, "altKey" in event.original && event.original.altKey));
    // Resizing the canvas clears it. Render in the same frame (rendering resizes
    // first) so collapsing a sidebar or splitting a pane never shows a blank
    // frame. The empty partial refresh skips re-indexing the graph.
    const observer = new ResizeObserver(() => {
      if (host.offsetWidth && host.offsetHeight) sigma.refresh({ partialGraph: { nodes: [], edges: [] }, skipIndexation: true });
    });
    observer.observe(host);
    const theme = new MutationObserver(() => { colors = themeColors(host); sigma.refresh(); });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-mode", "class"] });
    return () => {
      session.camera = sigma.getCamera().getState();
      session.bbox = sigma.getCustomBBox() ?? session.bbox;
      observer.disconnect();
      theme.disconnect();
      sigma.kill();
      renderer.current = null;
    };
  }, [session, reducedMotion, fontReady, ready, shaded]);

  useEffect(() => {
    if (focused.current && !props.visible.has(focused.current)) {
      focused.current = null;
      latest.current.onHover?.(null);
    }
    renderer.current?.refresh();
  }, [props.visible, props.matches, props.searching, props.showLabels]);

  return (
    <>
      <div ref={container} aria-label="Note connections. Search for a note to navigate with the keyboard." className="absolute inset-0" />
      {!ready && !error && <div role="status" className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-muted-foreground">Arranging notes…</div>}
      {error && <div role="alert" className="absolute inset-0 flex items-center justify-center bg-background p-8 text-center text-sm text-muted-foreground"><p className="max-w-sm">{error}</p></div>}
    </>
  );
});
