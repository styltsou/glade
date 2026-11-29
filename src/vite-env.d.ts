/// <reference types="vite/client" />

declare module "graphology-layout-forceatlas2/iterate.js" {
  /** One ForceAtlas2 step over the flat node/edge matrices, in place. */
  export default function iterate(settings: Record<string, unknown>, nodes: Float32Array, edges: Float32Array): void;
}

interface ImportMetaEnv {
  /** "1" shows AI assistance in a production build. */
  readonly VITE_GLADE_AI?: string;
}
