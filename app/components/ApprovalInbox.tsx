"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLanguage } from "./LanguageProvider";
import { button, card } from "./styles";
import { editorHtmlToText } from "../lib/editor-content";
import type { WorkspaceProps } from "./workspace-context";

type Approval = { id: string; version: number; status: "pending" | "approved" | "rejected" | "stale" | "superseded"; requestedAt: string; step: { decision: string; reason?: string } | null; isRequester?: boolean; canCancel?: boolean; steps: { email: string; decision: string; decidedAt?: string; reason?: string }[]; document: { id: string; title: string; workspaceId?: string; text: string; canDelete?: boolean } };
export default function ApprovalInbox({ setNotice, workspaceId, onAddDocument }: Pick<WorkspaceProps, "setNotice"> & { workspaceId?: string; onAddDocument?: () => void }) {
  const { tr, locale } = useLanguage();
  const [flows, setFlows] = useState<Approval[]>([]), [busy, setBusy] = useState(""), [reasons, setReasons] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<"pending" | "completed" | "all">("pending");
  const [query, setQuery] = useState("");
  const endpoint = workspaceId ? `/api/approvals?workspaceId=${encodeURIComponent(workspaceId)}` : "/api/approvals";
  const load = useCallback(async () => {
    const response = await fetch(endpoint, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || tr("Бекітулерді жүктеу мүмкін болмады."));
    setFlows(data);
  }, [endpoint, tr]);
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || tr("Бекітулерді жүктеу мүмкін болмады."));
      if (!controller.signal.aborted) setFlows(data);
    }).catch(error => { if (!controller.signal.aborted) setNotice(error instanceof Error ? tr(error.message) : tr("Қате шықты")); });
    return () => controller.abort();
  }, [endpoint, setNotice, tr]);
  useEffect(() => { const sync = () => { void load().catch(() => {}); }; window.addEventListener("platform:data-changed", sync); return () => window.removeEventListener("platform:data-changed", sync); }, [load]);
  async function decide(flow: Approval, decision: "approve" | "reject") {
    setBusy(flow.id);
    try {
      const response = await fetch(`/api/approvals/${encodeURIComponent(flow.id)}/decision`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, reason: reasons[flow.id] || "" }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || tr("Шешімді сақтау мүмкін болмады."));
      setNotice(tr(decision === "approve" ? "Құжат бекітілді." : "Құжат қабылданбады."));
      await load();
    } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Қате шықты")); }
    finally { setBusy(""); }
  }
  async function removeDocument(flow: Approval) {
    if (!flow.document.canDelete || !window.confirm(`${tr("Осы құжатты себетке жібересіз бе?")}\n\n${flow.document.title}`)) return;
    setBusy(flow.id);
    try {
      const response = await fetch(`/api/documents/${encodeURIComponent(flow.document.id)}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || tr("Құжатты жою мүмкін болмады."));
      setFlows(current => current.filter(item => item.id !== flow.id));
      setNotice(tr("Құжат себетке жіберілді."));
    } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Қате шықты")); }
    finally { setBusy(""); }
  }
  async function cancelRequest(flow: Approval) {
    if (!flow.canCancel || !window.confirm(`${tr("Бекіту сұрауын қайтару")}?\n\n${flow.document.title}`)) return;
    setBusy(flow.id);
    try {
      const response = await fetch(`/api/approvals/${encodeURIComponent(flow.id)}/cancel`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || tr("Бекіту сұрауын қайтару мүмкін болмады."));
      setNotice(tr("Бекіту сұрауы қайтарылды."));
      await load();
    } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Қате шықты")); }
    finally { setBusy(""); }
  }
  const date = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  const scopedFlows = useMemo(() => flows.filter(flow => !workspaceId || flow.document.workspaceId === workspaceId), [flows, workspaceId]);
  const pendingCount = scopedFlows.filter(flow => flow.status === "pending" && (flow.isRequester || flow.step?.decision === "pending")).length;
  const completedCount = scopedFlows.length - pendingCount;
  const queryText = query.trim().toLocaleLowerCase();
  const visibleFlows = scopedFlows.filter(flow => (filter === "all" || (filter === "pending" ? flow.status === "pending" && (flow.isRequester || flow.step?.decision === "pending") : flow.status !== "pending" || (!flow.isRequester && flow.step?.decision !== "pending"))) && (!queryText || [flow.document.title, flow.id, ...flow.steps.map(step => step.email)].join(" ").toLocaleLowerCase().includes(queryText)));
  return <section className="space-y-4"><div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-blue-600">{tr("Жұмыс процесі")}</p><h2 className="mt-1 text-3xl font-bold">{tr("Бекіту сұраулары")}</h2><p className="mt-2 text-sm text-slate-500">{tr(workspaceId ? "Осы компаниядағы сізге жіберілген бекіту сұраулары" : "Сізге бекітуге жіберілген құжат нұсқалары")}</p></div>{onAddDocument && <button type="button" onClick={onAddDocument} className={`${button} gap-2 bg-blue-600 text-white`}>＋ {tr("Құжат қосу")}</button>}</div>
    <div role="group" aria-label={tr("Бекіту кезегін сүзу")} className="flex flex-wrap gap-2">
      {([["pending", "Кезекте", pendingCount], ["completed", "Аяқталған", completedCount], ["all", "Барлығы", scopedFlows.length]] as const).map(([value, label, count]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={`${button} border ${filter === value ? "border-blue-700 bg-blue-700 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>{tr(label)} <span className="ml-2 tabular-nums">{count}</span></button>)}
    </div>
    <div className="flex flex-wrap items-center gap-3"><input type="search" aria-label={tr("Бекіту сұрауларынан іздеу")} value={query} onChange={event => setQuery(event.target.value)} placeholder={tr("Құжат атауын немесе бекітуші email-ын іздеу")} className="min-w-60 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"/><span className="text-xs text-slate-500">{tr("Көрсетілген сұраулар")}: {visibleFlows.length} / {scopedFlows.length}</span></div>
    {visibleFlows.map(flow => <article key={flow.id} className={`${card} space-y-3`}><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">{flow.document.title}</h3><p className="text-xs text-slate-500">v{flow.version} · {date(flow.requestedAt)} · {tr(flow.isRequester ? "Сіз жібердіңіз" : "Сізге жіберілді")}</p></div><span className={`rounded-full px-2 py-1 text-xs font-semibold ${flow.status === "pending" ? "bg-amber-50 text-amber-700" : flow.status === "approved" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{tr(flow.status === "pending" ? "Күтуде" : flow.status === "approved" ? "Бекітілді" : flow.status === "rejected" ? "Қабылданбады" : flow.status === "stale" ? "Ескірген нұсқа" : "Ауыстырылған")}</span></div><div className="rounded-xl border border-slate-200 p-3"><p className="mb-2 text-xs font-semibold text-slate-600">{tr("Бекіту барысы")}</p><ol className="space-y-2">{flow.steps.map((step,index)=><li key={`${step.email}-${index}`} className="flex items-start gap-2 text-xs"><span className={`mt-0.5 size-2.5 shrink-0 rounded-full ${step.decision === "approved" ? "bg-emerald-500" : step.decision === "rejected" ? "bg-rose-500" : "bg-amber-400"}`}/><span className="min-w-0 flex-1"><b className="break-all">{step.email}</b><span className="ml-2 text-slate-500">{tr(step.decision === "approved" ? "Бекітілді" : step.decision === "rejected" ? "Қабылданбады" : "Кезекте")}</span>{step.decidedAt&&<span className="ml-2 text-slate-400">{date(step.decidedAt)}</span>}</span></li>)}</ol></div><pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-xs leading-5">{editorHtmlToText(flow.document.text)}</pre>{flow.step?.reason && <p className="text-sm text-slate-500">{flow.step.reason}</p>}{!flow.isRequester && flow.status === "pending" && flow.step?.decision === "pending" && <><label className="block text-xs text-slate-600">{tr("Шешім себебі (міндетті емес)")}<textarea maxLength={2000} value={reasons[flow.id] || ""} onChange={event => setReasons(current => ({ ...current, [flow.id]: event.target.value }))} className="mt-1 min-h-16 w-full rounded-xl border border-slate-200 p-2 text-sm" /></label><div className="flex flex-wrap gap-2"><button disabled={busy === flow.id} onClick={() => void decide(flow, "approve")} className={`${button} bg-emerald-600 text-white disabled:opacity-50`}>{tr("Бекіту")}</button><button disabled={busy === flow.id} onClick={() => void decide(flow, "reject")} className={`${button} border border-rose-200 bg-white text-rose-700 disabled:opacity-50`}>{tr("Қабылдамау")}</button></div></>}{flow.canCancel && <div className="flex justify-end"><button type="button" disabled={busy === flow.id} onClick={() => void cancelRequest(flow)} className={`${button} border border-amber-200 bg-white text-amber-800 disabled:opacity-50`}>{tr("Бекіту сұрауын қайтару")}</button></div>}{flow.document.canDelete && <div className="flex justify-end"><button type="button" disabled={busy === flow.id} onClick={() => void removeDocument(flow)} className={`${button} border border-rose-200 bg-white text-rose-700 disabled:opacity-50`}>{tr("Құжатты себетке жіберу")}</button></div>}</article>)}
    {!visibleFlows.length && <section className={`${card} space-y-2 py-12 text-center text-sm text-slate-500`}>{tr(queryText ? "Іздеуге сай бекіту сұрауы табылмады" : filter === "pending" ? "Кезекте бекіту жоқ" : filter === "completed" ? "Аяқталған бекітулер жоқ" : "Келісімдер жоқ")}{!queryText && onAddDocument && <p className="mx-auto max-w-lg text-xs">{tr("Құжат қосу үшін кітапханаға өтіңіз, файлды жүктеңіз немесе жаңа құжат жасаңыз. Құжат карточкасынан оны бекітуге жіберуге болады.")}</p>}</section>}</section>;
}
