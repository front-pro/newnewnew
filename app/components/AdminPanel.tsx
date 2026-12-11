"use client";

import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";
import { useLanguage } from "./LanguageProvider";
import { roleKey } from "../lib/i18n";
import { accessModules, type AccessModule } from "../lib/access-control";
import { button, card } from "./styles";
import type { WorkspaceProps } from "./workspace-context";
import AdminAnalytics, { type AdminActivity, type AdminRoleCount, type AnalyticsPoint } from "./AdminAnalytics";
import AdminAuditSummary from "./AdminAuditSummary";
import AdminSettings from "./AdminSettings";
import AdminRolePolicies from "./AdminRolePolicies";
import { editorHtmlFromText } from "../lib/editor-content";
import { translateAuditLabel } from "../lib/audit-translations";

type AdminOverview = { capturedAt: string; uptimeSeconds: number; days: number; daily: AnalyticsPoint[]; roles: AdminRoleCount[]; verification: { verified: number; unverified: number }; approvalMetrics: { pending: number; completed: number; averageHours: number }; memory: { rssBytes: number; heapUsedBytes: number; heapTotalBytes: number; systemUsedBytes: number; systemTotalBytes: number }; cpu: { cores: number; loadAverage: number[] }; health: { emailDeliveryConfigured: boolean; antivirusConfigured: boolean; mfaEnabled: boolean; automatedBackupsEnabled: boolean; latestBackupAt: string | null; backupCount: number; storage: string }; counts: { users: number; verifiedUsers: number; documents: number; templates: number; analyses: number; liveSessions: number }; activity: AdminActivity[] };
type AdminDashboardData = {
  counts: { total: number; admin: number; employee: number; verified: number; unverified: number; suspended: number };
  recentAudit: { id: string; actor: string; type: string; title: string; at: string; details: string }[];
  recentUsers: { id: string; name: string; role: string; emailVerified: boolean; createdAt: string }[];
};
type AdminDocumentRow = { id: string; title: string; owner: string; ownerEmail: string; source: string; createdAt: string; updatedAt: string; versions: number; status: string };
type AdminDocumentDetail = Omit<AdminDocumentRow, "versions"> & { versionCount: number; versions: { version: number; title: string; text: string; savedAt: string }[] };
type AdminProject = { id: string; name: string; description: string; workspaceId: string | null; workspaceName: string; owner: string; createdAt: string; updatedAt: string; members: { id: string; name: string; email: string; role: string; joinedAt: string }[]; taskCount: number; documentCount: number; meetingCount: number };
const formatBytes = (bytes: number) => bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(0)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const formatUptime = (seconds: number) => `${Math.floor(seconds / 86400)}d ${Math.floor(seconds % 86400 / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`;
const formatRelativeTime = (value: string, locale: string) => {
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}:00Z`;
  const timestamp = Date.parse(normalized);
  if (!Number.isFinite(timestamp)) return value;
  const deltaSeconds = (timestamp - Date.now()) / 1000;
  const absoluteSeconds = Math.abs(deltaSeconds);
  const relative = new Intl.RelativeTimeFormat(locale === "kk" ? "kk-KZ" : locale === "ru" ? "ru-RU" : "en-US", { numeric: "auto" });
  if (absoluteSeconds < 60) return relative.format(Math.round(deltaSeconds), "second");
  if (absoluteSeconds < 3600) return relative.format(Math.round(deltaSeconds / 60), "minute");
  if (absoluteSeconds < 86400) return relative.format(Math.round(deltaSeconds / 3600), "hour");
  if (absoluteSeconds < 2592000) return relative.format(Math.round(deltaSeconds / 86400), "day");
  if (absoluteSeconds < 31536000) return relative.format(Math.round(deltaSeconds / 2592000), "month");
  return relative.format(Math.round(deltaSeconds / 31536000), "year");
};

const moduleMeta: Record<AccessModule, { label: string; description: string }> = {
  dashboard: { label: "Басты бет", description: "Жеке жұмыс кеңістігі мен көрсеткіштер" },
  compare: { label: "Талдау (A/B)", description: "Құжаттарды салыстыру және есептер" },
  documents: { label: "Құжаттар", description: "Құжаттар кітапханасы мен себет" },
  templates: { label: "Үлгілер", description: "Құжат үлгілерін қарау және басқару" },
  editor: { label: "Редактор", description: "Құжаттарды жасау және өңдеу" },
  history: { label: "Тарих", description: "Әрекеттер журналы мен таңдаулылар" },
  approvals: { label: "Бекітулер", description: "Келісу және бекіту тапсырмалары" },
  company: { label: "Компаниялық жұмыс орны", description: "Команда, құжаттар және компания баптаулары" },
};

export default function AdminPanel({ props }: { props: WorkspaceProps }) {
  const { tr, locale } = useLanguage();
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [accountFilter, setAccountFilter] = useState("all");
  const [sortBy, setSortBy] = useState("name");
  const [userPage, setUserPage] = useState(1);
  const [userRows, setUserRows] = useState<WorkspaceProps["users"]>([]);
  const [selectedUserEmails, setSelectedUserEmails] = useState<string[]>([]);
  const [userTotal, setUserTotal] = useState(0);
  const [userCounts, setUserCounts] = useState({ total: 0, verified: 0, admin: 0, employee: 0 });
  const [dashboardData, setDashboardData] = useState<AdminDashboardData | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState("");
  const [dashboardRevision, setDashboardRevision] = useState(0);
  const [userLoading, setUserLoading] = useState(false);
  const [userRevision, setUserRevision] = useState(0);
  const [liveRevision, setLiveRevision] = useState(0);
  useEffect(() => { const sync = () => { setDashboardRevision(value => value + 1); setUserRevision(value => value + 1); setLiveRevision(value => value + 1); }; window.addEventListener("platform:data-changed", sync); return () => window.removeEventListener("platform:data-changed", sync); }, []);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [profileTarget, setProfileTarget] = useState<WorkspaceProps["users"][number] | null>(null);
  const profileCloseRef = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [permissionState, setPermissionState] = useState<Record<string, "saved" | "error">>({});
  const [permissionErrors, setPermissionErrors] = useState<Record<string, string>>({});
  const [suspensionTarget, setSuspensionTarget] = useState<WorkspaceProps["users"][number] | null>(null);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [overviewError, setOverviewError] = useState("");
  const [analyticsDays, setAnalyticsDays] = useState(14);
  const [templateEdit, setTemplateEdit] = useState<{ id: number; title: string; desc: string; body: string } | null>(null);
  const [templateQuery, setTemplateQuery] = useState("");
  const [templateOwnerFilter, setTemplateOwnerFilter] = useState("all");
  const [templateCategoryFilter, setTemplateCategoryFilter] = useState("all");
  const [previewTemplateId, setPreviewTemplateId] = useState<number | null>(null);
  const [approvalRows, setApprovalRows] = useState<{ id: string; documentId: string; title: string; owner: string; requestedAt: string; version: number; status: string; steps: { email: string; decision: string }[] }[]>([]);
  const [adminProjects, setAdminProjects] = useState<AdminProject[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const sectionByTab = { users: "home", "admin-analytics": "overview", "admin-users": "users", "admin-roles": "roles", "admin-documents": "documents", "admin-document-viewer": "documents", "admin-projects": "projects", "admin-templates": "workflows", "admin-audit": "audit", "admin-settings": "settings" } as const;
  const adminSection = sectionByTab[props.tab as keyof typeof sectionByTab] || "home";
  const setAdminSection = (section: "overview" | "users" | "roles" | "documents" | "projects" | "workflows" | "audit" | "settings") => props.setTab(({ overview: "admin-analytics", users: "admin-users", roles: "admin-roles", documents: "admin-documents", projects: "admin-projects", workflows: "admin-templates", audit: "admin-audit", settings: "admin-settings" } as const)[section]);
  const [openingAccount, setOpeningAccount] = useState<string | null>(null);
  const [records, setRecords] = useState<Record<string, Record<string, string | number>[]> >({});
  const [recordsError, setRecordsError] = useState("");
  const [auditQuery, setAuditQuery] = useState("");
  const [auditTypeFilter, setAuditTypeFilter] = useState("all");
  const [auditPeriod, setAuditPeriod] = useState("all");
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotal, setAuditTotal] = useState(0);
  const [documentQuery, setDocumentQuery] = useState("");
  const [documentStatus, setDocumentStatus] = useState("all");
  const [documentPage, setDocumentPage] = useState(1);
  const [documentTotal, setDocumentTotal] = useState(0);
  const [selectedAdminDocument, setSelectedAdminDocument] = useState<AdminDocumentDetail | null>(null);
  const [adminDocumentLoading, setAdminDocumentLoading] = useState(props.tab === "admin-document-viewer");
  const [adminDocumentVersion, setAdminDocumentVersion] = useState<number | null>(null);
  useEffect(() => {
    if (!profileTarget) return;
    profileCloseRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setProfileTarget(null); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [profileTarget]);
  useEffect(() => { setUserPage(1); }, [query, roleFilter, statusFilter, accountFilter, sortBy]);
  useEffect(() => { setDocumentPage(1); }, [documentQuery, documentStatus]);
  useEffect(() => { setAuditPage(1); }, [auditQuery, auditTypeFilter, auditPeriod]);
  useEffect(() => {
    if (props.sessionUser?.role !== "admin") return;
    let alive = true;
    fetch("/api/admin/dashboard", { cache: "no-store" }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || tr("Деректерді алу мүмкін болмады"));
      if (alive) { setDashboardData(data); setUserCounts(data.counts); setDashboardError(""); }
    }).catch(error => {
      if (alive) setDashboardError(error instanceof Error ? tr(error.message) : tr("Деректерді алу мүмкін болмады"));
    }).finally(() => { if (alive) setDashboardLoading(false); });
    return () => { alive = false; };
  }, [props.sessionUser?.role, dashboardRevision, tr]);
  useEffect(() => {
    if (adminSection !== "users" || props.sessionUser?.role !== "admin") return;
    let alive = true;
    const timer = window.setTimeout(async () => {
      setUserLoading(true);
      const params = new URLSearchParams({ page: String(userPage), q: query, role: roleFilter, status: statusFilter, account: accountFilter, sort: sortBy });
      try {
        const response = await fetch(`/api/users?${params}`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || tr("Пайдаланушылар тізімін алу мүмкін болмады"));
        if (alive) { setUserRows(data.users || []); setUserTotal(data.total || 0); setUserCounts(data.counts || { total: 0, verified: 0, admin: 0, employee: 0 }); setRecordsError(""); }
      } catch (error) { if (alive) setRecordsError(error instanceof Error ? error.message : tr("Пайдаланушылар тізімін алу мүмкін болмады")); }
      finally { if (alive) setUserLoading(false); }
    }, 180);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [adminSection, props.sessionUser?.role, userPage, query, roleFilter, statusFilter, accountFilter, sortBy, userRevision, tr]);
  useEffect(() => {
    if (props.sessionUser?.role !== "admin") return;
    let alive = true;
    const refresh = async () => {
      try {
        const response = await fetch(`/api/admin/overview?days=${analyticsDays}`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Жүйе көрсеткіштерін алу мүмкін болмады");
        if (alive) { setOverview(data); setOverviewError(""); }
      } catch (error) { if (alive) setOverviewError(error instanceof Error ? error.message : "Жүйе көрсеткіштерін алу мүмкін болмады"); }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [props.sessionUser?.role, analyticsDays, liveRevision]);
  useEffect(() => {
    if (adminSection !== "workflows" || props.sessionUser?.role !== "admin") return;
    let alive = true;
    fetch("/api/admin/approvals", { cache: "no-store" }).then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || tr("Бекітулерді алу мүмкін болмады")); if (alive) setApprovalRows(data); }).catch(error => { if (alive) setRecordsError(error instanceof Error ? error.message : tr("Бекітулерді алу мүмкін болмады")); });
    return () => { alive = false; };
  }, [adminSection, props.sessionUser?.role, tr, liveRevision]);
  useEffect(() => {
    if (adminSection !== "projects" || props.sessionUser?.role !== "admin") return;
    let active = true;
    const load = async () => {
      setProjectsLoading(true);
      try { const response = await fetch("/api/admin/projects", { cache: "no-store" }); const data = await response.json(); if (!response.ok) throw new Error(data.error || "Жобаларды жүктеу мүмкін болмады"); if (active) { setAdminProjects(Array.isArray(data) ? data : []); setRecordsError(""); } }
      catch (error) { if (active) setRecordsError(error instanceof Error ? tr(error.message) : tr("Жобаларды жүктеу мүмкін болмады")); }
      finally { if (active) setProjectsLoading(false); }
    };
    void load();
    return () => { active = false; };
  }, [adminSection, props.sessionUser?.role, tr, liveRevision]);
  useEffect(() => {
    if (!(["documents", "audit"] as string[]).includes(adminSection) || props.sessionUser?.role !== "admin" || props.tab === "admin-document-viewer") return;
    let alive = true;
    const load = async () => {
      try {
        const params = new URLSearchParams();
        if (adminSection === "documents") { params.set("q", documentQuery); params.set("status", documentStatus); params.set("page", String(documentPage)); }
        if (adminSection === "audit") { params.set("q", auditQuery); params.set("type", auditTypeFilter); params.set("period", auditPeriod); params.set("page", String(auditPage)); }
        const response = await fetch(`/api/admin/${adminSection}${params.size ? `?${params}` : ""}`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) {
          // Keep the admin registry useful for local sessions whose metadata
          // endpoint is stale while the authorized user list is available.
          if (adminSection === "documents" && props.users.length) {
            const fallback = props.users.flatMap(person => (person.documents || []).map(document => ({ id: document.id, title: document.title, owner: person.name || person.email, status: "stored", versions: 1, updatedAt: document.updatedAt })));
            if (alive) { setRecords(current => ({ ...current, documents: fallback })); setRecordsError(""); }
            return;
          }
          throw new Error(data.error || tr("Деректерді алу мүмкін болмады"));
        }
        if (alive) {
          if (adminSection === "documents" && data && Array.isArray(data.items)) { setRecords(current => ({ ...current, documents: data.items })); setDocumentTotal(Number(data.total) || 0); }
          else if (adminSection === "audit" && data && Array.isArray(data.items)) { setRecords(current => ({ ...current, audit: data.items })); setAuditTotal(Number(data.total) || 0); }
          else setRecords(current => ({ ...current, [adminSection]: data }));
          setRecordsError("");
        }
      } catch (error) { if (alive) setRecordsError(error instanceof Error ? error.message : tr("Деректерді алу мүмкін болмады")); }
    };
    void load();
    return () => { alive = false; };
  }, [adminSection, props.tab, props.sessionUser?.role, props.users, documentQuery, documentStatus, documentPage, auditQuery, auditTypeFilter, auditPeriod, auditPage, tr, liveRevision]);
  useEffect(() => {
    if (adminSection !== "users" || props.sessionUser?.role !== "admin") return;
    void props.refreshUsers().then(() => setRecordsError("")).catch(error => setRecordsError(error instanceof Error ? error.message : tr("Пайдаланушылар тізімін жаңарту мүмкін болмады")));
  }, [adminSection, props.sessionUser?.role, props.refreshUsers, tr]);
  useEffect(() => {
    if (props.tab !== "admin-document-viewer" || props.sessionUser?.role !== "admin") return;
    let alive = true;
    const documentId = decodeURIComponent(window.location.pathname.split("/").at(-1) || "");
    if (!documentId) { props.setNotice(tr("Құжат табылмады")); return; }
    fetch(`/api/admin/documents/${encodeURIComponent(documentId)}`, { cache: "no-store" }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || tr("Құжатты ашу мүмкін болмады"));
      if (alive) { setSelectedAdminDocument(data); setAdminDocumentVersion(data.versions?.at(-1)?.version || null); }
    }).catch(error => { if (alive) props.setNotice(error instanceof Error ? tr(error.message) : tr("Құжатты ашу мүмкін болмады")); }).finally(() => { if (alive) setAdminDocumentLoading(false); });
    return () => { alive = false; };
  }, [props.tab, props.sessionUser?.role, props.setNotice, tr]);
  const verifiedCount = userCounts.verified;
  const admins = userCounts.admin;
  const employees = userCounts.employee;
  const filtered = userRows;
  const auditRows = records.audit || [];
  const auditTypes = [...new Set(auditRows.map(entry => String(entry.type || "")).filter(Boolean))];
  const auditCutoff = auditPeriod === "day" ? 86400000 : auditPeriod === "week" ? 7 * 86400000 : auditPeriod === "month" ? 30 * 86400000 : 0;
  const auditSearch = auditQuery.trim().toLocaleLowerCase();
  const visibleAuditRows = auditRows.filter(entry => {
    const at = Date.parse(String(entry.at || ""));
    const text = [entry.actor, entry.email, entry.type, entry.title, entry.details].join(" ").toLocaleLowerCase();
    const age = Date.now() - at;
    return (!auditSearch || text.includes(auditSearch)) && (auditTypeFilter === "all" || entry.type === auditTypeFilter) && (!auditCutoff || (Number.isFinite(at) && age >= 0 && age <= auditCutoff));
  });
  function reloadDashboard() {
    setDashboardError("");
    setDashboardLoading(true);
    setDashboardRevision(value => value + 1);
  }
  function openAdminDocument(document: AdminDocumentRow) {
    props.setTab("admin-document-viewer");
    window.history.replaceState({ page: "admin-document-viewer" }, "", `/admin/documents/${encodeURIComponent(document.id)}`);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  if (props.sessionUser?.role !== "admin") return <div className="mx-auto max-w-2xl space-y-6 py-8">
    <header className="text-center"><span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-700"><Icon name="shield" className="size-7"/></span><p className="mt-4 text-xs font-semibold uppercase tracking-[.18em] text-blue-600">{tr("Қауіпсіз аймақ")}</p><h1 className="mt-2 text-3xl font-bold">{tr("Әкімші панелі")}</h1><p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-slate-500">{tr("Жалғастыру үшін әкімші аккаунтының логині мен құпиясөзімен кіріңіз.")}</p></header>
    <section className={`${card} space-y-4 text-center`}><div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">{props.sessionUser ? <>{tr("Қазір сіз әкімші емес аккаунтпен кірдіңіз.")}<br/>{tr("Әкімші аккаунтына ауысу үшін төмендегі батырманы басыңыз.")}</> : tr("Әкімшіге арналған құралдарды ашу үшін жүйеге кіріңіз.")}</div><button onClick={() => props.setAuthMode("login")} className={`${button} gap-2 bg-blue-600 text-white`}><Icon name="settings" className="size-4"/>{tr("Әкімші аккаунтымен кіру")}</button></section>
  </div>;

  async function updatePermissions(email: string, permissions: AccessModule[]) {
    const previous = [...(userRows.find(user => user.email === email)?.permissions || accessModules)];
    setUserRows(rows => rows.map(user => user.email === email ? { ...user, permissions } : user));
    setPermissionState(current => { const next = { ...current }; delete next[email]; return next; });
    setPermissionErrors(current => { const next = { ...current }; delete next[email]; return next; });
    setSaving(email);
    try {
      await props.changePermissions(email, permissions);
      setPermissionState(current => ({ ...current, [email]: "saved" }));
    } catch (error) {
      setUserRows(rows => rows.map(user => user.email === email ? { ...user, permissions: previous } : user));
      setPermissionState(current => ({ ...current, [email]: "error" }));
      setPermissionErrors(current => ({ ...current, [email]: error instanceof Error ? tr(error.message) : tr("Қолжетімділікті өзгерту мүмкін болмады") }));
    }
    finally { setSaving(null); }
  }
  async function changeUserRole(email: string, role: string) {
    setSaving(`role:${email}`);
    try { await props.changeRole(email, role); setUserRevision(value => value + 1); }
    catch { /* The controlled value remains the previous role. */ }
    finally { setSaving(null); }
  }
  async function openAccount(email: string) {
    const reason = window.prompt(tr("Аккаунтты уақытша ашу себебін жазыңыз (кемінде 8 таңба)"));
    if (!reason?.trim()) return;
    if (reason.trim().length < 8) { props.setNotice(tr("Себеп кемінде 8 таңбадан тұруы керек.")); return; }
    setOpeningAccount(email);
    try { await props.startImpersonation(email, reason.trim()); }
    catch (error) { props.setNotice(error instanceof Error ? tr(error.message) : tr("Аккаунтты ашу мүмкін болмады")); }
    finally { setOpeningAccount(null); }
  }
  async function bulkAccountAction(action: "suspend" | "restore") {
    if (!selectedUserEmails.length) return;
    const verb = action === "suspend" ? "тоқтатқыңыз" : "қайта қосқыңыз";
    if (!window.confirm(tr("Таңдалған {count} аккаунтты {verb} келе ме?", { count: selectedUserEmails.length, verb }))) return;
    setSaving("bulk");
    try {
      const response = await fetch("/api/users/bulk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, emails: selectedUserEmails }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || tr("Жаппай әрекетті орындау мүмкін болмады"));
      setSelectedUserEmails([]); setUserRevision(value => value + 1); await props.refreshUsers();
      props.setNotice(tr("Өңделген аккаунт саны: {count}", { count: data.affected }));
    } catch (error) { props.setNotice(error instanceof Error ? tr(error.message) : tr("Жаппай әрекетті орындау мүмкін болмады")); }
    finally { setSaving(null); }
  }
  async function setAccountSuspended(email: string, suspended: boolean) {
    setSaving(`account:${email}`);
    try {
      const response = await fetch(`/api/users/${encodeURIComponent(email)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ suspended }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || tr("Аккаунт күйін өзгерту мүмкін болмады"));
      await props.refreshUsers();
      setUserRevision(value => value + 1);
      props.setNotice(tr(suspended ? "Аккаунт уақытша тоқтатылды." : "Аккаунт қайта қосылды."));
    } catch (error) { props.setNotice(error instanceof Error ? tr(error.message) : tr("Аккаунт күйін өзгерту мүмкін болмады")); }
    finally { setSaving(null); }
  }

  return <div className="space-y-6">
    {adminSection === "home" && <>
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
      <div><p className="text-xs font-semibold uppercase tracking-[.18em] text-blue-600">{tr("Жүйені басқару")}</p><h1 className="mt-1 text-3xl font-bold tracking-tight">{tr("Әкімші панелі")}</h1><p className="mt-2 text-sm text-slate-500">{tr("Пайдаланушыларды, рөлдерді және бөлімдерге қолжетімділікті басқарыңыз.")}</p></div>
      <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700"><span className="size-2 rounded-full bg-emerald-500"/>{tr("Қауіпсіз басқару")}</span>
    </header>

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[["Барлық пайдаланушы", userCounts.total, "users", "slate"], ["Әкімшілер", admins, "shield", "violet"], ["Қызметкерлер", employees, "company", "blue"], ["Расталған аккаунттар", verifiedCount, "check", "emerald"]].map(([label, value, icon, tone]) => <button type="button" key={String(label)} onClick={() => setAdminSection("users")} aria-label={`${tr(String(label))}: ${dashboardLoading ? tr("Жүктелуде…") : value}`} className={`${card} group flex w-full items-center gap-4 p-4 text-left hover:border-blue-200 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}><span className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${tone === "violet" ? "bg-violet-50 text-violet-700" : tone === "blue" ? "bg-blue-50 text-blue-700" : tone === "emerald" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}><Icon name={String(icon) as "users" | "shield" | "company" | "check"}/></span><span className="min-w-0 flex-1"><span className="block text-xs text-slate-500">{tr(String(label))}</span>{dashboardLoading ? <span className="skeleton mt-2 block h-7 w-12 rounded bg-slate-100" aria-hidden="true"/> : <span className="mt-1 block text-2xl font-bold">{value}</span>}</span><Icon name="arrow" className="size-4 shrink-0 rotate-45 text-slate-300 transition group-hover:text-blue-600"/></button>)}
    </div>

    {dashboardError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"><span>{dashboardError}</span><button type="button" onClick={reloadDashboard} className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold">{tr("Қайта жүктеу")}</button></div>}

    <div className="grid gap-4 md:grid-cols-2">
      <section className={`${card} space-y-4`} aria-labelledby="admin-attention-title">
        <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><Icon name="shield" className="size-5"/></span><div><h2 id="admin-attention-title" className="font-semibold">{tr("Назар аударуды қажет етеді")}</h2><p className="mt-0.5 text-xs text-slate-500">{tr("Тексеруді немесе әрекетті қажет ететін аккаунттар")}</p></div></div>
        {dashboardLoading ? <div className="space-y-3" aria-label={tr("Жүктелуде…")}><div className="skeleton h-12 rounded-xl bg-slate-100"/><div className="skeleton h-12 rounded-xl bg-slate-100"/></div> : dashboardError ? <div role="alert" className="rounded-xl border border-rose-100 bg-rose-50/70 p-3 text-sm text-rose-700">{dashboardError}<button type="button" onClick={reloadDashboard} className="ml-2 font-semibold underline">{tr("Қайта жүктеу")}</button></div> : <div className="space-y-2">
          {dashboardData?.counts.unverified ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3"><div><p className="text-sm font-semibold">{tr("Расталмаған аккаунттар")}</p><p className="mt-1 text-xs text-slate-500">{tr("Email мекенжайын растауды күтуде")}</p></div><div className="flex items-center gap-3"><span className="rounded-full bg-amber-100 px-2.5 py-1 text-sm font-bold text-amber-800">{dashboardData.counts.unverified}</span><button type="button" onClick={() => setAdminSection("users")} className="rounded-lg bg-white px-3 py-2 text-xs font-semibold text-blue-700 shadow-sm hover:bg-blue-50">{tr("Көру")}</button></div></div> : null}
          {dashboardData?.counts.suspended ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/70 p-3"><div><p className="text-sm font-semibold">{tr("Тоқтатылған аккаунттар")}</p><p className="mt-1 text-xs text-slate-500">{tr("Әкімші шектеген пайдаланушылар")}</p></div><div className="flex items-center gap-3"><span className="rounded-full bg-rose-100 px-2.5 py-1 text-sm font-bold text-rose-800">{dashboardData.counts.suspended}</span><button type="button" onClick={() => setAdminSection("users")} className="rounded-lg bg-white px-3 py-2 text-xs font-semibold text-blue-700 shadow-sm hover:bg-blue-50">{tr("Көру")}</button></div></div> : null}
          {!dashboardData?.counts.unverified && !dashboardData?.counts.suspended && <p className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800"><Icon name="check" className="size-5 shrink-0"/>{tr("Бәрі дұрыс")}</p>}
        </div>}
      </section>

      <section className={`${card} space-y-4`} aria-labelledby="admin-actions-title">
        <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><Icon name="plus" className="size-5"/></span><div><h2 id="admin-actions-title" className="font-semibold">{tr("Жылдам әрекеттер")}</h2><p className="mt-0.5 text-xs text-slate-500">{tr("Жиі қолданылатын құралдарға өтіңіз")}</p></div></div>
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={() => props.setTab("documents")} className={`${button} min-h-12 justify-start gap-3 border border-slate-200 bg-white text-slate-700 hover:border-blue-200 hover:bg-blue-50`}><Icon name="upload" className="size-4 text-blue-600"/>{tr("Құжат жүктеу")}</button>
        </div>
      </section>
    </div>

    <div className="grid gap-4 md:grid-cols-2">
      <section className={`${card} space-y-4`} aria-labelledby="admin-recent-audit-title">
        <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-violet-50 text-violet-700"><Icon name="history" className="size-5"/></span><div><h2 id="admin-recent-audit-title" className="font-semibold">{tr("Соңғы әрекеттер")}</h2><p className="mt-0.5 text-xs text-slate-500">{tr("Жүйедегі соңғы 5 жазба")}</p></div></div><button type="button" onClick={() => setAdminSection("audit")} className="shrink-0 text-xs font-semibold text-blue-600 hover:underline">{tr("Барлығын көру")}</button></div>
        {dashboardLoading ? <div className="space-y-3" aria-label={tr("Жүктелуде…")}>{Array.from({ length: 3 }, (_, index) => <div key={index} className="skeleton h-14 rounded-xl bg-slate-100"/>)}</div> : dashboardError ? <div role="alert" className="rounded-xl border border-rose-100 bg-rose-50/70 p-3 text-sm text-rose-700">{dashboardError}<button type="button" onClick={reloadDashboard} className="ml-2 font-semibold underline">{tr("Қайта жүктеу")}</button></div> : dashboardData?.recentAudit.length ? <ul className="divide-y divide-slate-100">{dashboardData.recentAudit.map(entry => <li key={entry.id} className="flex items-start justify-between gap-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium">{entry.actor}<span className="font-normal text-slate-400"> · {tr(entry.type)}</span></p><p className="mt-1 truncate text-xs text-slate-500" title={`${entry.title}${entry.details ? ` · ${entry.details}` : ""}`}>{translateAuditLabel(entry.title, tr, locale)}{entry.details ? ` · ${entry.details.split(" · ").map(part => translateAuditLabel(part, tr, locale)).join(" · ")}` : ""}</p></div><time className="shrink-0 pt-0.5 text-xs text-slate-400" dateTime={entry.at}>{formatRelativeTime(entry.at, locale)}</time></li>)}</ul> : <p className="rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">{tr("Әрекеттер әзірше жоқ")}</p>}
      </section>

      <section className={`${card} space-y-4`} aria-labelledby="admin-recent-users-title">
        <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><Icon name="users" className="size-5"/></span><div><h2 id="admin-recent-users-title" className="font-semibold">{tr("Жуырда тіркелген пайдаланушылар")}</h2><p className="mt-0.5 text-xs text-slate-500">{tr("Соңғы 5 тіркелу")}</p></div></div><button type="button" onClick={() => setAdminSection("users")} className="shrink-0 text-xs font-semibold text-blue-600 hover:underline">{tr("Барлығын көру")}</button></div>
        {dashboardLoading ? <div className="space-y-3" aria-label={tr("Жүктелуде…")}>{Array.from({ length: 3 }, (_, index) => <div key={index} className="skeleton h-10 rounded-xl bg-slate-100"/>)}</div> : dashboardError ? <div role="alert" className="rounded-xl border border-rose-100 bg-rose-50/70 p-3 text-sm text-rose-700">{dashboardError}<button type="button" onClick={reloadDashboard} className="ml-2 font-semibold underline">{tr("Қайта жүктеу")}</button></div> : dashboardData?.recentUsers.length ? <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[520px] text-left text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2.5 font-medium">{tr("Пайдаланушы")}</th><th className="px-3 py-2.5 font-medium">{tr("Рөлі")}</th><th className="px-3 py-2.5 font-medium">{tr("Тіркелген күні")}</th><th className="px-3 py-2.5 font-medium">{tr("Email күйі")}</th></tr></thead><tbody className="divide-y divide-slate-100">{dashboardData.recentUsers.map(person => <tr key={person.id}><td className="max-w-32 truncate px-3 py-3 font-medium" title={person.name}>{person.name}</td><td className="px-3 py-3">{tr(roleKey(person.role))}</td><td className="whitespace-nowrap px-3 py-3 text-slate-500">{new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(person.createdAt))}</td><td className="px-3 py-3"><span className={`whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-medium ${person.emailVerified ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>{tr(person.emailVerified ? "Расталған" : "Расталмаған")}</span></td></tr>)}</tbody></table></div> : <p className="rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">{tr("Тіркелу тарихы әзірше жоқ")}</p>}
      </section>
    </div>

    </>}

    {adminSection !== "home" && props.tab !== "admin-document-viewer" && <header className="border-b border-slate-200 pb-4"><h1 className="text-2xl font-bold">{tr(({ overview: "Шолу және аналитика", users: "Пайдаланушылар", roles: "Рөлдер мен құқықтар", documents: "Құжаттар", projects: "Жобалар", workflows: "Үлгілер және құжат айналымы", audit: "Аудит журналы", settings: "Баптаулар" } as const)[adminSection])}</h1><p className="mt-1 text-sm text-slate-500">{tr(({ overview: "Сайттың жалпы күйі мен жұмыс көрсеткіштері.", users: "Пайдаланушы аккаунттарын қарау және басқару.", roles: "Рөлдер мен бөлімдерге қолжетімділік.", documents: "Әкімшіге қолжетімді құжаттар тізілімі.", projects: "Платформадағы барлық жобалар мен олардың қатысушылары.", workflows: "Құжат үлгілері мен бекіту ағыны.", audit: "Жүйеде тіркелген әкімшілік әрекеттер.", settings: "Әкімші панелінің жүйелік баптаулары." } as const)[adminSection])}</p></header>}

    {adminSection === "overview" && <><section className={`${card} space-y-4`} aria-label={tr("Сайттың жалпы күйі")}>
      <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="text-lg font-semibold">{tr("Сайттың жалпы күйі")}</h2><p className="mt-1 text-sm text-slate-500">{tr("Сервер, сақтау және соңғы пайдаланушы әрекеттері · 30 секунд сайын жаңарады")}</p></div><span className={`rounded-full px-3 py-1 text-xs font-semibold ${overview && !overviewError ? "bg-emerald-50 text-emerald-700" : overviewError ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-500"}`}>{tr(overviewError ? "Көрсеткіштер қолжетімсіз" : overview ? "Сервер жұмыс істеп тұр" : "Жүктелуде…")}</span></div>
      <p className="text-xs leading-5 text-slate-500">{tr("Бұл — осы сервер процесінің ағымдағы көрінісі мен қолданба журналындағы әрекеттер. Сыртқы uptime, нақты пайдаланушы трафигі және бұлттық сақтау көлемі өлшенбейді.")}</p>
      {overviewError && <p role="alert" className="text-sm text-rose-600">{tr(overviewError)}</p>}
      {overview && <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">{[["Сервер uptime", formatUptime(overview.uptimeSeconds)], ["Белсенді сессиялар", overview.counts.liveSessions], ["Құжаттар", overview.counts.documents], ["Талдаулар", overview.counts.analyses], ["Үлгілер", overview.counts.templates]].map(([label, value]) => <div key={String(label)} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"><p className="text-xs text-slate-500">{tr(String(label))}</p><p className="mt-1 text-lg font-semibold">{value}</p></div>)}</div>
        <div className="grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-amber-200 bg-amber-50 p-3"><p className="text-xs text-amber-800">{tr("Күтудегі бекітулер")}</p><p className="mt-1 text-xl font-semibold">{overview.approvalMetrics.pending}</p></div><div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3"><p className="text-xs text-emerald-800">{tr("Аяқталған бекітулер")}</p><p className="mt-1 text-xl font-semibold">{overview.approvalMetrics.completed}</p></div><div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-500">{tr("Орташа бекіту уақыты")}</p><p className="mt-1 text-xl font-semibold">{overview.approvalMetrics.averageHours} {tr("сағ.")}</p></div></div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 p-4"><div className="flex items-center justify-between gap-2"><h3 className="font-semibold">{tr("Жад пайдалануы")}</h3><span className="text-xs text-slate-500">{tr("ОЖ: {p0}", { p0: formatBytes(overview.memory.systemTotalBytes) })}</span></div><div className="mt-4 space-y-4"><div><div className="mb-1 flex justify-between text-xs"><span>{tr("Сервер процесі (RSS)")}</span><b>{formatBytes(overview.memory.rssBytes)}</b></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-500" style={{ width: `${Math.min(100, overview.memory.rssBytes / overview.memory.systemTotalBytes * 100)}%` }}/></div></div><div><div className="mb-1 flex justify-between text-xs"><span>{tr("JavaScript heap")}</span><b>{formatBytes(overview.memory.heapUsedBytes)} / {formatBytes(overview.memory.heapTotalBytes)}</b></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-violet-500" style={{ width: `${overview.memory.heapTotalBytes ? Math.min(100, overview.memory.heapUsedBytes / overview.memory.heapTotalBytes * 100) : 0}%` }}/></div></div><p className="text-xs text-slate-500">{tr("Жүйе бос жады")}: {formatBytes(overview.memory.systemTotalBytes - overview.memory.systemUsedBytes)} · {tr("CPU өзектері")}: {overview.cpu.cores} · {tr("load average")}: {overview.cpu.loadAverage.map(value => value.toFixed(2)).join(" / ")}</p></div></div>
          <div className="rounded-xl border border-slate-200 p-4"><div className="mb-3 flex items-center justify-between gap-2"><h3 className="font-semibold">{tr("Соңғы әрекеттер")}</h3><span className="text-xs text-slate-400">{tr("Кім не істеді")}</span></div><ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto">{overview.activity.slice(0, 8).map((event, index) => <li key={`${event.actor}-${event.at}-${index}`} className="py-2.5"><p className="text-sm"><b>{event.actor}</b> · {translateAuditLabel(event.action, tr, locale)}</p><p className="mt-0.5 truncate text-xs text-slate-500">{event.title.split(" · ").map(part => translateAuditLabel(part, tr, locale)).join(" · ")} · {event.at}</p></li>)}{!overview.activity.length && <li className="py-6 text-center text-sm text-slate-500">{tr("Әзірге әрекеттер жоқ")}</li>}</ul></div>
        </div>
        <p className="text-right text-[11px] text-slate-400">{tr("Көрсеткіш алынған уақыт")}: {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(overview.capturedAt))}</p>
      </>}
    </section>

    {overview && <AdminAnalytics daily={overview.daily} activity={overview.activity} roles={overview.roles} verification={overview.verification} days={analyticsDays} onDaysChange={setAnalyticsDays}/> }</>}

    {adminSection === "projects" && <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-4 flex items-center justify-between"><div><h2 className="text-lg font-semibold">Барлық жобалар</h2><p className="mt-1 text-sm text-slate-500">Жобалардың иесі, компаниясы және барлық қатысушысы.</p></div><span className="text-sm text-slate-500">{adminProjects.length} жоба</span></div>{recordsError && <p role="alert" className="mb-3 text-sm text-rose-600">{recordsError}</p>}<div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3">Жоба</th><th className="p-3">Иесі</th><th className="p-3">Компания</th><th className="p-3">Қатысушылар</th><th className="p-3">Жұмыс көлемі</th><th className="p-3">Жаңартылды</th></tr></thead><tbody className="divide-y divide-slate-100">{adminProjects.map(project => <tr key={project.id} className="align-top"><td className="max-w-64 p-3"><b>{project.name}</b><p className="mt-1 line-clamp-3 text-xs text-slate-500">{project.description || "Сипаттамасы жоқ"}</p></td><td className="p-3">{project.owner}</td><td className="p-3">{project.workspaceName}</td><td className="min-w-56 p-3"><span className="mb-1 block text-xs text-slate-500">{project.members.length} адам</span>{project.members.map(member => <span key={member.id} title={member.email} className="mb-1 mr-1 inline-flex rounded-full bg-slate-100 px-2 py-1 text-xs">{member.name}{member.role === "owner" ? " · иесі" : ""}</span>)}</td><td className="whitespace-nowrap p-3 text-xs">{project.taskCount} міндет · {project.documentCount} құжат · {project.meetingCount} кездесу</td><td className="whitespace-nowrap p-3 text-xs text-slate-500">{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(project.updatedAt))}</td></tr>)}</tbody></table>{projectsLoading && <p className="p-5 text-center text-sm text-slate-500">Жобалар жүктелуде…</p>}{!projectsLoading && !adminProjects.length && !recordsError && <p className="p-8 text-center text-sm text-slate-500">Жобалар әзірге жоқ</p>}</div></section>}

    {adminSection === "roles" && <section className={`${card} space-y-5`}><AdminRolePolicies/><div><h2 className="text-lg font-semibold">{tr("Рөлдер және бөлімдерге қолжетімділік")}</h2><p className="mt-1 text-sm text-slate-500">{tr("Ұяшық белгісі осы рөлдегі кемінде бір пайдаланушыға қолжетімділіктің барын көрсетеді. Нақты құқықты пайдаланушының профилінде өзгертіңіз; бұл рөлге арналған әдепкі саясат емес.")}</p></div><div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3">{tr("Рөл")}</th>{accessModules.map(module => <th key={module} className="p-3">{tr(moduleMeta[module].label)}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{(["admin", "employee", "user"] as const).map(role => <tr key={role}><th className="p-3 font-semibold">{tr(roleKey(role))}</th>{accessModules.map(module => <td key={module} className="p-3"><span aria-label={tr(props.users.some(user => user.role === role && (user.role === "admin" || (user.permissions || accessModules).includes(module))) ? "Қолжетімді" : "Шектеулі")} className={`inline-flex size-6 items-center justify-center rounded-full ${role === "admin" || props.users.some(user => user.role === role && (user.permissions || accessModules).includes(module)) ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-400"}`}>{role === "admin" || props.users.some(user => user.role === role && (user.permissions || accessModules).includes(module)) ? "✓" : "—"}</span></td>)}</tr>)}</tbody></table></div><button onClick={() => setAdminSection("users")} className={`${button} bg-blue-600 text-white`}>{tr("Пайдаланушы құқықтарын басқару")}</button></section>}

    {adminSection === "documents" && props.tab !== "admin-document-viewer" && <section className={`${card} space-y-4`}><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-semibold">{tr("Құжаттар тізілімі")}</h2><p className="mt-1 text-sm text-slate-500">{tr("Құжатты ашып, мәтінін және сақталған нұсқаларын қараңыз. Қарау аудит журналына жазылады.")}</p></div><span className="text-sm text-slate-500">{documentTotal} {tr("құжат")}</span></div>{recordsError && <p role="alert" className="text-sm text-rose-600">{tr(recordsError)}</p>}<div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]"><input type="search" aria-label={tr("Құжаттарды іздеу")} placeholder={tr("Атауы немесе иесі бойынша іздеу")} value={documentQuery} onChange={event => setDocumentQuery(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-blue-400"/><select aria-label={tr("Құжат күйі")} value={documentStatus} onChange={event => setDocumentStatus(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"><option value="all">{tr("Барлық күйлер")}</option><option value="stored">{tr("Сақталған")}</option><option value="review">{tr("Тексеруде")}</option></select></div><div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[680px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3">{tr("Құжат атауы")}</th><th className="p-3">{tr("Иесі")}</th><th className="p-3">{tr("Күйі")}</th><th className="p-3">{tr("Нұсқалар")}</th><th className="p-3">{tr("Жаңартылды")}</th></tr></thead><tbody className="divide-y divide-slate-100">{records.documents?.map(doc => <tr key={String(doc.id)}><td className="max-w-64 truncate p-3 font-medium"><button type="button" onClick={() => void openAdminDocument(doc as unknown as AdminDocumentRow)} className="text-left text-blue-700 hover:underline">{String(doc.title)}</button></td><td className="p-3">{String(doc.owner)}</td><td className="p-3"><span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">{tr(String(doc.status) === "review" ? "Тексеруде" : "Сақталған")}</span></td><td className="p-3">{String(doc.versions)}</td><td className="p-3 text-slate-500">{String(doc.updatedAt || "—")}</td></tr>)}</tbody></table>{!records.documents?.length && !recordsError && <p className="p-8 text-center text-sm text-slate-500">{tr("Құжаттар табылмады")}</p>}</div><div className="flex items-center justify-between text-sm"><span className="text-slate-500">{tr("Бет")}: {documentPage} / {Math.max(1, Math.ceil(documentTotal / 25))}</span><div className="flex gap-2"><button disabled={documentPage <= 1} onClick={() => setDocumentPage(page => page - 1)} className="rounded-lg border border-slate-200 px-3 py-2 disabled:opacity-50">{tr("Алдыңғы")}</button><button disabled={documentPage >= Math.ceil(documentTotal / 25)} onClick={() => setDocumentPage(page => page + 1)} className="rounded-lg border border-slate-200 px-3 py-2 disabled:opacity-50">{tr("Келесі")}</button></div></div></section>}

    {props.tab === "admin-document-viewer" && adminSection === "documents" && <section className={`${card} mx-auto max-w-5xl space-y-5`}>
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 pb-4"><button type="button" onClick={() => props.setTab("admin-documents")} className={`${button} border border-slate-200 bg-white`}><Icon name="arrowLeft" className="mr-2 size-4"/>{tr("Құжаттар тізіміне қайту")}</button><div><p className="text-xs text-slate-500">{tr("Құжатты қарау")}</p><h1 className="text-xl font-bold">{selectedAdminDocument?.versions.find(item => item.version === adminDocumentVersion)?.title || selectedAdminDocument?.title || tr("Құжат")}</h1></div></div>
      {selectedAdminDocument && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4"><div className="flex flex-wrap gap-2 text-xs"><span className="rounded-full bg-blue-50 px-3 py-1.5 font-semibold text-blue-700">{tr(selectedAdminDocument.status === "review" ? "Тексеруде" : "Сақталған")}</span><span className="rounded-full bg-white px-3 py-1.5 text-slate-600">{tr(selectedAdminDocument.source === "upload" ? "Жүктелген файл" : "Редакторда жасалған")}</span><span className="rounded-full bg-white px-3 py-1.5 text-slate-600">{selectedAdminDocument.owner} · {selectedAdminDocument.ownerEmail}</span></div>{!adminDocumentLoading && selectedAdminDocument.versions.length > 0 && <label className="flex items-center gap-2 text-sm text-slate-500">{tr("Нұсқа")}<select aria-label={tr("Нұсқа таңдау")} value={adminDocumentVersion ?? selectedAdminDocument.versions.at(-1)?.version ?? ""} onChange={event => setAdminDocumentVersion(Number(event.target.value))} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800">{selectedAdminDocument.versions.map(version => <option key={version.version} value={version.version}>v{version.version} · {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(version.savedAt))}</option>)}</select></label>}</div>}
      {adminDocumentLoading ? <div role="status" className="space-y-3 rounded-xl border border-slate-200 bg-white p-6"><div className="skeleton h-5 w-1/3 rounded bg-slate-100"/><div className="skeleton h-48 rounded-xl bg-slate-100"/></div> : selectedAdminDocument ? (() => { const version = selectedAdminDocument.versions.find(item => item.version === adminDocumentVersion) || selectedAdminDocument.versions.at(-1); return version ? <article className="prose max-w-none rounded-xl border border-slate-200 bg-white p-6 leading-7 shadow-sm" dangerouslySetInnerHTML={{ __html: editorHtmlFromText(version.text) }}/> : <p className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">{tr("Құжат мәтіні жоқ")}</p>; })() : <p className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">{tr("Құжат табылмады")}</p>}
    </section>}

    {adminSection === "workflows" && <div className="space-y-5">
      <section className={`${card} space-y-4`}><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-semibold">{tr("Үлгілерді басқару")}</h2><p className="mt-1 text-sm text-slate-500">{tr("Үлгілерді іздеп, алдын ала көріңіз, өңдеңіз немесе жойыңыз.")}</p></div><button type="button" onClick={() => props.beginTemplateDesign()} className={`${button} gap-2 bg-blue-600 text-white`}>＋ {tr("Жаңа үлгі қосу")}</button></div>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px_180px]"><input type="search" aria-label={tr("Үлгілерден іздеу")} placeholder={tr("Атауы немесе сипаттамасы бойынша іздеу")} value={templateQuery} onChange={event => setTemplateQuery(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"/><select aria-label={tr("Үлгі иесі бойынша сүзу")} value={templateOwnerFilter} onChange={event => setTemplateOwnerFilter(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"><option value="all">{tr("Барлық үлгілер")}</option><option value="system">{tr("Жүйелік үлгілер")}</option><option value="custom">{tr("Пайдаланушы үлгілері")}</option></select><select aria-label={tr("Үлгі түрі бойынша сүзу")} value={templateCategoryFilter} onChange={event => setTemplateCategoryFilter(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"><option value="all">{tr("Барлық түрлер")}</option><option value="document">{tr("Құжат үлгісі")}</option><option value="table">{tr("Кесте үлгісі")}</option></select></div>
      {(() => { const needle = templateQuery.trim().toLocaleLowerCase(); const visibleTemplates = props.templates.filter(template => { const matchesQuery = !needle || `${template.title} ${template.desc} ${template.owner || ""}`.toLocaleLowerCase().includes(needle); const matchesOwner = templateOwnerFilter === "all" || (templateOwnerFilter === "system" ? template.owner === "system" : template.owner !== "system"); const category = template.category || (template.body?.includes("<table") ? "table" : "document"); const matchesCategory = templateCategoryFilter === "all" || category === templateCategoryFilter; return matchesQuery && matchesOwner && matchesCategory; }); return <><p className="text-xs text-slate-500">{tr("Көрсетілген үлгілер")}: {visibleTemplates.length} / {props.templates.length}</p>
      {templateEdit && <div className="grid gap-3 rounded-xl border border-blue-200 bg-blue-50/40 p-4"><input aria-label={tr("Үлгі атауы")} value={templateEdit.title} onChange={event => setTemplateEdit({ ...templateEdit, title: event.target.value })} className="rounded-lg border border-slate-200 px-3 py-2"/><input aria-label={tr("Сипаттамасы")} value={templateEdit.desc} onChange={event => setTemplateEdit({ ...templateEdit, desc: event.target.value })} className="rounded-lg border border-slate-200 px-3 py-2"/><textarea aria-label={tr("Үлгі мәтіні")} value={templateEdit.body} onChange={event => setTemplateEdit({ ...templateEdit, body: event.target.value })} rows={7} className="rounded-lg border border-slate-200 px-3 py-2"/><div className="flex gap-2"><button type="button" className={`${button} bg-blue-600 text-white`} onClick={async () => { const response = await fetch(`/api/templates/${templateEdit.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: templateEdit.title, desc: templateEdit.desc, body: templateEdit.body, access: props.templates.find(item => item.id === templateEdit.id)?.access, category: props.templates.find(item => item.id === templateEdit.id)?.category, design: props.templates.find(item => item.id === templateEdit.id)?.design }) }); const data = await response.json(); if (!response.ok) { props.setNotice(tr(data.error || "Үлгіні сақтау мүмкін болмады")); return; } await props.refreshTemplates(); setTemplateEdit(null); props.setNotice(tr("Үлгі жаңартылды.")); }}>{tr("Сақтау")}</button><button type="button" className={`${button} border border-slate-200 bg-white`} onClick={() => setTemplateEdit(null)}>{tr("Болдырмау")}</button></div></div>}
      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">{visibleTemplates.map(template => <div key={template.id} className="p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="truncate font-semibold">{template.title}</p><p className="text-xs text-slate-500">{template.desc} · {template.owner === "system" ? tr("Жүйелік үлгі") : template.owner || tr("Иесі белгісіз")}</p></div><div className="flex flex-wrap gap-2"><button type="button" aria-expanded={previewTemplateId === template.id} onClick={() => setPreviewTemplateId(current => current === template.id ? null : template.id)} className={`${button} border border-slate-200 bg-white`}>{tr(previewTemplateId === template.id ? "Алдын ала қарауды жабу" : "Алдын ала қарау")}</button><button type="button" onClick={() => setTemplateEdit({ id: template.id, title: template.title, desc: template.desc, body: template.body })} className={`${button} border border-slate-200 bg-white`}>{tr("Өңдеу")}</button>{(template.owner !== "system" || props.sessionUser?.role === "admin") && <button type="button" onClick={() => { if (window.confirm(`${tr("Осы үлгіні өшіргіңіз келе ме?")}\n\n${template.title}`)) void props.deleteTemplate(template).then(() => props.refreshTemplates()); }} className={`${button} border border-rose-200 bg-white text-rose-700`}>{tr("Өшіру")}</button>}</div></div>{previewTemplateId === template.id && <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-4"><p className="mb-2 text-xs font-semibold text-slate-500">{tr("Үлгі мазмұны")}</p><article className={`document-preview max-h-80 overflow-auto rounded-lg border-t-4 bg-white p-5 text-sm leading-7 text-slate-700 ${template.design?.theme === "modern" ? "font-sans" : template.design?.theme === "minimal" ? "font-serif" : "font-serif"}`} style={{ borderTopColor: template.design?.accent || "#2563eb" }}><h3 className="mb-2 text-lg font-bold" style={{ color: template.design?.accent || "#2563eb" }}>{template.title}</h3><p className="mb-4 text-xs text-slate-500">{template.desc}</p><div dangerouslySetInnerHTML={{ __html: editorHtmlFromText(template.body || "") }}/></article></div>}</div>)}{!visibleTemplates.length && <p className="p-6 text-center text-sm text-slate-500">{tr("Сүзгіге сай үлгі табылмады")}</p>}</div></>; })()}</section>
      <section className={`${card} space-y-4`}><div><h2 className="text-lg font-semibold">{tr("Бекітуді тексеру")}</h2><p className="mt-1 text-sm text-slate-500">{tr("Бекітуге жіберілген құжаттар мен қатысушылардың шешімдері.")}</p></div><div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3">{tr("Құжат")}</th><th className="p-3">{tr("Жіберген")}</th><th className="p-3">{tr("Күйі")}</th><th className="p-3">{tr("Бекітушілер")}</th><th className="p-3">{tr("Күні")}</th></tr></thead><tbody className="divide-y divide-slate-100">{approvalRows.map(flow => <tr key={flow.id}><td className="p-3"><span className="block font-medium">{flow.title}</span><span className="text-xs text-slate-400">v{flow.version}</span></td><td className="p-3">{flow.owner}</td><td className="p-3">{tr(flow.status === "pending" ? "Күтуде" : flow.status === "approved" ? "Бекітілді" : flow.status === "rejected" ? "Қабылданбады" : flow.status)}</td><td className="p-3">{flow.steps.map(step => `${step.email} · ${tr(step.decision === "pending" ? "Күтуде" : step.decision === "approved" ? "Бекітті" : "Қабылдамады")}`).join(", ")}</td><td className="p-3 text-xs text-slate-500">{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(flow.requestedAt))}</td></tr>)}</tbody></table>{!approvalRows.length && <p className="p-6 text-center text-sm text-slate-500">{tr("Бекітуге жіберілген құжаттар жоқ")}</p>}</div></section>
    </div>}
    {adminSection === "audit" && <section className={`${card} space-y-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">{tr("Әкімші аудиті")}</h2><p className="mt-1 text-sm text-slate-500">{tr("Жүйеде тіркелген соңғы әрекеттер. IP мекенжай бұл жүйеде журналға жазылмайды.")}</p></div><a href={`/api/admin/audit?${new URLSearchParams({ q: auditQuery, type: auditTypeFilter, period: auditPeriod, export: "csv" })}`} className={`${button} border border-slate-200 bg-white`}>{tr("CSV экспорттау")}</a></div>
      {recordsError && <p role="alert" className="text-sm text-rose-600">{tr(recordsError)}</p>}
      <AdminAuditSummary rows={auditRows}/>
      <div className="grid gap-3 md:grid-cols-[minmax(220px,1fr)_220px_180px]">
        <input aria-label={tr("Аудит журналынан іздеу")} placeholder={tr("Әрекетті немесе пайдаланушыны іздеу")} value={auditQuery} onChange={event => setAuditQuery(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"/>
        <select aria-label={tr("Әрекет түрі") } value={auditTypeFilter} onChange={event => setAuditTypeFilter(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"><option value="all">{tr("Барлық әрекеттер")}</option>{auditTypes.map(type => <option key={type} value={type}>{tr(type)}</option>)}</select>
        <select aria-label={tr("Кезең") } value={auditPeriod} onChange={event => setAuditPeriod(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"><option value="all">{tr("Барлық кезең")}</option><option value="day">{tr("Соңғы 24 сағат")}</option><option value="week">{tr("Соңғы 7 күн")}</option><option value="month">{tr("Соңғы 30 күн")}</option></select>
      </div>
      <div className="flex items-center justify-between text-xs text-slate-500"><span>{tr("Көрсетілген жазба")}: {visibleAuditRows.length} / {auditTotal}</span>{(auditSearch || auditTypeFilter !== "all" || auditPeriod !== "all") && <button type="button" onClick={() => { setAuditQuery(""); setAuditTypeFilter("all"); setAuditPeriod("all"); }} className="font-semibold text-blue-600 hover:underline">{tr("Сүзгілерді тазалау")}</button>}</div>
      {visibleAuditRows.length ? <ul className="divide-y divide-slate-100">{visibleAuditRows.map(entry => <li key={String(entry.id)} className="flex flex-wrap items-start justify-between gap-3 py-3"><div><p className="text-sm font-semibold">{String(entry.actor)} <span className="font-normal text-slate-500">· {tr(String(entry.type))}</span></p><p className="mt-1 text-sm">{translateAuditLabel(String(entry.title), tr, locale)}</p><p className="mt-1 text-xs text-slate-500">{String(entry.details).split(" · ").map(part => translateAuditLabel(part, tr, locale)).join(" · ")}</p></div><time className="text-xs text-slate-400" dateTime={String(entry.at)}>{formatRelativeTime(String(entry.at), locale)}</time></li>)}</ul> : <p className="py-8 text-center text-sm text-slate-500">{auditRows.length ? tr("Сүзгіге сай әрекет жоқ") : tr("Әзірге тіркелген әрекет жоқ")}</p>}
      <div className="flex items-center justify-between text-sm"><span className="text-slate-500">{tr("Бет")}: {auditPage} / {Math.max(1, Math.ceil(auditTotal / 25))}</span><div className="flex gap-2"><button disabled={auditPage <= 1} onClick={() => setAuditPage(page => page - 1)} className="rounded-lg border border-slate-200 px-3 py-2 disabled:opacity-50">{tr("Алдыңғы")}</button><button disabled={auditPage >= Math.ceil(auditTotal / 25)} onClick={() => setAuditPage(page => page + 1)} className="rounded-lg border border-slate-200 px-3 py-2 disabled:opacity-50">{tr("Келесі")}</button></div></div>
    </section>}

    {adminSection === "settings" && <AdminSettings setNotice={props.setNotice}/>}

    {adminSection === "users" && !profileTarget && <section className={`${card} space-y-4`}>
      <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-semibold">{tr("Пайдаланушылар және қолжетімділік")}</h2><p className="mt-1 text-sm text-slate-500">{tr("Рөлді өзгертіңіз немесе бөлімдерге берілетін рұқсатты баптаңыз.")}</p></div><div className="flex items-center gap-3"><span className="text-xs text-slate-400">{tr("Көрсетілгені")}: {filtered.length} / {userTotal}</span><button onClick={() => { setUserRevision(value => value + 1); void props.refreshUsers().catch(error => props.setNotice(error instanceof Error ? tr(error.message) : tr("Пайдаланушылар тізімін жаңарту мүмкін болмады"))); }} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">{tr("Тізімді жаңарту")}</button><a href={`/api/users?${new URLSearchParams({ q: query, role: roleFilter, status: statusFilter, account: accountFilter, sort: sortBy, export: "csv" })}`} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">{tr("CSV экспорттау")}</a></div></div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5"><label className="relative"><Icon name="search" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400"/><input value={query} onChange={event => setQuery(event.target.value)} placeholder={tr("Аты немесе email бойынша іздеу")} className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3 text-sm outline-none focus:border-blue-500"/></label><select aria-label={tr("Рөл бойынша сүзу")} value={roleFilter} onChange={event => setRoleFilter(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"><option value="all">{tr("Барлық рөлдер")}</option><option value="admin">{tr("Әкімші")}</option><option value="employee">{tr("Қызметкер")}</option><option value="user">{tr("Пайдаланушы")}</option></select><select aria-label={tr("Email күйі бойынша сүзу")} value={statusFilter} onChange={event => setStatusFilter(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"><option value="all">{tr("Барлық email күйлері")}</option><option value="verified">{tr("Расталған")}</option><option value="unverified">{tr("Расталмаған")}</option></select><select aria-label={tr("Аккаунт күйі бойынша сүзу")} value={accountFilter} onChange={event => setAccountFilter(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"><option value="all">{tr("Барлық аккаунт күйі")}</option><option value="active">{tr("Белсенді аккаунт")}</option><option value="suspended">{tr("Тоқтатылған аккаунт")}</option></select><select aria-label={tr("Сұрыптау тәсілі")} value={sortBy} onChange={event => setSortBy(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"><option value="name">{tr("Аты бойынша")}</option><option value="role">{tr("Рөлі: өсу ретімен")}</option><option value="role-desc">{tr("Рөлі: кему ретімен")}</option><option value="status">{tr("Күйі: расталған алдымен")}</option><option value="status-desc">{tr("Күйі: расталмаған алдымен")}</option></select></div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3"><span className="text-sm text-slate-600">{tr("Таңдалды")}: {selectedUserEmails.length}</span><div className="flex flex-wrap gap-2"><button type="button" disabled={!selectedUserEmails.length || saving === "bulk"} onClick={() => void bulkAccountAction("suspend")} className="rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 disabled:opacity-50">{tr("Таңдалғандарды тоқтату")}</button><button type="button" disabled={!selectedUserEmails.length || saving === "bulk"} onClick={() => void bulkAccountAction("restore")} className="rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs font-semibold text-emerald-700 disabled:opacity-50">{tr("Таңдалғандарды қайта қосу")}</button></div></div>
      <div className="overflow-hidden rounded-xl border border-slate-200">
        <div className="hidden grid-cols-[minmax(220px,1fr)_150px_150px_190px] gap-3 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-500 md:grid"><span>{tr("Пайдаланушы")}</span><span>{tr("Рөлі")}</span><span>{tr("Аккаунт күйі")}</span><span className="text-right">{tr("Құқықтар")}</span></div>
        {filtered.map(user => {
          const permissions = user.role === "admin" ? accessModules : user.permissions || accessModules;
          const isExpanded = expanded === user.email;
          return <div key={user.email} className="border-t border-slate-100 first:border-t-0">
            <label className="flex items-center gap-2 px-4 pt-3 text-xs text-slate-500"><input type="checkbox" disabled={user.email === props.sessionUser?.email} checked={selectedUserEmails.includes(user.email)} onChange={event => setSelectedUserEmails(current => event.target.checked ? [...new Set([...current, user.email])] : current.filter(email => email !== user.email))} className="size-4 accent-blue-600 disabled:opacity-50"/>{tr("Таңдау")}</label>
            <div className="grid items-center gap-3 px-4 py-4 md:grid-cols-[minmax(220px,1fr)_150px_150px_190px]">
              <button onClick={() => setProfileTarget(user)} aria-label={`${user.name}: ${tr("профиль шолуын ашу")}`} className="group flex min-w-0 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-blue-100 to-indigo-100 text-sm font-bold text-blue-700 ring-2 ring-white shadow-sm transition group-hover:scale-105 group-hover:shadow-md">{user.avatar ? <img src={user.avatar} alt="" className="size-full object-cover"/> : user.name.trim().slice(0, 1).toLocaleUpperCase()}</span><span className="min-w-0"><span className="block truncate text-sm font-semibold group-hover:text-blue-700">{user.name}</span><span className="block truncate font-mono text-xs text-slate-400">{user.email}</span><span className="block truncate text-xs text-slate-500">{[user.position, user.company].filter(Boolean).join(" · ") || tr("Компания/лауазым көрсетілмеген")}</span><span className="block truncate text-xs text-slate-400">{tr("Сессиялар")}: {user.activeSessionCount || 0}{user.lastSessionAt ? ` · ${formatRelativeTime(user.lastSessionAt, locale)}` : ""}</span></span></button>
              <select aria-label={`${user.name} ${tr("рөлі")}`} value={user.role} disabled={user.email === props.sessionUser?.email || saving === `role:${user.email}`} onChange={event => void changeUserRole(user.email, event.target.value)} className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm disabled:opacity-60"><option value="user">{tr(roleKey("user"))}</option><option value="employee">{tr(roleKey("employee"))}</option><option value="admin">{tr(roleKey("admin"))}</option></select>
              <span className={`inline-flex w-fit items-center gap-2 rounded-full px-2.5 py-1 text-xs font-medium ${user.emailVerified ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}><span className={`size-1.5 rounded-full ${user.emailVerified ? "bg-emerald-500" : "bg-amber-500"}`}/>{tr(user.emailVerified ? "Расталған" : "Расталмаған")}</span>
              <div className="flex items-center justify-between gap-2 md:justify-end"><span className="text-xs text-slate-500">{user.role === "admin" ? tr("Толық рұқсат") : tr("{count} бөлім", { count: permissions.length })}</span><button onClick={() => setExpanded(isExpanded ? null : user.email)} aria-expanded={isExpanded} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">{tr(isExpanded ? "Жабу" : "Қолжетімділік")}</button></div>
            </div>
            {isExpanded && <div className="border-t border-slate-100 bg-slate-50/70 p-4"><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold">{tr("Бөлімдерге қолжетімділік")}</h3><p className="mt-1 text-xs text-slate-500">{tr(user.role === "admin" ? "Әкімші барлық бөлімге толық қол жеткізеді." : "Рұқсатты алып тастасаңыз, бөлім мәзірден жасырылады және API арқылы ашылмайды.")}</p></div>{saving === user.email && <span role="status" className="text-xs text-blue-600">{tr("Сақталуда…")}</span>}{permissionState[user.email] === "saved" && <span role="status" className="text-xs text-emerald-700">{tr("Сақталды")}</span>}</div>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{accessModules.map(module => <label key={module} className={`flex items-start gap-3 rounded-xl border bg-white p-3 ${user.role === "admin" ? "border-slate-200 opacity-70" : "border-slate-200 hover:border-blue-200"}`}><input type="checkbox" checked={permissions.includes(module)} disabled={user.role === "admin" || saving === user.email} onChange={event => void updatePermissions(user.email, event.target.checked ? [...permissions, module] : permissions.filter(value => value !== module))} className="mt-1 size-4 accent-blue-600"/><span><b className="block text-xs font-semibold">{tr(moduleMeta[module].label)}</b><span className="mt-1 block text-[11px] leading-4 text-slate-500">{tr(moduleMeta[module].description)}</span></span></label>)}</div>
              {permissionErrors[user.email] && <p role="alert" className="mb-3 text-xs text-rose-700">{tr("Қате")}: {permissionErrors[user.email]}</p>}
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"><div><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${user.suspendedAt ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>{tr(user.suspendedAt ? "Тоқтатылған" : "Белсенді")}</span><p className="mt-2 text-xs text-slate-500">{tr("Белсенді сессиялар")}: {user.activeSessionCount || 0}{user.lastSessionAt ? ` · ${tr("Белсенді сессия басталды")}: ${new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(user.lastSessionAt))}` : ""}</p></div><button disabled={saving === `account:${user.email}` || user.email === props.sessionUser?.email} onClick={() => user.suspendedAt ? void setAccountSuspended(user.email, false) : setSuspensionTarget(user)} className={`rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50 ${user.suspendedAt ? "border-emerald-200 text-emerald-700 hover:bg-emerald-50" : "border-rose-200 text-rose-700 hover:bg-rose-50"}`}>{tr(saving === `account:${user.email}` ? "Сақталуда…" : user.suspendedAt ? "Аккаунтты қайта қосу" : "Аккаунтты уақытша тоқтату")}</button></div><div className="mt-5 flex justify-end"><button disabled={!!user.suspendedAt || openingAccount === user.email || user.email === props.sessionUser?.email} onClick={() => void openAccount(user.email)} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50"><Icon name="users" className="size-4"/>{tr(openingAccount === user.email ? "Ашылуда…" : "Аккаунт ретінде көру")}</button></div><div className="mt-4 grid gap-4 lg:grid-cols-2"><section className="rounded-xl border border-slate-200 bg-white p-4"><div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-semibold">{tr("Соңғы әрекеттер")}</h3><span className="text-xs text-slate-400">{user.activity?.length || 0}</span></div><ul className="divide-y divide-slate-100">{user.activity?.slice(0, 8).map((entry, index) => <li key={`${entry.title}-${index}`} className="py-2"><p className="text-sm font-medium">{translateAuditLabel(entry.type, tr, locale)} · {translateAuditLabel(entry.title, tr, locale)}</p><p className="mt-0.5 text-xs text-slate-500">{entry.meta}</p></li>)}</ul>{!user.activity?.length && <p className="py-3 text-sm text-slate-500">{tr("Әзірге әрекеттер жоқ")}</p>}</section><section className="rounded-xl border border-slate-200 bg-white p-4"><div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-semibold">{tr("Құжаттар")}</h3><span className="text-xs text-slate-400">{user.documents?.length || 0}</span></div><ul className="divide-y divide-slate-100">{user.documents?.slice(0, 8).map(document => <li key={document.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0"><span className="block truncate text-sm font-medium">{document.title}</span><span className="text-xs text-slate-500">{tr(document.source === "upload" ? "Жүктелген файл" : "Редакторда жасалған")}</span></span><time className="shrink-0 text-xs text-slate-400">{new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(document.updatedAt))}</time></li>)}</ul>{!user.documents?.length && <p className="py-3 text-sm text-slate-500">{tr("Құжаттар жоқ")}</p>}</section></div>
            </div>}
          </div>;
        })}
        {userLoading && <div role="status" className="p-4 text-sm text-slate-500">{tr("Жүктелуде…")}</div>}
        {recordsError && <div role="alert" className="p-4 text-sm text-rose-600">{tr(recordsError)}</div>}
        {!userLoading && !filtered.length && <div className="p-10 text-center text-sm text-slate-500">{tr("Іздеу шартына сай пайдаланушы табылмады.")}</div>}
      </div>
      <div className="flex items-center justify-between text-sm"><span className="text-slate-500">{tr("Бет")}: {userPage} / {Math.max(1, Math.ceil(userTotal / 20))} · {tr("Барлығы")}: {userTotal}</span><div className="flex gap-2"><button disabled={userPage <= 1 || userLoading} onClick={() => setUserPage(page => page - 1)} className={`${button} border border-slate-200 bg-white disabled:opacity-50`}>{tr("Алдыңғы")}</button><button disabled={userPage >= Math.ceil(userTotal / 20) || userLoading} onClick={() => setUserPage(page => page + 1)} className={`${button} border border-slate-200 bg-white disabled:opacity-50`}>{tr("Келесі")}</button></div></div>
    </section>}
    {profileTarget && <div className="page-enter w-full"><section aria-labelledby="user-profile-title" className="mx-auto w-full max-w-5xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm"><div className="relative overflow-hidden bg-gradient-to-br from-slate-950 via-blue-950 to-indigo-900 p-6 text-white sm:p-8"><div aria-hidden="true" className="pointer-events-none absolute -right-8 -top-16 size-52 rounded-full bg-blue-400/20 blur-3xl animate-pulse"/><div className="relative flex items-start justify-between gap-4"><div className="flex min-w-0 items-center gap-4"><span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/15 text-xl font-bold ring-2 ring-white/30">{profileTarget.avatar ? <img src={profileTarget.avatar} alt="" className="size-full object-cover"/> : profileTarget.name.trim().slice(0, 1).toLocaleUpperCase()}</span><div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-[.18em] text-blue-200">{tr("Пайдаланушы профилі")}</p><h2 id="user-profile-title" className="mt-1 truncate text-2xl font-bold">{profileTarget.name}</h2><p className="mt-1 truncate font-mono text-sm text-blue-100/80">{profileTarget.email}</p></div></div><button ref={profileCloseRef} type="button" onClick={() => setProfileTarget(null)} aria-label={tr("Жабу")} className="rounded-xl border border-white/20 bg-white/10 p-2 text-white hover:bg-white/20"><Icon name="close" className="size-5"/></button></div></div><div className="space-y-5 p-5 sm:p-7"><div className="flex flex-wrap gap-2"><span className="rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700">{tr(roleKey(profileTarget.role))}</span><span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${profileTarget.suspendedAt ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>{tr(profileTarget.suspendedAt ? "Тоқтатылған" : "Белсенді")}</span><span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${profileTarget.emailVerified ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{tr(profileTarget.emailVerified ? "Email расталған" : "Email расталмаған")}</span></div><div className="grid gap-3 sm:grid-cols-2"><div className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><p className="text-xs text-slate-500">{tr("Компания")}</p><p className="mt-1 font-semibold">{profileTarget.company || "—"}</p></div><div className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><p className="text-xs text-slate-500">{tr("Лауазымы")}</p><p className="mt-1 font-semibold">{profileTarget.position || "—"}</p></div><div className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><p className="text-xs text-slate-500">{tr("Қолжетімді бөлімдер")}</p><p className="mt-1 font-semibold">{profileTarget.role === "admin" ? tr("Толық рұқсат") : tr("{count} бөлім", { count: (profileTarget.permissions || accessModules).length })}</p></div><div className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><p className="text-xs text-slate-500">{tr("Белсенді сессиялар")}</p><p className="mt-1 font-semibold">{profileTarget.activeSessionCount || 0}{profileTarget.lastSessionAt ? <span className="mt-1 block text-xs font-normal text-slate-500">{tr("Соңғы белсенділік")}: {formatRelativeTime(profileTarget.lastSessionAt, locale)}</span> : null}</p></div></div><div className="grid gap-4 md:grid-cols-2"><section className="rounded-2xl border border-slate-200 p-4"><div className="mb-3 flex items-center justify-between"><h3 className="font-semibold">{tr("Құжаттары")}</h3><span className="rounded-full bg-slate-100 px-2 py-1 text-xs">{profileTarget.documents?.length || 0}</span></div><ul className="divide-y divide-slate-100">{profileTarget.documents?.slice(0, 5).map(document => <li key={document.id} className="py-2"><p className="truncate text-sm font-medium">{document.title}</p><p className="mt-0.5 text-xs text-slate-500">{tr(document.source === "upload" ? "Жүктелген файл" : "Редакторда жасалған")} · {formatRelativeTime(document.updatedAt, locale)}</p></li>)}</ul>{!profileTarget.documents?.length && <p className="text-sm text-slate-500">{tr("Құжаттар жоқ")}</p>}</section><section className="rounded-2xl border border-slate-200 p-4"><div className="mb-3 flex items-center justify-between"><button type="button" onClick={() => { setAuditQuery(profileTarget.email); setAuditTypeFilter("all"); setAuditPeriod("all"); setProfileTarget(null); setAdminSection("audit"); }} className="text-left font-semibold hover:text-blue-600" aria-label={tr("Барлық әрекеттерді ашу")}>{tr("Соңғы әрекеттер")}</button><span className="rounded-full bg-slate-100 px-2 py-1 text-xs">{profileTarget.activity?.length || 0}</span></div><ul className="divide-y divide-slate-100">{profileTarget.activity?.slice(0, 5).map((entry, index) => <li key={`${entry.title}-${index}`} className="py-2"><p className="text-sm font-medium">{translateAuditLabel(entry.type, tr, locale)} · {translateAuditLabel(entry.title, tr, locale)}</p><p className="mt-0.5 text-xs text-slate-500">{entry.meta}</p></li>)}</ul>{!profileTarget.activity?.length && <p className="text-sm text-slate-500">{tr("Әзірге әрекеттер жоқ")}</p>}<button type="button" onClick={() => { setAuditQuery(profileTarget.email); setAuditTypeFilter("all"); setAuditPeriod("all"); setProfileTarget(null); setAdminSection("audit"); }} className="mt-3 text-sm font-semibold text-blue-600 hover:underline">{tr("Барлық әрекеттерді ашу")}</button></section></div><div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" onClick={async () => { const response = await fetch("/api/admin/password-reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: profileTarget.email }) }); const data = await response.json(); props.setNotice(tr(response.ok ? "Құпиясөзді жаңарту нұсқаулығы email-ға жіберілді." : data.error || "Қалпына келтіру сұрауы орындалмады")); }} className={`${button} border border-amber-200 bg-white text-amber-800`}>{tr("Құпиясөзді жаңарту сілтемесін жіберу")}</button><button type="button" onClick={() => { setProfileTarget(null); setAdminSection("users"); }} className={`${button} border border-slate-200 bg-white`}>{tr("Пайдаланушыларды сүзу")}</button><button type="button" onClick={() => { const email = profileTarget.email; setQuery(email); setRoleFilter("all"); setStatusFilter("all"); setAccountFilter("all"); setSortBy("name"); setUserPage(1); setExpanded(email); setProfileTarget(null); setAdminSection("users"); }} className={`${button} border border-slate-200 bg-white`}>{tr("Қолжетімділікті басқару")}</button><button type="button" disabled={!!profileTarget.suspendedAt || openingAccount === profileTarget.email || profileTarget.email === props.sessionUser?.email} onClick={() => { const target = profileTarget; setProfileTarget(null); void openAccount(target.email); }} className={`${button} bg-blue-600 text-white disabled:opacity-50`}>{tr("Аккаунт ретінде көру")}</button></div></div></section></div>}
    {suspensionTarget && <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/40 p-4"><section role="dialog" aria-modal="true" aria-labelledby="suspend-user-title" className={`${card} w-full max-w-md space-y-4`}><div><h2 id="suspend-user-title" className="text-lg font-semibold">{tr("Аккаунтты тоқтатуды растаңыз")}</h2><p className="mt-2 text-sm text-slate-500">{tr("{name} аккаунтын уақытша тоқтатқыңыз келе ме?", { name: suspensionTarget.name })}</p><p className="mt-2 text-xs text-slate-500">{tr("Оның белсенді сессиялары жабылады және жүйеге кіре алмайды.")}</p></div><div className="flex justify-end gap-2"><button type="button" onClick={() => setSuspensionTarget(null)} className={`${button} border border-slate-200 bg-white`}>{tr("Болдырмау")}</button><button type="button" onClick={() => { const target = suspensionTarget; setSuspensionTarget(null); void setAccountSuspended(target.email, true); }} className={`${button} bg-rose-600 text-white`}>{tr("Тоқтату")}</button></div></section></div>}
  </div>;
}

