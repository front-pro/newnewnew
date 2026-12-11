"use client";

import { useEffect, useState } from "react";
import { accessModules, type AccessModule } from "../lib/access-control";
import { useLanguage } from "./LanguageProvider";
import { button, card } from "./styles";

type Policies = { user: AccessModule[]; employee: AccessModule[] };
const moduleLabels: Record<AccessModule, string> = {
  dashboard: "Басты бет",
  compare: "Талдау (A/B)",
  documents: "Құжаттар",
  templates: "Үлгілер",
  editor: "Редактор",
  history: "Тарих",
  approvals: "Бекітулер",
  company: "Компаниялық жұмыс орны",
};

export default function AdminRolePolicies() {
  const { tr } = useLanguage();
  const [policies, setPolicies] = useState<Policies>({ user: [...accessModules], employee: [...accessModules] });
  const [saved, setSaved] = useState<Policies>({ user: [...accessModules], employee: [...accessModules] });
  const [active, setActive] = useState<"user" | "employee">("employee");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [liveRevision, setLiveRevision] = useState(0);
  useEffect(() => { const sync = () => setLiveRevision(value => value + 1); window.addEventListener("platform:data-changed", sync); return () => window.removeEventListener("platform:data-changed", sync); }, []);
  useEffect(() => {
    let live = true;
    fetch("/api/admin/roles", { cache: "no-store" }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Рөл құқықтарын алу мүмкін болмады");
      const next = { user: data.user || [...accessModules], employee: data.employee || [...accessModules] };
      if (live) { setPolicies(next); setSaved(next); }
    }).catch(reason => { if (live) setError(reason instanceof Error ? reason.message : "Рөл құқықтарын алу мүмкін болмады"); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [liveRevision]);
  const dirty = policies[active].join("|") !== saved[active].join("|");
  async function save() {
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/admin/roles", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: active, permissions: policies[active] }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Рөл саясатын сақтау мүмкін болмады");
      const next = { ...policies, [active]: data.permissions as AccessModule[] };
      setPolicies(next); setSaved(current => ({ ...current, [active]: data.permissions }));
    } catch (reason) { setError(reason instanceof Error ? tr(reason.message) : tr("Сақтау мүмкін болмады")); }
    finally { setSaving(false); }
  }
  return <section className={`${card} space-y-4`}><header><h2 className="text-lg font-semibold">{tr("Рөлдердің әдепкі құқықтары")}</h2><p className="mt-1 text-sm text-slate-500">{tr("Бұл саясат жеке рұқсаты жоқ пайдаланушыларға қолданылады. Жеке берілген құқық сақталады; платформалық әкімші барлық бөлімге кіре алады.")}</p></header>
    <div className="flex gap-2"><button type="button" aria-pressed={active === "user"} onClick={() => setActive("user")} className={`${button} ${active === "user" ? "bg-blue-600 text-white" : "border border-slate-200 bg-white"}`}>{tr("Пайдаланушы")}</button><button type="button" aria-pressed={active === "employee"} onClick={() => setActive("employee")} className={`${button} ${active === "employee" ? "bg-blue-600 text-white" : "border border-slate-200 bg-white"}`}>{tr("Қызметкер")}</button></div>
    {loading ? <p role="status" className="text-sm text-slate-500">{tr("Жүктелуде…")}</p> : <><div className="grid gap-2 sm:grid-cols-2">{accessModules.map(module => <label key={module} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm"><input type="checkbox" checked={policies[active].includes(module)} onChange={event => setPolicies(current => ({ ...current, [active]: event.target.checked ? [...current[active], module] : current[active].filter(item => item !== module) }))} className="size-4 accent-blue-600"/>{tr(moduleLabels[module])}</label>)}</div>{error && <p role="alert" className="text-sm text-rose-600">{error}</p>}<div className="flex items-center justify-between"><span className="text-xs text-slate-500">{tr(dirty ? "Сақталмаған өзгерістер бар" : "Сақталған")}</span><button type="button" disabled={!dirty || saving} onClick={() => void save()} className={`${button} bg-blue-600 text-white disabled:opacity-50`}>{tr(saving ? "Сақталуда…" : "Әдепкі құқықтарды сақтау")}</button></div></>}
  </section>;
}
