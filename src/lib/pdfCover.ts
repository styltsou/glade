import { invoke } from "@tauri-apps/api/core";

/**
 * Pictures of the top of PDFs' first pages, for their cards. One is drawn once,
 * a few at a time, and kept on disk and for the app run under the file's
 * timestamp: another timestamp means the file changed and is drawn again.
 */

/** Drawing one reads the whole file, so a very large one goes without. */
const MAX_BYTES = 50 * 1024 * 1024;
const AT_ONCE = 2;
const LIMIT = 150;

type Cover = { stamp: string; url: string | null };
const covers = new Map<string, Cover>();

type Job = { key: string; stamp: string; path: string; waiting: Set<(url: string | null) => void> };
/** Every request not answered yet. */
const jobs = new Set<Job>();
/** Those that have to be drawn, in the order asked for. */
const queue: Job[] = [];
let drawing = 0;

/** The picture's address, null when the PDF has none, undefined when it isn't drawn yet. */
export function knownCover(key: string, stamp: string): string | null | undefined {
  const cover = covers.get(key);
  if (!cover || cover.stamp !== stamp) return undefined;
  // Most recently used last, so the oldest is the first to go.
  covers.delete(key);
  covers.set(key, cover);
  return cover.url;
}

function remember(key: string, cover: Cover) {
  const drop = (old: Cover | undefined) => old?.url && URL.revokeObjectURL(old.url);
  drop(covers.get(key));
  covers.delete(key);
  covers.set(key, cover);
  while (covers.size > LIMIT) {
    const [oldest, old] = covers.entries().next().value!;
    covers.delete(oldest);
    drop(old);
  }
}

function finish(job: Job, picture: Blob | null) {
  jobs.delete(job);
  const url = picture && URL.createObjectURL(picture);
  remember(job.key, { stamp: job.stamp, url });
  job.waiting.forEach((done) => done(url));
}

/** Drawn before, perhaps in an earlier run. Looked up at once: it doesn't wait behind those being drawn. */
async function saved({ path, stamp }: Job): Promise<Blob | null> {
  try {
    const bytes = await invoke<ArrayBuffer>("pdf_cover", { path, stamp });
    return bytes.byteLength ? new Blob([bytes], { type: "image/jpeg" }) : null;
  } catch {
    return null;
  }
}

async function save({ path, stamp }: Job, picture: Blob) {
  await invoke("save_pdf_cover", new Uint8Array(await picture.arrayBuffer()), {
    headers: { "x-path": encodeURIComponent(path), "x-stamp": encodeURIComponent(stamp) },
  });
}

async function draw(job: Job): Promise<Blob | null> {
  try {
    // The engine is large; it loads with the first PDF that has to be drawn, and starts while the file is read.
    const engine = import("@/lib/pdfEngine").then((module) => (module.pdfEngine().warmup(), module));
    const [{ drawFirstPage }, bytes] = await Promise.all([engine, invoke<ArrayBuffer>("read_pdf", { path: job.path, maxBytes: MAX_BYTES })]);
    const picture = await drawFirstPage(new Uint8Array(bytes));
    void save(job, picture).catch(() => {});
    return picture;
  } catch {
    // Too large, locked or damaged.
    return null;
  }
}

function next() {
  while (drawing < AT_ONCE && queue.length) {
    const job = queue.shift()!;
    drawing++;
    void draw(job).then((picture) => {
      drawing--;
      finish(job, picture);
      next();
    });
  }
}

async function start(job: Job) {
  const picture = await saved(job);
  if (picture) finish(job, picture);
  else if (job.waiting.size) {
    queue.push(job);
    next();
  } else jobs.delete(job);
}

/** Ask for a PDF's picture. The returned function takes the request back, if drawing hasn't started. */
export function requestCover(path: string, key: string, stamp: string, done: (url: string | null) => void): () => void {
  let job = [...jobs].find((j) => j.key === key && j.stamp === stamp);
  if (!job) {
    jobs.add((job = { key, stamp, path, waiting: new Set() }));
    void start(job);
  }
  const mine = job;
  mine.waiting.add(done);
  return () => {
    mine.waiting.delete(done);
    const at = queue.indexOf(mine);
    if (at < 0 || mine.waiting.size) return;
    queue.splice(at, 1);
    jobs.delete(mine);
  };
}
