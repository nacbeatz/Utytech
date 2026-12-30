import type { ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { cn } from "@/components/ui.tsx";

/** A phone shows the short name. */
export const Name = ({ short, full }: { short: string; full?: string }) => full && full !== short ? <><span className="sm:hidden">{short}</span><span className="hidden sm:inline">{full}</span></> : <>{short}</>;

const ITEM = "flex min-h-11 cursor-pointer items-center gap-2 rounded px-2 text-sm outline-none data-[highlighted]:bg-raised";
const Tick = () => <span className="grid size-4 shrink-0 place-items-center"><DropdownMenu.ItemIndicator><Check aria-hidden className="size-4 text-accent" /></DropdownMenu.ItemIndicator></span>;
const Open = ({ label, short, full, on }: { label: string; short: string; full: string; on: boolean }) => <DropdownMenu.Trigger aria-label={`${label}: ${full}`} className={cn("flex min-h-11 items-center gap-1 rounded-md border bg-card/95 px-2 text-sm font-medium hover:bg-raised sm:px-3", on && "border-accent text-accent")}><Name short={short} full={full} /><ChevronDown aria-hidden className="size-4" /></DropdownMenu.Trigger>;
const Entries = ({ label, align, children }: { label: string; align: "start" | "end"; children: ReactNode }) => <DropdownMenu.Portal><DropdownMenu.Content align={align} sideOffset={4} collisionPadding={8} aria-label={label} className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-40 overflow-y-auto rounded-md border bg-card p-1 text-text shadow-lg">{children}</DropdownMenu.Content></DropdownMenu.Portal>;

/** A dropdown list in the corner of the picture. It stays open, so several entries can be ticked. Nothing ticked means all. */
export function Choose<T extends string | number>({ label, all, many, options, chosen, onChange }: { label: string; all: string; many: string; options: { value: T; text: string; short?: string }[]; chosen: T[]; onChange: (v: T[]) => void }) {
  const one = chosen.length === 1 ? options.find((o) => o.value === chosen[0]) : null, text = one ? one.text : chosen.length ? `${chosen.length} ${many}` : all;
  const item = (key: string, name: string, on: boolean, change: () => void) => <DropdownMenu.CheckboxItem key={key} checked={on} onCheckedChange={change} onSelect={(e) => e.preventDefault()} className={ITEM}><Tick />{name}</DropdownMenu.CheckboxItem>;
  return <DropdownMenu.Root modal={false}><Open label={label} short={one?.short ?? text} full={text} on={chosen.length > 0} /><Entries label={label} align="end">
    {item("all", all, !chosen.length, () => onChange([]))}{options.map((o) => { const on = chosen.includes(o.value); return item(String(o.value), o.text, on, () => onChange(on ? chosen.filter((v) => v !== o.value) : [...chosen, o.value])); })}
  </Entries></DropdownMenu.Root>;
}

/** A dropdown list with one choice. It closes once something is chosen. */
export function ChooseOne({ label, options, chosen, onChange, align = "end" }: { label: string; options: { value: string; text: string; short?: string; count: string }[]; chosen: string; onChange: (v: string) => void; align?: "start" | "end" }) {
  const one = options.find((o) => o.value === chosen) ?? options[0]!;
  return <DropdownMenu.Root modal={false}><Open label={label} short={one.short ?? one.text} full={one.text} on={one.value !== "all"} /><Entries label={label} align={align}><DropdownMenu.RadioGroup value={one.value} onValueChange={onChange}>
    {options.map((o) => <DropdownMenu.RadioItem key={o.value} value={o.value} className={ITEM}><Tick />{o.text}<span className="ml-auto pl-3 tabular-nums text-muted">{o.count}</span></DropdownMenu.RadioItem>)}
  </DropdownMenu.RadioGroup></Entries></DropdownMenu.Root>;
}
