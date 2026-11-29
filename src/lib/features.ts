/**
 * AI assistance isn't released yet. It is on in development builds and in
 * builds made with `VITE_GLADE_AI=1`; release builds leave it out of the UI.
 */
export const AI_ENABLED = import.meta.env.DEV || import.meta.env.VITE_GLADE_AI === "1";
