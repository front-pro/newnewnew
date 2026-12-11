"use client";

import { useSyncExternalStore } from "react";
import { useLanguage } from "./LanguageProvider";
import { card } from "./styles";

type AuditRow = Record<string, string | number>;
let clock = 0;
const subscribeToClock = (notify: () => void) => { const update = () => { clock = Date.now(); notify(); }; update(); const timer = window.setInterval(update, 60_000); return () => window.clearInterval(timer); };
const getClock = () => clock;
const getServerClock = () => 0;

export default function AdminAuditSummary({ rows }: { rows: AuditRow[] }) {
  const { tr } = useLanguage();
  const now = useSyncExternalStore(subscribeToClock, getClock, getServerClock);
  const recentCount = rows.filter(row => {
    const timestamp = Date.parse(String(row.at || ""));
    const age = now - timestamp;
    return Number.isFinite(timestamp) && age >= 0 && age <= 86_400_000;
  }).length;
  const actorCount = new Set(rows.map(row => String(row.email || row.actor || "")).filter(Boolean)).size;

  return <div className="grid gap-3 sm:grid-cols-3" aria-label={tr("Аудит көрсеткіштері")}>
    {[["Соңғы жазбалар", rows.length], ["Соңғы 24 сағат", recentCount], ["Әрекет жасағандар", actorCount]].map(([label, value]) => <div key={String(label)} className={`${card} bg-slate-50/70 p-4`}><p className="text-xs text-slate-500">{tr(String(label))}</p><p className="mt-1 text-2xl font-semibold">{value}</p></div>)}
  </div>;
}

