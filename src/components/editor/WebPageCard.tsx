import { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Globe, Loader2 } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useStore } from "@/store";
import { webAddress } from "@/lib/autolink";
import { sendWebPage } from "@/lib/pasteWebPage";
import type { SaveProgress } from "@/lib/saveWebPage";
import type { PageLink, WebPage } from "@/lib/webPage";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";

/** --ease-ui */
const EASE = [0.23, 1, 0.32, 1] as const;

const host = (url: string) => new URL(url).host.replace(/^www\./, "");

/**
 * The offer to save the web page whose link is in the note, how far that is, and what else to
 * save. It is below the link, but above the article once that has taken the link's place,
 * and above a note that is still empty.
 */
export function WebPageCard({ path, place }: { path: string; place: "above" | "below" }) {
  const run = useStore((s) => s.webPages[path]);
  const drop = useStore((s) => s.dropWebPage);
  const read = useStore((s) => s.readWebPage);
  const accept = useStore((s) => s.acceptWebPage);
  if (!run) return null;
  const { stage, url, link } = run;
  const above = stage.name === "address" || (stage.name === "saving" && stage.progress?.step === "saving" && stage.progress.done > 0);
  if (above !== (place === "above")) return null;
  const keep = (label = "Keep link") => <Button size="sm" variant="ghost" onClick={() => drop(path)}>{label}</Button>;

  return (
    <div role="group" aria-label="Save web page" className={`${above ? "mb-6" : "mt-4"} overflow-clip rounded-lg border bg-[color-mix(in_srgb,hsl(var(--muted))_30%,hsl(var(--background)))] text-sm`}>
      {stage.name === "address" && <Address path={path} url={url} error={stage.error} />}
      {stage.name === "offer" && (
        <Row text="Save this page as a note?">
          {keep()}
          <Button size="sm" onClick={() => void accept(path)}>Save page</Button>
        </Row>
      )}
      {stage.name === "reading" && <Row busy text={`Reading ${host(url)}`}>{keep()}</Row>}
      {stage.name === "failed" && (
        <Row error text={stage.error}>
          {keep()}
          <Button size="sm" variant="outline" onClick={() => void read(path, url, link)}>Try again</Button>
        </Row>
      )}
      {stage.name === "linked" && <Linked path={path} page={stage.page} keep={keep()} />}
      {stage.name === "saving" && <Row busy text={progressText(stage.progress)}>{keep("Stop")}</Row>}
    </div>
  );
}

