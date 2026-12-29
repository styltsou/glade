import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { isBoardNote } from "@/lib/board";
import { ChevronRight, List, Plus, Type, X } from "lucide-react";
import MarkdownIt from "markdown-it";
import { useStore } from "@/store";
import { usePaneNote } from "./PaneContext";
import { cn } from "@/lib/utils";
import { openLink } from "@/lib/openLink";
import { Tip } from "@/components/ui/tooltip";
import type { PropertyEntry, PropertyValue } from "@/types";
import { parseWikiLinks } from "./extensions/wikiLinks";
import { PropertyValueInput } from "./PropertyValueInput";

const propertyMarkdown = new MarkdownIt({ html: false }).disable("image");
parseWikiLinks(propertyMarkdown);
propertyMarkdown.renderer.rules.link_open = (tokens, index) => {
  const href = propertyMarkdown.utils.escapeHtml(tokens[index].attrGet("href") ?? "");
  return `<button type="button" class="text-left underline underline-offset-2" data-property-link="${href}">`;
};
propertyMarkdown.renderer.rules.link_close = () => "</button>";

function renderPropertyLinks(value: string): string | null {
  const tokens = propertyMarkdown.parseInline(value, {});
  if (!tokens[0]?.children?.some((token) => token.type === "link_open")) return null;
  return propertyMarkdown.renderer.render(tokens, propertyMarkdown.options, {});
}

function PropertyLinks({ html, notePath }: { html: string; notePath?: string }) {
  const followLink = (event: MouseEvent<HTMLSpanElement>) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button[data-property-link]");
    const href = button?.dataset.propertyLink;
    if (!href || !notePath) return;
    const modifier = event.ctrlKey || event.metaKey;
    void openLink(href, modifier, notePath, event.altKey ? "side" : modifier ? "tab" : "active");
  };
  return <span className="min-w-0 break-words" onClick={followLink} dangerouslySetInnerHTML={{ __html: html }} />;
}

function asText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value);
}

function ScalarValue({ entry, notePath }: { entry: PropertyEntry; notePath?: string }) {
  const text = asText(entry.value);
  const links = useMemo(() => renderPropertyLinks(text), [text]);
  return (
    <div className="flex min-h-8 min-w-0 items-center px-2 text-sm">
      {links
        ? <PropertyLinks html={links} notePath={notePath} />
        : text
          ? <span className="min-w-0 break-words">{text}</span>
          : <span className="text-muted-foreground/60">Empty</span>}
    </div>
  );
}

function ListValue({ entry, notePath }: { entry: PropertyEntry; notePath?: string }) {
  const setProperty = useStore((s) => s.setProperty);
  const items = (Array.isArray(entry.value) ? entry.value : []).map(asText);
  const save = (next: string[]) => setProperty(entry.key, { kind: "list", value: next }, notePath, "update").catch(() => {});

  // Chips scan better than a comma run, but they must not read as tags: tags
  // are rounded accent pills, so list items are squared gray chips.
  return (
    <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-1 px-1 py-0.5">
      {items.length === 0 && <span className="px-1 text-sm text-muted-foreground/60">Empty list</span>}
      {items.map((item) => {
        const links = renderPropertyLinks(item);
        return <span key={item} className="group/item inline-flex min-w-0 items-center gap-1 rounded-md bg-foreground/[0.06] px-2.5 py-0.5 text-[13px] font-medium text-muted-foreground">
          {links ? <PropertyLinks html={links} notePath={notePath} /> : <span className="truncate">{item}</span>}
          <button
            aria-label={`Remove ${item}`}
            onClick={() => save(items.filter((i) => i !== item))}
            className="shrink-0 opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/item:opacity-100"
          >
            <X className="size-3" />
          </button>
        </span>;
      })}
    </div>
  );
}

