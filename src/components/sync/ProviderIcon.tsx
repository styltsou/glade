import type { ReactElement } from "react";
import type { SyncProviderId } from "@/types";
import { cn } from "@/lib/utils";

/** Each service's own mark, in its own colours. */
const MARKS: Record<SyncProviderId, ReactElement<{ className?: string }>> = {
  google_drive: (
    <svg viewBox="0 -4.65 87.3 87.3">
      <path fill="#0066da" d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3L27.5 53H0c0 1.55.4 3.1 1.2 4.5Z" />
      <path fill="#00ac47" d="M43.65 25 29.9 1.2c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44A9.06 9.06 0 0 0 0 53h27.5Z" />
      <path fill="#ea4335" d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H59.8l5.85 11.5Z" />
      <path fill="#00832d" d="M43.65 25 57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2Z" />
      <path fill="#2684fc" d="M59.8 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2Z" />
      <path fill="#ffba00" d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25 59.8 53h27.45c0-1.55-.4-3.1-1.2-4.5Z" />
    </svg>
  ),
  dropbox: (
    <svg viewBox="0 -3.6 43.2 43.2" fill="#0061ff">
      <path d="M10.8 0 0 6.9l10.8 6.9 10.8-6.9ZM32.4 0 21.6 6.9l10.8 6.9 10.8-6.9ZM0 20.7l10.8 6.9 10.8-6.9-10.8-6.9ZM32.4 13.8l-10.8 6.9 10.8 6.9 10.8-6.9ZM10.8 29.9l10.8 6.9 10.8-6.9L21.6 23Z" />
    </svg>
  ),
};

export function ProviderIcon({ provider, className }: { provider: SyncProviderId; className?: string }) {
  return <span aria-hidden className={cn("inline-flex size-4 shrink-0 *:size-full", className)}>{MARKS[provider]}</span>;
}
