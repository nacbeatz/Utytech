import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { AlertTriangle, ChevronDown, X } from "lucide-react";
import { Dialog as D } from "radix-ui";
import { useId, type ComponentProps, type ReactNode } from "react";
import { twMerge } from "tailwind-merge";
import { messageOf } from "@/services/api.ts";
import { num, pages } from "@/services/format.ts";

export const cn = (...c: ClassValue[]) => twMerge(clsx(c));

const button = cva("inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0", {
  variants: { variant: { primary: "bg-accent text-on-accent hover:bg-accent-strong", outline: "border bg-card text-text hover:bg-raised", ghost: "text-accent hover:bg-raised", danger: "border border-bad text-bad-text hover:bg-bad/15" }, size: { md: "", sm: "min-h-9 px-3" } },
  defaultVariants: { variant: "outline", size: "md" },
});
export const buttonClass = button;
export const Button = ({ variant, size, className, type = "button", ...p }: ComponentProps<"button"> & VariantProps<typeof button>) => <button type={type} className={cn(button({ variant, size }), className)} {...p} />;

export const Card = ({ className, ...p }: ComponentProps<"section">) => <section className={cn("min-w-0 rounded-lg border bg-card p-4 sm:p-5", className)} {...p} />;
export const CardTitle = ({ children, action }: { children: ReactNode; action?: ReactNode }) => <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">{children}</h2>{action}</div>;

const tones = { neutral: "border-line text-muted", accent: "border-accent/50 text-accent", ok: "border-ok/50 text-ok-text", warn: "border-warn/60 text-warn-text", bad: "border-bad/60 text-bad-text" };
export const Badge = ({ tone = "neutral", className, ...p }: ComponentProps<"span"> & { tone?: keyof typeof tones }) => <span className={cn("inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-medium", tones[tone], className)} {...p} />;
export const StatusBadge = ({ status }: { status: string }) => {
  const map: Record<string, [keyof typeof tones, string]> = {
    verified: ["ok", "Verified"], needs_review: ["warn", "Not yet verified"], interpreted: ["accent", "Interpreted"], approved: ["ok", "Approved"], pending: ["warn", "Awaiting approval"], rejected: ["bad", "Rejected"], draft: ["warn", "Draft"],
    open: ["warn", "Open"], in_progress: ["accent", "In progress"], resolved: ["ok", "Resolved"], completed: ["ok", "Completed"], committed: ["ok", "Committed"], validated: ["accent", "Ready to review"], uploaded: ["neutral", "Uploaded"], committing: ["accent", "Committing"], reverted: ["neutral", "Reverted"],
    create: ["ok", "New"], update: ["accent", "Adds details"], unchanged: ["neutral", "Unchanged"], conflict: ["bad", "Conflict"], skip: ["neutral", "Skipped"],
  };
  const [tone, text] = map[status] ?? ["neutral", status];
  return <Badge tone={tone}>{text}</Badge>;
};
export const Notice = ({ tone = "warn", children, className }: { tone?: "warn" | "bad" | "accent"; children: ReactNode; className?: string }) => (
  <div role={tone === "bad" ? "alert" : "note"} className={cn("flex gap-3 rounded-md border-l-4 bg-raised p-3 text-sm", { warn: "border-warn", bad: "border-bad", accent: "border-accent" }[tone], className)}><AlertTriangle aria-hidden className={cn("mt-0.5 size-4 shrink-0", { warn: "text-warn-text", bad: "text-bad-text", accent: "text-accent" }[tone])} /><div className="min-w-0">{children}</div></div>
);
export const ErrorNote = ({ error }: { error: unknown }) => error ? <Notice tone="bad">{messageOf(error)}</Notice> : null;
export const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-md border border-dashed p-4 text-sm text-muted">{children}</p>;
export const Loading = () => <p role="status" className="p-4 text-sm text-muted">Loading…</p>;

const control = "min-h-11 w-full min-w-0 rounded-md border bg-bg px-3 text-text placeholder:text-muted";
export const Input = ({ className, ...p }: ComponentProps<"input">) => <input className={cn(control, className)} {...p} />;
export const Textarea = ({ className, ...p }: ComponentProps<"textarea">) => <textarea rows={3} className={cn(control, "py-2", className)} {...p} />;
export const Select = ({ className, children, ...p }: ComponentProps<"select">) => <select className={cn(control, className)} {...p}>{children}</select>;
export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return <label className="block text-sm"><span className="mb-1 block font-medium">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}{error && <span id={id} role="alert" className="mt-1 block text-xs text-bad-text">{error}</span>}</label>;
}

/** Side drawer on wide screens, full sheet on phones. */
export function Drawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  return (
    <D.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/60" />
        <D.Content aria-describedby={undefined} className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l bg-card sm:max-w-xl">
          <header className="flex items-start justify-between gap-3 border-b p-4"><D.Title className="min-w-0 text-lg font-semibold">{title}</D.Title><D.Close className="-m-1 grid size-11 shrink-0 place-items-center rounded-md hover:bg-raised" aria-label="Close"><X className="size-5" /></D.Close></header>
          <div className="flex-1 space-y-5 overflow-y-auto p-4">{children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
/** Small centred window for one decision. */
export function Dialog({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  return (
    <D.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-[60] bg-black/60" />
        <D.Content aria-describedby={undefined} className={cn("fixed left-1/2 top-1/2 z-[70] max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-lg border bg-card p-5", wide && "max-w-2xl")}><D.Title className="break-words text-lg font-semibold">{title}</D.Title>{children}</D.Content>
      </D.Portal>
    </D.Root>
  );
}
/** Opens a `More` section by id and puts the cursor in its first field. */
export const openSection = (id: string, until = Date.now() + 3000) => {
  const d = document.getElementById(id) as HTMLDetailsElement | null;
  // The section may be on a tab that is still being drawn.
  if (!d) { if (Date.now() < until) setTimeout(() => openSection(id, until), 50); return; }
  d.open = true; d.scrollIntoView({ block: "start" }); d.querySelector<HTMLElement>("input, select, textarea")?.focus({ preventScroll: true });
};
export const EditButton = ({ what, onClick }: { what: string; onClick: () => void }) => <Button size="sm" aria-label={`Edit ${what}`} onClick={onClick}>Edit</Button>;
export const More = ({ id, title, children, open }: { id?: string; title: ReactNode; children: ReactNode; open?: boolean }) => (
  <details id={id} open={open} className="group scroll-mt-20 rounded-md border"><summary className="flex min-h-11 list-none items-center justify-between gap-2 px-3 text-sm font-medium [&::-webkit-details-marker]:hidden">{title}<ChevronDown aria-hidden className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" /></summary><div className="border-t p-3">{children}</div></details>
);
export function Pager({ page, limit, total, onPage }: { page: number; limit: number; total: number; onPage: (p: number) => void }) {
  const last = pages(total, limit);
  if (last === 1) return null;
  return <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-2 text-sm"><Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button><span className="text-center text-muted">Page {num(page)} of {num(last)}</span><Button size="sm" disabled={page >= last} onClick={() => onPage(page + 1)}>Next</Button></nav>;
}
export const PageTitle = ({ children, sub }: { children: ReactNode; sub?: ReactNode }) => <div className="mb-5"><h1 className="text-2xl font-semibold tracking-tight">{children}</h1>{sub && <p className="mt-1 text-sm text-muted">{sub}</p>}</div>;
