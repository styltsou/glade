import type { ReactNode } from "react";

/**
 * A titled group of settings: plain rows, kept apart by space alone. A note about the whole group goes
 * in `description`, under the title.
 */
export function Section({ heading, description, children }: { heading: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={heading}>
      <h3 className="text-[14px] leading-6 font-semibold">{heading}</h3>
      {description && <p className="mt-0.5 mb-2 max-w-[68ch] text-[12px] leading-[1.5] text-muted-foreground">{description}</p>}
      {children}
    </section>
  );
}

/** One setting: label and optional hint on the left, its control on the right. */
export function Row({ icon, label, hint, children }: { icon?: ReactNode; label: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-8 py-2">
      {icon && <div className="-mr-5 flex shrink-0">{icon}</div>}
      <div className="min-w-0 flex-1">
        <div className="text-[14px] leading-5">{label}</div>
        {hint && <div className="mt-0.5 max-w-[60ch] text-[12px] leading-[1.5] text-muted-foreground">{hint}</div>}
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  );
}
