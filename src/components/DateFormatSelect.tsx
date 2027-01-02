import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Day } from "@/lib/calendarDates";
import { DATE_FORMATS, formatExample } from "@/lib/dailyNotes";
import { cn } from "@/lib/utils";

/** The formats a daily note's name can have, each as it would name `day`. */
export function DateFormatSelect({ value, day, onChange, size, className, ...trigger }: {
  value: string;
  day: Day;
  onChange: (format: string) => void;
  size?: "sm" | "default";
  className?: string;
  id?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const example = formatExample(value, day);
  const listed = DATE_FORMATS.some(({ formats }) => formats.includes(value));
  return (
    // "" shows the placeholder: a format that can't be used isn't one of the choices.
    <Select value={example === null ? "" : value} onValueChange={onChange}>
      <SelectTrigger size={size} className={cn("min-w-0", className)} {...trigger}>
        <SelectValue placeholder="Choose a format"><span className="truncate">{example}</span></SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="end" collisionPadding={8}>
        {example !== null && !listed && <>
          <FormatItem format={value} example={example} />
          <SelectSeparator className="mx-1 bg-foreground/10" />
        </>}
        {DATE_FORMATS.map(({ label, formats }) => (
          <SelectGroup key={label}>
            <SelectLabel>{label}</SelectLabel>
            {formats.map((format) => <FormatItem key={format} format={format} example={formatExample(format, day)!} />)}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

/** What it makes, then how it is written: 02-01-2027 could be two days. */
const FormatItem = ({ format, example }: { format: string; example: string }) => (
  <SelectItem value={format} className="[&>span:last-child]:w-full">
    <span className="min-w-0 flex-1 truncate">{example}</span>
    <span className="shrink-0 pl-4 text-xs text-muted-foreground">{format}</span>
  </SelectItem>
);
