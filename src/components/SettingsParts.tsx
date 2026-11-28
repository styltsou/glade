import type { ReactNode } from "react";

/** A titled group of settings rows. */
export function Section({ heading, action, children }: { heading: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={heading}>
      <div className="flex items-center justify-between pt-4 pb-1">
        <h3 className="text-xs font-medium text-muted-foreground">{heading}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One setting: label and optional hint on the left, its control on the right. */
export function Row({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-4 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="text-[14px]">{label}</div>
        {hint && <div className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{hint}</div>}
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  );
}