function Row({ busy, error, text, children }: { busy?: boolean; error?: boolean; text: string; children: React.ReactNode }) {
  const Icon = busy ? Loader2 : Globe;
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 p-2 pl-3">
      <p role={error ? "alert" : "status"} className="flex min-w-48 flex-1 items-start gap-2.5 py-1 tabular-nums">
        <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 text-muted-foreground ${busy ? "animate-spin motion-reduce:animate-none" : ""}`} />
        <span className="min-w-0 break-words">{text}</span>
      </p>
      <div className="flex shrink-0 gap-1">{children}</div>
    </div>
  );
}

function progressText(progress: SaveProgress | null): string {
  if (!progress || progress.total === 1) return "Saving the page and its images";
  if (progress.step === "reading") return `Reading linked pages: ${progress.done} of ${progress.total}`;
  return `Saving page ${progress.done + 1} of ${progress.total}, with its images`;
}

function Address({ path, url, error }: { path: string; url: string; error?: string }) {
  const drop = useStore((s) => s.dropWebPage);
  const read = useStore((s) => s.readWebPage);
  const [value, setValue] = useState(url);
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();
  // Once the command palette it came from has given the keyboard back.
  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus());
    return () => clearTimeout(timer);
  }, []);
  const address = webAddress(value.trim(), { typedAsLink: true });
  const valid = !!address && /^https?:/i.test(address);

  return (
    <form
      className="flex flex-col gap-1.5 p-2 pl-3"
      onSubmit={(e) => {
        e.preventDefault();
        // No editor to put the link in (raw Markdown is showing): the note stays empty meanwhile.
        if (valid && !sendWebPage(path, address)) void read(path, address, "");
      }}
    >
      <div className="flex items-center gap-1">
        <Globe aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <Input
          ref={input}
          aria-label="Web address"
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
          className="mr-1 ml-1.5 h-8 flex-1"
          placeholder="Web address"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") drop(path);
          }}
        />
        <Button type="button" size="sm" variant="ghost" onClick={() => drop(path)}>Cancel</Button>
        <Button type="submit" size="sm" disabled={!valid}>Save page</Button>
      </div>
      {error && <p id={errorId} role="alert" className="pb-1 pl-6.5 text-destructive">{error}</p>}
    </form>
  );
}

/** The page links to others on its site: save some of those too? */
function Linked({ path, page, keep }: { path: string; page: WebPage; keep: React.ReactNode }) {
  const save = useStore((s) => s.saveWebPage);
  const reduceMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { article, nearby } = page.linked;
  const all = [...article, ...nearby];
  const chosen = all.filter((link) => picked.has(link.url));
  const everything = chosen.length === all.length;

  return (
    <>
      {/* The list has its full height, so the buttons stay in view while it is scrolled past:
          at the very top, over the padding of the note's scroll area (py-8). */}
      <div className={`sticky -top-8 z-10 bg-inherit ${open ? "border-b" : ""}`}>
        <Row text={`Also save linked pages? There ${all.length === 1 ? "is 1" : `are ${all.length}`} on ${host(page.url)}.`}>
          {keep}
          {!open && <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Choose pages</Button>}
          <Button size="sm" variant={open ? "outline" : "default"} onClick={() => void save(path, [])}>Only this page</Button>
          {open && (
            <Button size="sm" disabled={!chosen.length} onClick={() => void save(path, chosen)}>
              {chosen.length ? `Save ${chosen.length + 1} pages` : "Save pages"}
            </Button>
          )}
        </Row>
      </div>
      {open && (
        <motion.div
          initial={{ height: reduceMotion ? "auto" : 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          transition={{ duration: 0.2, ease: EASE }}
          className="overflow-hidden"
        >
          <div className="p-1">
            <label className="flex items-center gap-2.5 px-2 py-1.5 font-medium">
              <Checkbox
                checked={everything ? true : chosen.length ? "indeterminate" : false}
                onCheckedChange={() => setPicked(new Set(everything ? [] : all.map((link) => link.url)))}
              />
              Select all
            </label>
            <LinkGroup heading={nearby.length ? "In the article" : null} links={article} picked={picked} onPick={setPicked} />
            <LinkGroup heading={article.length ? "In the site's menus" : null} links={nearby} picked={picked} onPick={setPicked} />
          </div>
        </motion.div>
      )}
    </>
  );
}

function LinkGroup({ heading, links, picked, onPick }: {
  heading: string | null;
  links: PageLink[];
  picked: Set<string>;
  onPick: Dispatch<SetStateAction<Set<string>>>;
}) {
  const id = useId();
  if (!links.length) return null;
  const toggle = (url: string) =>
    onPick((before) => {
      const next = new Set(before);
      if (!next.delete(url)) next.add(url);
      return next;
    });
  return (
    <div role="group" aria-labelledby={heading ? id : undefined}>
      {heading && <p id={id} className="px-2 pt-2 pb-1 text-xs text-muted-foreground">{heading}</p>}
      {links.map((link) => {
        const { pathname, search } = new URL(link.url);
        return (
          <label key={link.url} className="flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-foreground/[0.06]">
            <Checkbox checked={picked.has(link.url)} onCheckedChange={() => toggle(link.url)} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{link.text}</span>
              <span className="truncate text-xs text-muted-foreground">{pathname + search}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}