function ReadOnlyValue({ entry }: { entry: PropertyEntry }) {
  return (
    <div className="flex min-w-0 items-center px-2">
      <Tip label={<><pre className="font-mono whitespace-pre-wrap">{entry.raw}</pre><div className="mt-1 text-background/70">Edit this in raw markdown.</div></>} align="start"><code className="truncate text-sm text-muted-foreground">
        {entry.raw.replace(/^[^:]*:\s*/, "").trim() || "(complex value)"}
      </code></Tip>
    </div>
  );
}

const propertyInputClass = "h-8 min-w-0 rounded bg-transparent px-2 text-sm outline-none focus:bg-accent/50";

function propertyNameError(name: string, names: Set<string>) {
  if (!name) return "Enter a property name.";
  if (name.toLowerCase() === "tags") return "Use the Tags field for tags.";
  if (names.has(name)) return `A property named “${name}” already exists.`;
  return "";
}

/** The one property editor, for a new property or an existing one: name, type, value. */
function PropertyEditor({ entry, notePath, names, onDone }: { entry?: PropertyEntry; notePath: string; names: Set<string>; onDone: () => void }) {
  const setProperty = useStore((s) => s.setProperty);
  const renameProperty = useStore((s) => s.renameProperty);
  const [key, setKey] = useState(entry?.key ?? "");
  const [kind, setKind] = useState<PropertyValue["kind"]>(entry && Array.isArray(entry.value) ? "list" : "scalar");
  const [value, setValue] = useState(entry && !Array.isArray(entry.value) ? asText(entry.value) : "");
  const [items, setItems] = useState<string[]>(entry && Array.isArray(entry.value) ? entry.value.map(asText) : []);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const valueRef = useRef<HTMLInputElement>(null);
  const focusValue = useRef(false);
  const openedOnEntry = useRef(!!entry);

  // Editing an existing property starts at its value; a new one starts at its name.
  useEffect(() => {
    if (openedOnEntry.current) valueRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!focusValue.current) return;
    focusValue.current = false;
    valueRef.current?.focus();
  }, [kind]);

  // A typed but not yet chip-ified item still counts when the property is saved.
  const list = [...new Set([...items, ...(value.trim() ? [value.trim()] : [])])];

  const addItem = () => {
    const item = value.trim().replace(/,$/, "");
    setValue("");
    if (item && !items.includes(item)) setItems((current) => [...current, item]);
  };

  // Switching keeps the value: text becomes the first chip, chips become text.
  const switchKind = () => {
    focusValue.current = true;
    if (kind === "list") {
      const next = list;
      setKind("scalar");
      setItems([]);
      setValue(next.join(", "));
    } else {
      const next = value.trim();
      setKind("list");
      setValue("");
      if (next) setItems((current) => current.includes(next) ? current : [...current, next]);
    }
  };

  const submit = async () => {
    if (busy.current) return;
    const name = key.trim();
    const taken = new Set([...names].filter((existing) => existing !== entry?.key));
    const problem = propertyNameError(name, taken);
    if (problem) return setError(problem);
    const property: PropertyValue = kind === "list" ? { kind, value: list } : { kind, value };
    const original: PropertyValue | null = entry
      ? Array.isArray(entry.value)
        ? { kind: "list", value: entry.value.map(asText) }
        : { kind: "scalar", value: asText(entry.value) }
      : null;
    const changed = !original || JSON.stringify(property) !== JSON.stringify(original);
    busy.current = true;
    setSaving(true);
    try {
      if (entry) {
        if (name !== entry.key) await renameProperty(entry.key, name, notePath);
        if (changed) await setProperty(name, property, notePath, "update");
      } else {
        await setProperty(name, property, notePath, "create");
      }
      onDone();
    } catch (problem) {
      setError(String(problem));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <form
      className="py-0.5"
      onSubmit={(e) => { e.preventDefault(); void submit(); }}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget) || busy.current) return;
        if (!key.trim()) return onDone();
        // Leaving a barely started new property abandons it instead of saving an empty one.
        if (!entry && kind === "scalar" && !value.trim() && items.length === 0) return onDone();
        void submit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !saving) {
          e.preventDefault();
          e.stopPropagation();
          // Keep what was typed: a whole unsaved property is worse to lose than a surprising Esc.
          if (!key.trim() || (!entry && kind === "scalar" && !value.trim() && items.length === 0)) return onDone();
          void submit();
        }
      }}
    >
      <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
        <div className="flex shrink-0 items-center gap-0.5">
          <input
            autoFocus={!entry}
            value={key}
            placeholder="Name"
            aria-label="Name"
            aria-invalid={!!error}
            readOnly={saving}
            onFocus={(e) => { if (entry) e.currentTarget.select(); }}
            onChange={(e) => { setKey(e.currentTarget.value); setError(""); }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ":") {
                e.preventDefault();
                if (key.trim()) valueRef.current?.focus();
              }
            }}
            className={cn(propertyInputClass, "w-32 text-muted-foreground placeholder:text-muted-foreground/50", error && "ring-1 ring-destructive")}
          />
          <Tip label={kind === "list" ? "List property. Switch to text" : "Text property. Switch to list"}>
            <button
              type="button"
              aria-label={kind === "list" ? "Use a text property" : "Use a list property"}
              aria-pressed={kind === "list"}
              disabled={saving}
              onClick={switchKind}
              className={cn("rounded p-1.5 text-muted-foreground hover:bg-accent/50 hover:text-foreground", kind === "list" && "text-foreground")}
            >
              {kind === "list" ? <List className="size-4" /> : <Type className="size-4" />}
            </button>
          </Tip>
        </div>
        <div className="flex min-w-48 flex-1 flex-wrap items-center gap-1">
          {kind === "list" && items.map((item) => (
            <span key={item} className="inline-flex min-w-0 items-center gap-1 rounded-md bg-foreground/[0.06] px-2.5 py-1 text-[13px] font-medium text-muted-foreground">
              <span className="truncate">{item}</span>
              <button
                type="button"
                aria-label={`Remove ${item}`}
                onClick={() => setItems(items.filter((i) => i !== item))}
                className="shrink-0 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          <PropertyValueInput
            key="draft"
            notePath={notePath}
            ref={valueRef}
            value={value}
            placeholder={kind === "list" ? (items.length ? "Add another… (Enter to save)" : "Add an item… (Enter to save)") : "Value"}
            aria-label={kind === "list" ? "Add a list item" : "Value"}
            readOnly={saving}
            onValueChange={setValue}
            onKeyDown={(e) => {
              if (kind === "list") {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (value.trim()) addItem();
                  else void submit();
                } else if (e.key === "," && !value.includes("[")) {
                  e.preventDefault();
                  addItem();
                } else if (e.key === "Backspace" && !value && items.length) {
                  setItems(items.slice(0, -1));
                }
              } else if (e.key === "Enter") {
                e.preventDefault();
                void submit();
              }
            }}
            className={cn(propertyInputClass, "min-w-16 flex-1 placeholder:text-muted-foreground/50")}
          />
        </div>
      </div>
      {error && <p role="alert" className="mt-1 px-2 text-xs text-destructive">{error}</p>}
    </form>
  );
}

