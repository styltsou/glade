import { Extension } from "@tiptap/core";
import { DOMSerializer } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { classifyLinks, openLink, type LinkInfo } from "@/lib/openLink";
import { isOpenableWebHref } from "@/lib/links";
import { paneNotePath } from "./PaneNote";
import { useStore } from "@/store";

const TTL_MS = 5000;
const cache = new Map<string, { info: LinkInfo; at: number }>();
const keyOf = (from: string, href: string) => `${from}\u0000${href}`;

const CLASS_BY_KIND: Partial<Record<LinkInfo["kind"], string>> = {
  outside: "link-outside",
  missing: "link-missing",
  file: "link-file",
};

/** The title written in a link, or in a picture that is one. */
export const linkTitle = (anchor: Element) =>
  anchor.getAttribute("data-title") || anchor.querySelector("img[data-title]")?.getAttribute("data-title") || null;

/**
 * Link presentation and navigation: marks links to files outside the open
 * folder (↗), web links (icon), broken links, and reveal-only file links, and
 * routes clicks (read mode, or Ctrl/Cmd+click while editing).
 */
export const LinkBehavior = Extension.create({
  name: "linkBehavior",

  addProseMirrorPlugins() {
    const editor = this.editor;
    const pluginKey = new PluginKey("linkBehavior");

    return [
      new Plugin({
        key: pluginKey,
        state: {
          init: () => 0,
          apply: (tr, value) => (tr.getMeta(pluginKey) ? value + 1 : value),
        },
        props: {
          // Only what is shown: copied and saved, a link keeps its `title`, which here would be a native tooltip.
          markViews: {
            link(mark, _view, inline) {
              const spec = DOMSerializer.renderSpec(document, mark.type.spec.toDOM!(mark, inline));
              const dom = spec.dom as HTMLElement;
              dom.removeAttribute("title");
              if (mark.attrs.title) {
                dom.setAttribute("data-title", mark.attrs.title);
                dom.setAttribute("aria-description", mark.attrs.title);
              }
              return { dom, contentDOM: spec.contentDOM };
            },
          },
          decorations(state) {
            const from = paneNotePath(editor);
            const decorations: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (!node.isText) return;
              const mark = node.marks.find((m) => m.type.name === "link");
              if (!mark) return;
              const href = String(mark.attrs.href ?? "");
              const hit = from ? cache.get(keyOf(from, href)) : undefined;
              // A scheme settles it at once; only schemeless links wait for the disk check.
              if (isOpenableWebHref(href) || hit?.info.url) {
                decorations.push(Decoration.inline(pos, pos + node.nodeSize, { class: "link-web" }));
                return;
              }
              const cls = hit && CLASS_BY_KIND[hit.info.kind];
              if (!hit || !cls) return;
              decorations.push(Decoration.inline(pos, pos + node.nodeSize, { class: cls }));
            });
            return DecorationSet.create(state.doc, decorations);
          },

          // The DOM `click` (not ProseMirror's mouse-up `handleClick`) is what a
          // browser turns into navigation, so that is where it must be stopped.
          handleDOMEvents: {
            click(_view, event) {
              const anchor = (event.target as HTMLElement | null)?.closest("a");
              const href = anchor?.getAttribute("href");
              if (!anchor || !href) return false;
              // Never let the webview navigate to a note link itself.
              event.preventDefault();
              const modifier = event.metaKey || event.ctrlKey;
              // Plain clicks while editing just place the cursor.
              if (editor.isEditable && !modifier && !event.altKey) return true;
              const mode = event.altKey ? "side" : modifier ? "tab" : "active";
              void openLink(href, modifier, paneNotePath(editor) ?? undefined, mode);
              return true;
            },
            auxclick(_view, event) {
              if ((event.target as HTMLElement | null)?.closest("a")) event.preventDefault();
              return false;
            },
          },
        },

        view(view) {
          let timer: ReturnType<typeof setTimeout> | null = null;
          let generation = 0;

          const scan = async () => {
            const revision = generation;
            const from = paneNotePath(editor);
            if (!from) return;
            const wanted = new Set<string>();
            view.state.doc.descendants((node) => {
              const mark = node.isText ? node.marks.find((m) => m.type.name === "link") : undefined;
              const href = mark?.attrs.href as string | undefined;
              if (!href) return;
              const hit = cache.get(keyOf(from, href));
              if (!hit || Date.now() - hit.at > TTL_MS) wanted.add(href);
            });
            if (wanted.size === 0) return;
            try {
              const infos = await classifyLinks(from, [...wanted]);
              if (revision !== generation || view.isDestroyed || paneNotePath(editor) !== from) return;
              const now = Date.now();
              infos.forEach((info) => cache.set(keyOf(from, info.href), { info, at: now }));
              if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(pluginKey, true));
            } catch {
              // Decorations are cosmetic; ignore failures.
            }
          };

          const schedule = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(scan, 250);
          };
          schedule();
          const unsubscribe = useStore.subscribe((state, previous) => {
            // A link can point at a note or at any other file.
            if (state.filesVersion === previous.filesVersion && state.assetsVersion === previous.assetsVersion && state.target === previous.target) return;
            generation++;
            cache.clear();
            schedule();
          });

          return {
            update: (_view, prev) => {
              if (!_view.state.doc.eq(prev.doc)) schedule();
            },
            destroy: () => {
              generation++;
              unsubscribe();
              if (timer) clearTimeout(timer);
            },
          };
        },
      }),
    ];
  },
});
