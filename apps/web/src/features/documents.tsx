import { useState } from "react";
import { FileText } from "lucide-react";
import { DOCUMENT_TYPES } from "@utilitytech/shared/types";
import { api, patch, type Doc, type Page } from "@/services/api.ts";
import { date } from "@/services/format.ts";
import { useAct, useCan, useGet } from "@/hooks/index.ts";
import { cn, Button, Card, Empty, ErrorNote, Field, Input, Loading, More, PageTitle, Pager, Select, StatusBadge } from "@/components/ui.tsx";

export function DocumentList({ docs }: { docs?: Doc[] }) {
  const can = useCan(), review = useAct(({ id, approvalStatus }: { id: string; approvalStatus: string }) => patch(`/documents/${id}/review`, { approvalStatus }));
  if (!docs) return <Loading />;
  if (!docs.length) return <Empty>No documents here yet.</Empty>;
  return <><ErrorNote error={review.error} /><ul className="divide-y">{docs.map((d) => <li key={d._id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><div className="flex min-w-0 flex-1 basis-60 gap-3"><FileText aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" /><div className="min-w-0"><a href={`/api/documents/${d._id}/file`} target="_blank" rel="noreferrer" className="break-words font-medium text-accent hover:underline">{d.title}</a><p className="text-muted">{[d.type, d.drawingNumber && `Drawing ${d.drawingNumber}`, d.revision ? `Revision ${d.revision}` : "No revision recorded", `${d.uploadedByName}, ${date(d.createdAt)}`].filter(Boolean).join(" · ")}</p></div></div>
    <div className="flex flex-wrap items-center gap-2"><StatusBadge status={d.approvalStatus} />{can("technical:approve") && d.approvalStatus === "pending" && <><Button size="sm" onClick={() => review.mutate({ id: d._id, approvalStatus: "approved" })}>Approve</Button><Button size="sm" variant="danger" onClick={() => review.mutate({ id: d._id, approvalStatus: "rejected" })}>Reject</Button></>}</div></li>)}</ul></>;
}
export function UploadDocument({ equipmentId }: { equipmentId?: string }) {
  const [key, setKey] = useState(0), up = useAct((f: FormData) => api("/documents", { method: "POST", body: f }), () => setKey(key + 1));
  return <More title="Upload a document"><form key={key} className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); f.set("equipmentIds", JSON.stringify(equipmentId ? [equipmentId] : [])); up.mutate(f); }}>
    <Field label="File" hint="PDF, image or Excel, up to 25 MB"><Input name="file" type="file" required accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx" className="py-2" /></Field><Field label="Title"><Input name="title" required maxLength={200} /></Field><Field label="Type"><Select name="type">{DOCUMENT_TYPES.map((t) => <option key={t}>{t}</option>)}</Select></Field><Field label="Drawing number"><Input name="drawingNumber" /></Field><Field label="Revision"><Input name="revision" /></Field>
    <div className="space-y-3 sm:col-span-2"><ErrorNote error={up.error} /><Button type="submit" variant="primary" disabled={up.isPending}>{up.isPending ? "Uploading…" : "Upload document"}</Button></div></form></More>;
}
export function DocumentsPage() {
  const can = useCan(), [q, setQ] = useState(""), [status, setStatus] = useState(""), [page, setPage] = useState(1);
  const { data, error } = useGet<Page<Doc>>(`/documents?page=${page}&q=${encodeURIComponent(q)}${status ? `&status=${status}` : ""}`);
  return <><PageTitle sub="Drawings, schedules, manuals and photographs. Only approved documents are visible to everyone.">Documents</PageTitle><Card className="space-y-4">
    <div className={cn("grid gap-3", can("pending:read") && "sm:grid-cols-[1fr_12rem]")}><Field label="Title or drawing number"><Input type="search" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></Field>{can("pending:read") && <Field label="Status"><Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option><option value="pending">Awaiting approval</option><option value="approved">Approved</option><option value="rejected">Rejected</option></Select></Field>}</div>
    <ErrorNote error={error} /><DocumentList docs={data?.items} />{data && <Pager {...data} onPage={setPage} />}{can("documents:upload") && <UploadDocument />}</Card></>;
}
