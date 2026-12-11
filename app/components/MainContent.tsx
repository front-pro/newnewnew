"use client";

import { useLanguage } from "./LanguageProvider";
import AccountSettingsPage from "./AccountSettingsPage";
import AdminPanel from "./AdminPanel";
import AnalysisPage from "./AnalysisPage";
import ApprovalInbox from "./ApprovalInbox";
import CompaniesPage from "./CompaniesPage";
import CompanyWorkspacePage from "./CompanyWorkspacePage";
import Dashboard from "./Dashboard";
import DocumentsPage from "./DocumentsPage";
import EditorPage from "./EditorPage";
import HistoryPage from "./HistoryPage";
import Icon from "./Icon";
import TemplatesPage from "./TemplatesPage";
import ProjectsPage from "./ProjectsPage";
import TemplateDesignerPage from "./TemplateDesignerPage";
import type { WorkspaceProps } from "./workspace-context";
import { canAccessModule, type AccessModule } from "../lib/access-control";

export default function MainContent({ props }: { props: WorkspaceProps }) {
  const { tab, sessionUser, setNotice } = props;
  const { tr } = useLanguage();
  const requiredModule: Partial<Record<string, AccessModule>> = { dashboard: "dashboard", compare: "compare", documents: "documents", templates: "templates", "template-editor": "templates", editor: "editor", history: "history", approvals: "approvals", company: "company" };
  const denied = !!sessionUser && !!requiredModule[tab] && !canAccessModule(sessionUser, requiredModule[tab]!);

  return <main className={tab === "company" ? "page-enter" : "mx-auto max-w-7xl page-enter space-y-6 px-4 py-7 md:px-8"}>
    {props.canGoBack && <button onClick={props.goBackTab} aria-label={tr("Алдыңғы бетке қайту")} title={tr("Алдыңғы бетке қайту")} className="group -ml-1 inline-flex size-9 items-center justify-center rounded-lg text-slate-600 transition hover:bg-white hover:text-blue-600 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><Icon name="arrowLeft" className="size-5 transition-transform group-hover:-translate-x-0.5"/></button>}
    {denied && <section role="alert" className="mx-auto max-w-2xl rounded-2xl border border-rose-200 bg-white p-8 text-center"><h1 className="text-xl font-bold">{tr("Рұқсат жоқ")}</h1><p className="mt-2 text-sm text-slate-500">{tr("Бұл бөлімге қол жеткізуге рұқсат жоқ")}</p></section>}
    {!denied && tab === "dashboard" && <Dashboard key={sessionUser?.id || "guest"} props={props} />}
    {!denied && tab === "documents" && <DocumentsPage key={sessionUser?.id || "guest"} props={props} />}
    {!denied && tab === "company" && (props.activeWorkspaceId ? <CompanyWorkspacePage key={`${props.activeWorkspaceId}:${props.workspaces.find(item => item.id === props.activeWorkspaceId)?.role || "loading"}`} props={props} /> : <CompaniesPage user={sessionUser} setNotice={setNotice} onWorkspaceCreated={workspace => { props.setWorkspaces(current => [...current.filter(item => item.id !== workspace.id), workspace]); props.setActiveWorkspaceId(workspace.id); props.setTab("company"); }} />)}
    {!denied && tab === "projects" && <ProjectsPage props={props} />}
    {!denied && tab === "compare" && <AnalysisPage props={props} />}
    {!denied && tab === "templates" && <TemplatesPage props={props} />}
    {!denied && tab === "template-editor" && <TemplateDesignerPage props={props} />}
    {!denied && tab === "editor" && sessionUser && <EditorPage key={`${props.documentId || "new"}-${props.editorKey}`} props={props} />}
    {!denied && tab === "editor" && !sessionUser && <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center"><h1 className="text-xl font-bold">{tr("Редактор жабық")}</h1><p className="my-2 text-sm text-slate-500">{tr("Құжаттарды өңдеу және сақтау үшін жүйеге кіріңіз.")}</p><button onClick={() => props.setAuthMode("login")} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white">{tr("Кіру")}</button></section>}
    {!denied && tab === "history" && <HistoryPage props={props} />}
    {!denied && tab === "approvals" && sessionUser && <ApprovalInbox setNotice={setNotice} onAddDocument={() => props.setTab("documents")} />}
    {tab === "profile" && <AccountSettingsPage props={props} />}
    {(["users", "admin-analytics", "admin-users", "admin-roles", "admin-documents", "admin-document-viewer", "admin-templates", "admin-audit", "admin-settings"] as string[]).includes(tab) && <AdminPanel key={tab} props={props} />}
  </main>;
}