/** One property: its value, or the full editor once its name is chosen. */
function PropertyRow({ entry, notePath, names }: { entry: PropertyEntry; notePath: string; names: Set<string> }) {
  const removeProperty = useStore((s) => s.removeProperty);
  const [editing, setEditing] = useState(false);

  if (editing) {
    return <PropertyEditor entry={entry} notePath={notePath} names={names} onDone={() => setEditing(false)} />;
  }

  return (
    <div className="group flex items-start gap-3 py-0.5">
      {entry.raw || entry.editable ? (
        <Tip label={entry.key} side="left">
          <button
            type="button"
            aria-label={`Edit ${entry.key}`}
            onClick={() => setEditing(true)}
            className="h-8 w-32 shrink-0 truncate rounded px-2 text-left text-sm text-muted-foreground hover:bg-accent/50 hover:text-foreground"
          >
            {entry.key}
          </button>
        </Tip>
      ) : (
        <Tip label={entry.key} side="left"><span className="w-32 shrink-0 truncate px-2 pt-[7px] text-sm text-muted-foreground">
          {entry.key}
        </span></Tip>
      )}
      <div className="min-w-0 flex-1">
        {!entry.editable ? (
          <ReadOnlyValue entry={entry} />
        ) : Array.isArray(entry.value) ? (
          <ListValue entry={entry} notePath={notePath} />
        ) : (
          <ScalarValue entry={entry} notePath={notePath} />
        )}
      </div>
      <button
        aria-label={`Remove ${entry.key}`}
        onClick={() => removeProperty(entry.key, notePath)}
        className="mt-1.5 rounded p-0.5 text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

/** A quiet "Properties" subtitle after the tags. Expanded by default, remembered per note; edits only the lines it touches. Tags have their own UI, so they are left out. */
export function PropertiesPanel() {
  const paneNote = usePaneNote();
  const notePath = paneNote?.path;
  const properties = paneNote?.properties;
  const collapsed = useStore((s) => (notePath ? s.propertiesCollapsed[notePath] === true : false));
  const open = !collapsed;
  const toggle = useStore((s) => s.toggleProperties);
  const addRequested = useStore((s) => s.addPropertyPath);
  const setAddRequested = useStore((s) => s.setAddPropertyPath);
  const [adding, setAdding] = useState(false);

  useEffect(() => setAdding(false), [notePath]);

  // A board starts with them folded away, leaving the height to its columns.
  const board = !!paneNote && isBoardNote(paneNote);
  useLayoutEffect(() => {
    if (board && notePath && useStore.getState().propertiesCollapsed[notePath] === undefined) toggle(notePath);
  }, [board, notePath, toggle]);

  // "Add property" from the command palette opens the section with a fresh row.
  useEffect(() => {
    if (!notePath || addRequested !== notePath) return;
    setAddRequested(null);
    if (useStore.getState().propertiesCollapsed[notePath]) toggle(notePath);
    setAdding(true);
  }, [addRequested, notePath, setAddRequested, toggle]);

  if (!properties || !notePath) return null;
  const entries = properties.status === "ok" ? properties.entries.filter((e) => e.key.toLowerCase() !== "tags") : [];
  const names = new Set(properties.entries.map((entry) => entry.key));

  return (
    <div className="mt-5">
      <button
        onClick={() => notePath && toggle(notePath)}
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronRight className={cn("size-4 transition-transform duration-[120ms] ease-[var(--ease-ui)]", open && "rotate-90")} />
        Properties
        {entries.length > 0 && <span className="font-normal opacity-60">{entries.length}</span>}
      </button>

      {/* Same grid-rows trick as the sidebar folders, so the note below slides instead of jumping. */}
      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-[120ms] ease-[var(--ease-ui)]",
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
        {...({ inert: open ? undefined : "" } as object)}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="pt-2 pl-1 text-sm">
            {properties.status === "invalid" ? (
              <div>
                <p className="mb-1 text-xs text-destructive">Couldn't parse properties. They are shown as written and left untouched. Fix them in raw markdown.</p>
                <pre className="overflow-x-auto rounded bg-muted p-2 text-xs">{properties.yaml}</pre>
              </div>
            ) : (
              <>
                {entries.map((entry) => (
                  <PropertyRow key={JSON.stringify([notePath, entry.key])} entry={entry} notePath={notePath} names={names} />
                ))}
                {adding ? (
                  <PropertyEditor key={notePath} notePath={notePath} names={names} onDone={() => setAdding(false)} />
                ) : (
                  <button
                    onClick={() => setAdding(true)}
                    className="mt-0.5 flex items-center gap-1.5 rounded px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <Plus className="size-4" /> Add property
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
