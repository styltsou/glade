import autumn from "../../../docs/glade-autumn.webp";

// The sample pictures: one of each shape that matters, most with their size written on them.
const blob = (data: string, type: string) => URL.createObjectURL(new Blob([data], { type }));
function scene(name: string, w: number, h: number, [sky, low, far, near]: string[]) {
  const u = Math.min(w, h);
  const y = (f: number) => Math.round(h * f);
  return blob(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset="1" stop-color="${low}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#s)"/><circle cx="${w * 0.76}" cy="${y(0.3)}" r="${u * 0.1}" fill="#fff" opacity=".85"/><path d="M0 ${y(0.68)}L${w * 0.24} ${y(0.44)}L${w * 0.44} ${y(0.64)}L${w * 0.66} ${y(0.4)}L${w} ${y(0.7)}V${h}H0Z" fill="${far}"/><path d="M0 ${y(0.82)}Q${w * 0.3} ${y(0.66)} ${w * 0.55} ${y(0.8)}T${w} ${y(0.76)}V${h}H0Z" fill="${near}"/><text x="${u * 0.06}" y="${u * 0.14}" font-family="sans-serif" font-weight="600" font-size="${u * 0.085}" fill="#fff">${name}  ${w} × ${h}</text></svg>`, "image/svg+xml");
}
const FILES: Record<string, string> = {
  "autumn.webp": autumn,
  "lake.png": scene("lake", 1600, 900, ["#3b82c4", "#bfe0ef", "#4b7a8c", "#274e5e"]),
  "dunes.png": scene("dunes", 1200, 800, ["#d97746", "#f8d9a8", "#c28a4e", "#8a5a33"]),
  "pond.png": scene("pond", 1000, 1000, ["#2b6f8f", "#d5e8dc", "#5b8f7a", "#2f5f52"]),
  "garden.png": scene("garden", 800, 1000, ["#7c9c3d", "#eef0bd", "#6f8f45", "#40602c"]),
  "tower.png": scene("tower", 900, 2000, ["#5b4b9a", "#e3b4c8", "#7a5d92", "#40305c"]),
  "panorama.png": scene("panorama", 2400, 420, ["#2f7d6d", "#c9ead9", "#4f8f78", "#245b4c"]),
  "icon.png": blob(`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><rect x="3" y="3" width="42" height="42" rx="11" fill="#2f9e6e"/><path d="M14 30c0-10 8-16 21-16 0 13-7 21-16 21-3 0-5-2-5-5Zm0 6c3-7 8-11 14-14" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>`, "image/svg+xml"),
  "logo.png": blob(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="300" viewBox="0 0 640 300"><circle cx="170" cy="150" r="92" fill="#2f9e6e"/><circle cx="320" cy="150" r="92" fill="#e0a02f" opacity=".85"/><circle cx="470" cy="150" r="92" fill="#d05a4b" opacity=".85"/></svg>`, "image/svg+xml"),
  "screenshot.png": blob(`<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900" viewBox="0 0 1440 900"><rect width="1440" height="900" fill="#fff"/><g fill="#d9dce1"><rect x="330" y="120" width="520" height="44" rx="8"/><rect x="330" y="210" width="900" height="22" rx="6"/><rect x="330" y="256" width="840" height="22" rx="6"/><rect x="330" y="302" width="880" height="22" rx="6"/><rect x="330" y="400" width="420" height="280" rx="14"/><rect x="790" y="400" width="420" height="280" rx="14"/></g><g fill="#eceef1"><rect x="60" y="120" width="190" height="22" rx="6"/><rect x="60" y="166" width="150" height="22" rx="6"/><rect x="60" y="212" width="170" height="22" rx="6"/></g></svg>`, "image/svg+xml"),
};

/** In the samples, but their file isn't there. */
const AWAY = ["moved.png", "renamed.png", "on-its-way.png"];
AWAY.forEach((name) => { FILES[name] = FILES["dunes.png"]; });
const gone = new Set(AWAY);

/** Put a picture's file back, or take it away. */
export function setThere(name: string, there: boolean) {
  if (there) gone.delete(name);
  else gone.add(name);
}

/** Save a pasted picture under a new name. */
export function addPicture(data: BlobPart): string {
  const name = `pasted-${Object.keys(FILES).length}.png`;
  FILES[name] = URL.createObjectURL(new Blob([data], { type: "image/png" }));
  return name;
}

const SCHEME = "glade-img://localhost/";
/** Where the app looks for a file, as on the desktop. */
export const addressOf = (path: string) => SCHEME + encodeURIComponent(path);

/** Only the desktop app can load those addresses. Here each gets its sample beside it, which the browser prefers. */
function serve(picture: HTMLImageElement) {
  const src = picture.getAttribute("src") ?? "";
  if (!src.startsWith(SCHEME)) return picture.removeAttribute("srcset");
  const [path, query] = src.slice(SCHEME.length).split("?");
  const name = (new URLSearchParams(query).get("embed") ?? decodeURIComponent(path)).split("/").pop()!;
  if (FILES[name] && !gone.has(name)) picture.srcset = FILES[name];
  else picture.removeAttribute("srcset");
}
export function servePictures(): () => void {
  gone.clear();
  AWAY.forEach((name) => gone.add(name));
  const observer = new MutationObserver((changes) => changes.forEach(({ target, addedNodes }) => {
    if (target instanceof HTMLImageElement) serve(target);
    addedNodes.forEach((node) => {
      if (node instanceof HTMLImageElement) serve(node);
      else if (node instanceof Element) node.querySelectorAll("img").forEach(serve);
    });
  }));
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  return () => observer.disconnect();
}
