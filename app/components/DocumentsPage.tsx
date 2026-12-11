"use client";
import DocumentDownloads from "./DocumentDownloads";
import Icon from "./Icon";
import Skeleton from "./Skeleton";
import { useLanguage } from "./LanguageProvider";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { getDocumentDeadlineStatus, type DocumentDetail, type DocumentSummary } from "../lib/documents";
import { editorHtmlToText } from "../lib/editor-content";
import type { ObligationSuggestion } from "../lib/obligations";
import { readDocumentFile } from "../lib/read-document";
import { button, card } from "./styles";
import type { WorkspaceProps } from "./workspace-context";
import { compareLines } from "../lib/diff";
const field = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100";
const secondary = `${button} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;
const extension = (title: string) => title.includes(".") ? title.split(".").pop()!.toUpperCase().slice(0, 8) : "TXT";
type Comment = { id: string; author: string; text: string; createdAt: string; clause?: string; version?: number };
type ApprovalView = { id: string; version: number; status: string; steps: { email: string; decision: string; reason?: string }[] };
type SharedDocument = DocumentDetail & { permission?: "owner" | "editor" | "commenter" | "viewer"; shares?: { email: string; permission: "viewer" | "commenter" | "editor" }[]; groupShares?: { groupId: string; name: string; permission: "viewer" | "commenter" | "editor" }[]; approvalId?: string; approval?: ApprovalView };
type TrashedDocument = DocumentSummary & { deletedAt: string };
export default function DocumentsPage({ props, workspaceScope }: {
    props: WorkspaceProps;
    workspaceScope?: string | null;
}) {
    const { tr, locale } = useLanguage();
    const date = (value: string) => value ? new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(value)) : tr("Күні белгісіз");
    const size = (bytes: number) => `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / 1024)} ${tr("КБ")}`;
    const { sessionUser, setAuthMode, newDocument, openDocument, onDocumentsSaved, onDocumentDeleted, downloadText, setNotice } = props;
    const [documents, setDocuments] = useState<DocumentSummary[]>([]);
    const [trashDocuments, setTrashDocuments] = useState<TrashedDocument[]>([]);
    const [showTrash, setShowTrash] = useState(false);
    const [workspaces, setWorkspaces] = useState<{ id: string; name: string }[]>([]);
    const [targetWorkspace, setTargetWorkspace] = useState("");
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [reload, setReload] = useState(0);
    useEffect(() => { const sync = () => setReload(value => value + 1); window.addEventListener("platform:data-changed", sync); return () => window.removeEventListener("platform:data-changed", sync); }, []);
    const [query, setQuery] = useState("");
    const [folder, setFolder] = useState("all"), [favorites, setFavorites] = useState(false), [clause, setClause] = useState("");
    const [source, setSource] = useState("all");
    const [fromDate, setFromDate] = useState(""), [toDate, setToDate] = useState("");
    const [versions, setVersions] = useState("all");
    const [sort, setSort] = useState("recent");
    const [uploading, setUploading] = useState(false);
    const [openingId, setOpeningId] = useState<string | null>(null);
    const [selected, setSelected] = useState<SharedDocument | null>(null);
    const [snapshotNumber, setSnapshotNumber] = useState<number | null>(null);
    const [baselineNumber, setBaselineNumber] = useState<number | null>(null);
    const [comments, setComments] = useState<Comment[]>([]), [commentText, setCommentText] = useState("");
    const [obligationSuggestions, setObligationSuggestions] = useState<ObligationSuggestion[]>([]), [addingObligation, setAddingObligation] = useState("");
    const [shareEmail, setShareEmail] = useState(""), [sharePermission, setSharePermission] = useState<"viewer" | "commenter" | "editor">("viewer");
    const [sharePreview, setSharePreview] = useState<{ exists: boolean; member: boolean; current: string } | null>(null);
    const [shareGroupId, setShareGroupId] = useState(""), [shareGroupPermission, setShareGroupPermission] = useState<"viewer" | "commenter" | "editor">("viewer"), [companyGroups, setCompanyGroups] = useState<{ id: string; name: string }[]>([]), [groupsWorkspaceId, setGroupsWorkspaceId] = useState("");
    const [approverEmails, setApproverEmails] = useState("");
    const searchInputRef = useRef<HTMLInputElement>(null);
    const uploadInputRef = useRef<HTMLInputElement>(null);
    const selectedId = selected?.id, selectedPermission = selected?.permission;
    const availableCompanyGroups = groupsWorkspaceId === selected?.workspaceId ? companyGroups : [];
    useEffect(() => {
        if (!selectedId) return;
        let cancelled = false;
        fetch(`/api/documents/${encodeURIComponent(selectedId)}/comments`, { cache: "no-store" }).then(async response => {
            const data = await response.json();
            if (response.ok && !cancelled) setComments(data);
        }).catch(() => {});
        fetch(`/api/documents/${encodeURIComponent(selectedId)}/obligations`, { cache: "no-store" }).then(async response => {
            const data = await response.json();
            if (response.ok && !cancelled) { setObligationSuggestions(data.suggestions || []); setSelected(current => current?.id === selectedId ? { ...current, obligations: data.items || [] } : current); }
        }).catch(() => {});
        if (selectedPermission === "owner") fetch(`/api/documents/${encodeURIComponent(selectedId)}/shares`, { cache: "no-store" }).then(async response => {
            const data = await response.json();
            if (response.ok && !cancelled) setSelected(current => current?.id === selectedId ? { ...current, shares: data } : current);
        }).catch(() => {});
        if (selectedPermission === "owner" && selected?.workspaceId) {
            fetch(`/api/documents/${encodeURIComponent(selectedId)}/group-shares`, { cache: "no-store" }).then(async response => {
                const data = await response.json();
                if (response.ok && !cancelled) setSelected(current => current?.id === selectedId ? { ...current, groupShares: data } : current);
            }).catch(() => {});
            fetch(`/api/workspaces/${encodeURIComponent(selected.workspaceId)}/groups`, { cache: "no-store" }).then(async response => {
                const data = await response.json();
                if (response.ok && !cancelled) { setCompanyGroups(data); setGroupsWorkspaceId(selected.workspaceId!); }
            }).catch(() => {});
        }
        return () => { cancelled = true; };
    }, [selectedId, selectedPermission, selected?.workspaceId]);
    async function addObligation(suggestion: ObligationSuggestion) {
      if (!selected) return;
      setAddingObligation(suggestion.dueDate + suggestion.type);
      try {
        const response = await fetch(`/api/documents/${encodeURIComponent(selected.id)}/obligations`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(suggestion) });
        const data = await response.json(); if (!response.ok) throw new Error(data.error || tr("Тапсырманы сақтау мүмкін болмады."));
        setSelected(current => current?.id === selected.id ? { ...current, obligations: data.items } : current);
        setObligationSuggestions(current => current.filter(item => !(item.dueDate === suggestion.dueDate && item.type === suggestion.type)));
        setNotice(tr("Міндеттеме күнтізбеге қосылды."));
      } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Қате шықты")); }
      finally { setAddingObligation(""); }
    }
    async function updateTask(id: string, status: "open" | "done", responsible?: string) {
      if (!selected) return;
      const response = await fetch(`/api/documents/${encodeURIComponent(selected.id)}/obligations`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status, responsible }) });
      const data = await response.json();
      if (!response.ok) { setNotice(tr(data.error || "Тапсырманы жаңарту мүмкін болмады.")); return; }
      setSelected(current => current?.id === selected.id ? { ...current, obligations: data.items } : current);
    }
    useEffect(() => {
        if (!sessionUser)
            return;
        const controller = new AbortController();
        fetch(`/api/documents?workspaceId=${encodeURIComponent(workspaceScope || "")}&q=${encodeURIComponent(query.trim())}`, { signal: controller.signal })
            .then(async (response) => {
            const data = await response.json();
            if (!response.ok)
                throw new Error(data.error || tr("Құжаттарды жүктеу мүмкін болмады."));
            setDocuments(data);
            setError("");
        })
            .catch(error => {
            if (!controller.signal.aborted)
                setError(error instanceof Error ? tr(error.message) : tr("Желі қатесі."));
        })
            .finally(() => {
            if (!controller.signal.aborted)
                setLoading(false);
        });
        return () => controller.abort();
    }, [sessionUser, reload, tr, workspaceScope, query]);
    useEffect(() => {
        if (!sessionUser) return;
        const controller = new AbortController();
        fetch(`/api/documents/trash?workspaceId=${encodeURIComponent(workspaceScope || "")}`, { cache: "no-store", signal: controller.signal }).then(async response => {
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || tr("Себетті жүктеу мүмкін болмады."));
            setTrashDocuments(data);
        }).catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? tr(error.message) : tr("Желі қатесі.")); });
        return () => controller.abort();
    }, [sessionUser, reload, tr, workspaceScope]);
    useEffect(() => {
        if (!sessionUser || workspaceScope !== undefined) return;
        const controller = new AbortController();
        fetch("/api/workspaces", { cache: "no-store", signal: controller.signal }).then(async response => {
            const data = await response.json();
            if (response.ok) setWorkspaces(data);
        }).catch(() => {});
        return () => controller.abort();
    }, [sessionUser, workspaceScope]);
    if (!sessionUser)
        return <section className={`${card} py-14 text-center`}>
    <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-blue-50 text-2xl" aria-hidden="true">▤</div>
    <h1 className="text-2xl font-bold">{tr("Құжаттар кітапханасы")}</h1>
    <p className="mx-auto mb-5 mt-2 max-w-md text-sm text-slate-500">{tr("Сақталған файлдар мен олардың нұсқаларын көру үшін жүйеге кіріңіз.")}</p>
    <button onClick={() => setAuthMode("login")} className={`${button} bg-blue-600 text-white`}>{tr("Жүйеге кіру")}</button>
  </section>;
    const filtered = documents.filter(document => (folder === "all" || (document.folder || "") === folder) && (!favorites || document.favorite) &&
        (!fromDate || document.updatedAt.slice(0, 10) >= fromDate) && (!toDate || document.updatedAt.slice(0, 10) <= toDate) &&
        (source === "all" || document.source === source) &&
        (versions === "all" || (versions === "multiple" ? document.versionCount > 1 : document.versionCount === 1))).sort((a, b) => sort === "name" ? a.title.localeCompare(b.title, locale) : sort === "oldest" ? a.updatedAt.localeCompare(b.updatedAt) : b.updatedAt.localeCompare(a.updatedAt));
    const totalVersions = documents.reduce((sum, document) => sum + document.versionCount, 0);
    const snapshot = selected?.versions.find(version => version.version === snapshotNumber);
    const baseline = selected?.versions.find(version => version.version === baselineNumber);
    const versionDiff = baseline && snapshot && baseline.version !== snapshot.version ? compareLines(editorHtmlToText(baseline.text), editorHtmlToText(snapshot.text)) : [];
    const hasFilters = !!query || folder !== "all" || favorites || source !== "all" || versions !== "all" || !!fromDate || !!toDate;
    const resetFilters = () => { setFolder("all"); setFavorites(false); setQuery(""); setSource("all"); setVersions("all"); setFromDate(""); setToDate(""); };
    async function organize(document: DocumentSummary, patch: { folder?: string; tags?: string[]; favorite?: boolean }) {
      try { const response = await fetch(`/api/documents/${encodeURIComponent(document.id)}/organization`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }); const data = await response.json(); if (!response.ok) throw Error(data.error); setDocuments(current => current.map(d => d.id === document.id ? { ...d, ...data } : d)); setSelected(current => current?.id === document.id ? { ...current, ...data } : current); }
      catch(e) { setNotice(e instanceof Error ? tr(e.message) : tr("Қате шықты")); }
    }
    async function saveDeadline(event: FormEvent<HTMLFormElement>) {
      event.preventDefault();
      if (!selected) return;
      const dueDate = String(new FormData(event.currentTarget).get("dueDate") || "") || null;
      try {
        const response = await fetch(`/api/documents/${encodeURIComponent(selected.id)}/metadata`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dueDate }) });
        const data = await response.json();
        if (!response.ok) throw Error(data.error);
        setSelected(current => current?.id === selected.id ? { ...current, ...data } : current);
        setDocuments(current => current.map(document => document.id === selected.id ? { ...document, ...data } : document));
        setNotice(tr("Құжат мерзімі сақталды."));
      } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Құжат мерзімін сақтау мүмкін болмады.")); }
    }
    async function changeVisibility(visibility: "workspace" | "private") {
      if (!selected) return;
      try {
        const response = await fetch(`/api/documents/${encodeURIComponent(selected.id)}/visibility`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ visibility }) });
        const data = await response.json(); if (!response.ok) throw new Error(data.error || tr("Құжаттың көріну күйін өзгерту мүмкін болмады."));
        setSelected(current => current?.id === selected.id ? { ...current, visibility: data.visibility } : current);
        setDocuments(current => current.map(document => document.id === selected.id ? { ...document, visibility: data.visibility } : document));
        setNotice(tr(visibility === "workspace" ? "Құжат компания мүшелеріне көрінетін болды." : "Құжат компания мүшелерінен жасырылды."));
      } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Құжаттың көріну күйін өзгерту мүмкін болмады.")); }
    }
    async function upload(event: ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file)
            return;
        setUploading(true);
        try {
            if (file.size > 10 * 1024 * 1024)
                throw new Error(tr("Файл 10 МБ-тан аспауы керек"));
            let ocrPages = 0;
            const text = await readDocumentFile(file, count => { ocrPages = count; });
            const selectedWorkspace = workspaceScope !== undefined ? workspaceScope || undefined : targetWorkspace || undefined;
            const response = await fetch("/api/documents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: file.name, text, source: "upload", workspaceId: selectedWorkspace }) });
            const document = await response.json();
            if (!response.ok)
                throw new Error(document.error);
            setDocuments(current => [document, ...current]);
            setError("");
            resetFilters();
            setNotice(ocrPages ? tr("OCR мәтінді таныды. Нәтижені түпнұсқамен салыстырып тексеріңіз.") : tr("«{p0}» кітапханаға сақталды.", { p0: document.title }));
            await onDocumentsSaved();
        }
        catch (error) {
            setNotice(error instanceof Error ? tr(error.message) : tr("Файлды сақтау мүмкін болмады."));
        }
        finally {
            setUploading(false);
        }
    }
    async function showDocument(document: DocumentSummary, edit = false) {
        setOpeningId(document.id);
        try {
            const response = await fetch(`/api/documents/${encodeURIComponent(document.id)}`);
            const detail: SharedDocument & {
                error?: string;
            } = await response.json();
            if (!response.ok)
                throw new Error(detail.error);
            if (edit)
                openDocument(detail);
            else {
                setComments([]);
                setSelected(detail);
                setSnapshotNumber(detail.version); setBaselineNumber(detail.versions.length > 1 ? detail.versions.at(-2)!.version : null);
            }
        }
        catch (error) {
            setNotice(error instanceof Error ? tr(error.message) : tr("Құжатты ашу мүмкін болмады."));
        }
        finally {
            setOpeningId(null);
        }
    }
    async function deleteDocument(document: DocumentSummary) {
        setOpeningId(document.id);
        try {
            const response = await fetch(`/api/documents/${encodeURIComponent(document.id)}`, { method: "DELETE" });
            const data = await response.json();
            if (!response.ok)
                throw new Error(data.error);
            setDocuments(current => current.filter(item => item.id !== document.id));
            setTrashDocuments(current => [{ ...document, deletedAt: new Date().toISOString() }, ...current]);
            if (selected?.id === document.id)
                setSelected(null);
            onDocumentDeleted(document.id);
            setNotice(tr("«{p0}» жойылды.", { p0: document.title }));
            await onDocumentsSaved();
        }
        catch (error) {
            setNotice(error instanceof Error ? tr(error.message) : tr("Құжатты жою мүмкін болмады."));
        }
        finally {
            setOpeningId(null);
        }
    }
    async function restoreDocument(document: TrashedDocument) {
      setOpeningId(document.id);
      try { const response = await fetch(`/api/documents/${encodeURIComponent(document.id)}/restore`, { method: "POST" }); const data = await response.json(); if (!response.ok) throw new Error(data.error); setTrashDocuments(current => current.filter(item => item.id !== document.id)); setDocuments(current => [data, ...current]); setNotice(tr("«{p0}» қалпына келтірілді.", { p0: document.title })); }
      catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Құжатты қалпына келтіру мүмкін болмады.")); }
      finally { setOpeningId(null); }
    }
    async function permanentlyDeleteDocument(document: TrashedDocument) {
      if (!window.confirm(tr("«{p0}» құжатын біржола жоясыз ба? Бұл әрекетті қайтару мүмкін емес.", { p0: document.title }))) return;
      setOpeningId(document.id);
      try { const response = await fetch(`/api/documents/${encodeURIComponent(document.id)}/permanent`, { method: "DELETE" }); const data = await response.json(); if (!response.ok) throw new Error(data.error); setTrashDocuments(current => current.filter(item => item.id !== document.id)); setNotice(tr("Құжат біржола жойылды.")); }
      catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Құжатты біржола жою мүмкін болмады.")); }
      finally { setOpeningId(null); }
    }
    async function addComment() {
        if (!selected || !commentText.trim()) return;
        try {
            const response = await fetch(`/api/documents/${encodeURIComponent(selected.id)}/comments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: commentText, clause, version: snapshotNumber }) });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            setComments(current => [...current, data]); setCommentText(""); setClause("");
        } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Пікірді сақтау мүмкін болмады.")); }
    }
    async function shareDocument(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!selected) return;
        try {
            const response = await fetch(`/api/documents/${encodeURIComponent(selected.id)}/shares`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: shareEmail, permission: sharePermission }) });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            setSelected(current => current?.id === selected.id ? { ...current, shares: data } : current); setShareEmail("");
            setNotice(tr("Құжатқа қолжетімділік берілді."));
        } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Құжатты бөлісу мүмкін болмады.")); }
    }
    async function previewShare() {
        if (!selected || !shareEmail.trim()) return;
        try {
            const response = await fetch(`/api/documents/${encodeURIComponent(selected.id)}/share-preview?email=${encodeURIComponent(shareEmail)}`, { cache: "no-store" });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            setSharePreview(data);
        } catch (error) { setSharePreview(null); setNotice(error instanceof Error ? tr(error.message) : tr("Қолжетімділікті тексеру мүмкін болмады")); }
    }
    async function revokeShare(email: string) {
        if (!selected) return;
        try {
            const response = await fetch(`/api/documents/${encodeURIComponent(selected.id)}/shares/${encodeURIComponent(email)}`, { method: "DELETE" });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            setSelected(current => current?.id === selected.id ? { ...current, shares: current.shares?.filter(item => item.email !== email) } : current);
        } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Қолжетімділікті алып тастау мүмкін болмады.")); }
    }
    async function shareWithGroup(event: FormEvent<HTMLFormElement>) {
        event.preventDefault(); if (!selected || !shareGroupId) return;
        try {
            const response = await fetch(`/api/documents/${encodeURIComponent(selected.id)}/group-shares`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groupId: shareGroupId, permission: shareGroupPermission }) });
            const data = await response.json(); if (!response.ok) throw new Error(data.error);
            setSelected(current => current?.id === selected.id ? { ...current, groupShares: data } : current);
            setNotice(tr("Құжатқа топтық қолжетімділік берілді."));
        } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Топпен бөлісу мүмкін болмады.")); }
    }
    async function revokeGroupShare(groupId: string) {
        if (!selected) return;
        try {
            const response = await fetch(`/api/documents/${encodeURIComponent(selected.id)}/group-shares/${encodeURIComponent(groupId)}`, { method: "DELETE" });
            const data = await response.json(); if (!response.ok) throw new Error(data.error);
            setSelected(current => current?.id === selected.id ? { ...current, groupShares: current.groupShares?.filter(item => item.groupId !== groupId) } : current);
        } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Топқа қолжетімділікті алып тастау мүмкін болмады.")); }
    }
    async function restoreVersion() {
        if (!selected || !snapshot) return;
        try {
            const response = await fetch(`/api/documents/${encodeURIComponent(selected.id)}/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: snapshot.version, baseVersion: selected.version }) });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            setSelected(data); setSnapshotNumber(data.version); setBaselineNumber(data.versions.length > 1 ? data.versions.at(-2)!.version : null);
            setDocuments(current => current.map(item => item.id === data.id ? data : item));
            setNotice(tr("Ескі нұсқа жаңа нұсқа ретінде қалпына келтірілді."));
            await onDocumentsSaved();
        } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Нұсқаны қалпына келтіру мүмкін болмады.")); }
    }
    async function requestApproval(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!selected) return;
        try {
            const approvers = approverEmails.split(/[;,\n]/).map(email => email.trim()).filter(Boolean);
            const response = await fetch(`/api/documents/${encodeURIComponent(selected.id)}/approval`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approvers }) });
            const data: ApprovalView & { error?: string } = await response.json();
            if (!response.ok) throw new Error(data.error);
            setSelected(current => current?.id === selected.id ? { ...current, approvalId: data.id, approval: data } : current);
            setApproverEmails(""); setNotice(tr("Бекіту сұрауы жіберілді."));
        } catch (error) { setNotice(error instanceof Error ? tr(error.message) : tr("Бекіту сұрауын жіберу мүмкін болмады.")); }
    }
    return <>
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
      <div><p className="mb-2 text-xs font-semibold uppercase tracking-widest text-blue-600">{tr("Жұмыс кеңістігі / Кітапхана")}</p><h1 className="text-3xl font-bold">{tr("Құжаттар")}</h1><p className="mt-2 text-sm text-slate-500">{tr("Барлық сақталған файлдар мен нұсқалар бір жерде")}</p></div>
      <div className="flex flex-wrap gap-2">
        {workspaceScope === undefined && <><label className="sr-only" htmlFor="document-workspace">{tr("Сақтау кеңістігі")}</label><select id="document-workspace" value={targetWorkspace} onChange={event => setTargetWorkspace(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"><option value="">{tr("Жеке кеңістік")}</option>{workspaces.map(workspace => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></>}
        <label className={`${secondary} relative ${uploading ? "opacity-50" : "cursor-pointer"}`}>
          {uploading ? tr("Жүктелуде…") : tr("\u2191 Файл жүктеу")}
          <input ref={uploadInputRef} aria-label={tr("Құжат жүктеу")} className="absolute inset-0 w-full cursor-pointer opacity-0" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp,.png,.jpg,.jpeg,.rtf,.txt,.md,.csv,.tsv,.json,.xml,.html,.log" disabled={uploading} onChange={upload}/>
        </label>
        <button onClick={() => newDocument(workspaceScope !== undefined ? workspaceScope || undefined : targetWorkspace || undefined)} className={`${button} gap-2 bg-blue-600 text-white hover:bg-blue-700`}><span aria-hidden="true">＋</span>{tr("Жаңа құжат")}</button>
      </div>
    </div>

    <div className="grid gap-3 sm:grid-cols-3">
      {[[tr("Барлық құжаттар"), documents.length, "▤", "bg-blue-50 text-blue-600"], [tr("Сақталған нұсқалар"), totalVersions, "↻", "bg-violet-50 text-violet-600"], [tr("Жүктелген файлдар"), documents.filter(document => document.source === "upload").length, "↑", "bg-emerald-50 text-emerald-600"]].map(([label, value, icon, tone]) => <div key={String(label)} className={`${card} flex items-center gap-4`}><span aria-hidden="true" className={`flex size-11 shrink-0 items-center justify-center rounded-xl text-xl ${tone}`}>{icon}</span><div><p className="text-sm text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold">{loading || error ? "—" : value}</p></div></div>)}
    </div>

    {!showTrash && <section className={`${card} space-y-4 border-blue-100 bg-gradient-to-br from-white to-blue-50/50`} aria-labelledby="document-try-title">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-blue-600">{tr("Жылдам бастау")}</p><h2 id="document-try-title" className="mt-1 text-lg font-bold">{tr("Құжат мүмкіндіктерін байқап көріңіз")}</h2><p className="mt-1 text-sm text-slate-500">{tr("Төмендегі қадамдар нақты құжаттарыңызбен жұмыс істейді; мысал деректер қоспайды.")}</p></div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <button type="button" onClick={() => newDocument(workspaceScope !== undefined ? workspaceScope || undefined : targetWorkspace || undefined)} className="rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-blue-300 hover:shadow-sm"><span className="flex size-9 items-center justify-center rounded-lg bg-blue-50 text-xl text-blue-700">＋</span><b className="mt-3 block text-sm">{tr("1. Құжат жасап көру")}</b><span className="mt-1 block text-xs leading-5 text-slate-500">{tr("Редакторда мәтін жазып, құжатты серверге сақтаңыз.")}</span></button>
        <button type="button" onClick={() => uploadInputRef.current?.click()} className="rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-emerald-300 hover:shadow-sm"><span className="flex size-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700"><Icon name="upload" className="size-5"/></span><b className="mt-3 block text-sm">{tr("2. Файл жүктеп көру")}</b><span className="mt-1 block text-xs leading-5 text-slate-500">{tr("PDF, Word немесе кесте файлын жүктеп көріңіз.")}</span></button>
        <button type="button" onClick={() => { searchInputRef.current?.focus(); searchInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }} className="rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-violet-300 hover:shadow-sm"><span className="flex size-9 items-center justify-center rounded-lg bg-violet-50 text-violet-700"><Icon name="search" className="size-5"/></span><b className="mt-3 block text-sm">{tr("3. Құжаттан іздеу")}</b><span className="mt-1 block text-xs leading-5 text-slate-500">{tr("Атауы немесе құжат мәтіні бойынша іздеңіз.")}</span></button>
        {documents.length ? <button type="button" onClick={() => void showDocument(documents[0])} className="rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-amber-300 hover:shadow-sm"><span className="flex size-9 items-center justify-center rounded-lg bg-amber-50 text-amber-700"><Icon name="history" className="size-5"/></span><b className="mt-3 block text-sm">{tr("4. Нұсқа мен қолжетімділікті көру")}</b><span className="mt-1 block text-xs leading-5 text-slate-500">{tr("Құжатты ашып, тарихын, бөлісуін және бекітуін тексеріңіз.")}</span></button> : <div className="rounded-xl border border-dashed border-slate-300 bg-white/70 p-4"><span className="flex size-9 items-center justify-center rounded-lg bg-slate-100 text-slate-500"><Icon name="history" className="size-5"/></span><b className="mt-3 block text-sm">{tr("4. Нұсқалар мен бөлісуді тексеру")}</b><span className="mt-1 block text-xs leading-5 text-slate-500">{tr("Алдымен құжат жасап немесе файл жүктеп алыңыз.")}</span></div>}
      </div>
    </section>}

    <div className="flex flex-wrap items-center gap-3"><button onClick={() => setShowTrash(false)} aria-pressed={!showTrash} className={`${secondary} gap-2 ${!showTrash ? "bg-blue-50 text-blue-600" : ""}`}><Icon name="file" className="size-4"/>{tr("Құжаттар")}</button><button onClick={() => setShowTrash(true)} aria-pressed={showTrash} className={`${secondary} gap-2 ${showTrash ? "bg-blue-50 text-blue-600" : ""}`}><Icon name="trash" className="size-4"/>{tr("Себет")}<span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{trashDocuments.length}</span></button>{!showTrash && <><button onClick={() => setFavorites(!favorites)} aria-pressed={favorites} className={`${secondary} gap-2 ${favorites ? "bg-blue-50 text-blue-600" : ""}`}><Icon name="star" className="size-4"/>{tr("Таңдаулылар")}</button><label className="flex items-center gap-2 text-sm text-slate-500"><Icon name="folder" className="size-4"/>{tr("Қалта")}<select aria-label={tr("Қалта")} value={folder} onChange={e=>setFolder(e.target.value)} className="rounded-xl border border-slate-200 bg-white p-2 text-sm"><option value="all">{tr("Барлық қалталар")}</option><option value="">{tr("Қалтасыз")}</option>{[...new Set(documents.map(d=>d.folder).filter(Boolean))].sort().map(f=><option key={f} value={f}>{f}</option>)}</select></label></>}</div>
    {!showTrash && <section className={`${card} space-y-4`} aria-label={tr("Құжаттарды іздеу және сүзу")}>
      <div className="grid gap-3 md:grid-cols-[minmax(200px,1fr)_180px_180px_180px]">
        <label><span className="mb-1.5 block text-xs font-medium text-slate-500">{tr("Іздеу")}</span><input ref={searchInputRef} type="search" aria-label={tr("Құжат атауы немесе мәтіні бойынша іздеу")} placeholder={tr("Құжат атауын немесе мәтінін іздеу…")} maxLength={120} value={query} onChange={event => setQuery(event.target.value)} className={field}/></label>
        <label><span className="mb-1.5 block text-xs font-medium text-slate-500">{tr("Дереккөз")}</span><select aria-label={tr("Дереккөз")} value={source} onChange={event => setSource(event.target.value)} className={field}><option value="all">{tr("Барлық құжаттар")}</option><option value="editor">{tr("Редактордан")}</option><option value="upload">{tr("Жүктелген файлдар")}</option></select></label>
        <label><span className="mb-1.5 block text-xs font-medium text-slate-500">{tr("Нұсқалар")}</span><select aria-label={tr("Нұсқалар")} value={versions} onChange={event => setVersions(event.target.value)} className={field}><option value="all">{tr("Барлық нұсқалар")}</option><option value="single">{tr("Бір нұсқасы бар")}</option><option value="multiple">{tr("Бірнеше нұсқасы бар")}</option></select></label>
        <label><span className="mb-1.5 block text-xs font-medium text-slate-500">{tr("Сұрыптау")}</span><select aria-label={tr("Сұрыптау")} value={sort} onChange={event => setSort(event.target.value)} className={field}><option value="recent">{tr("Жаңалары алдымен")}</option><option value="oldest">{tr("Ескілері алдымен")}</option><option value="name">{tr("Атауы бойынша")}</option></select></label>
        <label><span className="mb-1.5 block text-xs font-medium text-slate-500">{tr("Өзгертілген күннен бастап")}</span><input type="date" value={fromDate} onChange={event => setFromDate(event.target.value)} className={field}/></label>
        <label><span className="mb-1.5 block text-xs font-medium text-slate-500">{tr("Өзгертілген күнге дейін")}</span><input type="date" value={toDate} onChange={event => setToDate(event.target.value)} className={field}/></label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500"><p role="status">{loading ? tr("Құжаттар жүктелуде…") : tr("{p0} / {p1} құжат", { p0: filtered.length, p1: documents.length })}</p>{hasFilters ? <button onClick={resetFilters} className="font-semibold text-blue-600 hover:underline">{tr("Сүзгілерді тазалау \u00D7")}</button> : <p>{tr("PDF, DOCX, XLSX және мәтіндік файлдар · 10 МБ дейін")}</p>}</div>
    </section>}

    <div className={`grid items-start gap-5 ${selected ? "xl:grid-cols-[minmax(0,1fr)_360px]" : ""}`}>
      <section className={`${card} overflow-hidden p-0`} aria-label={tr(showTrash ? "Себет" : "Сақталған құжаттар")} aria-busy={loading}>
        {loading ? <Skeleton /> : error ? <div role="alert" className="space-y-3 p-10 text-center"><p className="text-sm text-rose-600">{tr(error)}</p><button onClick={() => { setLoading(true); setReload(value => value + 1); }} className={secondary}>{tr("Қайта жүктеу")}</button></div> : (showTrash ? !trashDocuments.length : !filtered.length) ? <div className="px-5 py-16 text-center">
          <div className="mx-auto mb-4 flex size-16 items-center justify-center rounded-2xl bg-slate-50 text-3xl text-slate-400" aria-hidden="true">▤</div>
          <h2 className="text-lg font-semibold">{showTrash ? tr("Себет бос") : hasFilters ? tr("Құжаттар табылмады") : tr("Алғашқы құжатыңызды қосыңыз")}</h2>
          <p className="mx-auto mb-5 mt-2 max-w-sm text-sm text-slate-500">{showTrash ? tr("Жойылған құжаттар осында көрсетіледі.") : hasFilters ? tr("Іздеу сөзін өзгертіңіз немесе сүзгілерді тазалаңыз.") : tr("Редакторда құжат жасаңыз немесе мәтіндік файл жүктеңіз. Барлық нұсқалар осында сақталады.")}</p>
          {!showTrash && <button onClick={hasFilters ? resetFilters : () => newDocument(workspaceScope !== undefined ? workspaceScope || undefined : targetWorkspace || undefined)} className={`${button} bg-blue-50 text-blue-700`}>{hasFilters ? tr("Сүзгілерді тазалау") : tr("\uFF0B Құжат жасау")}</button>}
        </div> : <>
          <div className="hidden grid-cols-[minmax(0,1fr)_120px_160px_320px] gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3 text-xs font-medium text-slate-500 lg:grid"><span>{tr("Құжат атауы")}</span><span>{tr("Нұсқа")}</span><span>{tr(showTrash ? "Жойылған күні" : "Жаңартылған күні")}</span><span className="text-right">{tr("Әрекеттер")}</span></div>
          <ul className="divide-y divide-slate-100">{(showTrash ? trashDocuments : filtered).map(document => <li key={document.id} className={`grid items-center gap-3 px-5 py-4 transition hover:bg-slate-50/70 lg:grid-cols-[minmax(0,1fr)_120px_160px_320px] ${selected?.id === document.id ? "bg-blue-50/60" : ""}`}>
            <div className="flex min-w-0 items-center gap-3">{!showTrash && <button aria-label={tr(document.favorite ? "Таңдаулылардан алып тастау" : "Таңдаулыларға қосу")} aria-pressed={!!document.favorite} onClick={()=>void organize(document,{favorite:!document.favorite})} className={document.favorite ? "text-amber-500" : "text-slate-300 hover:text-amber-500"}><Icon name="star" className="size-4" fill={document.favorite ? "currentColor" : "none"}/></button>}<span className="flex h-12 w-11 shrink-0 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 font-mono text-[10px] font-bold text-blue-600" aria-hidden="true">{extension(document.title)}</span><div className="min-w-0">{showTrash ? <span className="block max-w-full truncate text-sm font-semibold text-slate-800" title={document.title}>{document.title}</span> : <button onClick={() => showDocument(document)} disabled={openingId !== null} className="block max-w-full truncate text-left text-sm font-semibold text-slate-800 hover:text-blue-600" title={document.title}>{document.title}</button>}<p className="mt-1 text-xs text-slate-400">{document.source === "upload" ? tr("Жүктелген файл") : tr("Редактордан")} · {size(document.size)} {document.workspaceId && document.visibility === "workspace" && <span className="font-semibold text-emerald-700">· {tr("Компанияға ортақ")}</span>}</p>{document.dueDate && <p className={`mt-1 text-[11px] font-medium ${getDocumentDeadlineStatus(document.dueDate) === "overdue" ? "text-rose-600" : "text-amber-700"}`}>{tr("Мерзімі")}: {new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(`${document.dueDate}T12:00:00`))} · {tr(getDocumentDeadlineStatus(document.dueDate) === "overdue" ? "Мерзімі өтіп кеткен" : getDocumentDeadlineStatus(document.dueDate) === "today" ? "Бүгін аяқталады" : getDocumentDeadlineStatus(document.dueDate) === "soon" ? "Жақында аяқталады" : "Алдағы мерзім")}</p>}</div></div>
            <div><span className="inline-flex rounded-md border border-blue-100 bg-blue-50 px-2 py-0.5 font-mono text-xs font-semibold text-blue-700">v{document.version}</span><span className="ml-2 text-xs text-slate-400">{tr("{count} нұсқа", { count: document.versionCount })}</span></div>
            <time dateTime={(showTrash ? (document as TrashedDocument).deletedAt : document.updatedAt) || undefined} className="text-xs leading-5 text-slate-500">{date(showTrash ? (document as TrashedDocument).deletedAt : document.updatedAt)}</time>
            {showTrash ? <div className="flex flex-nowrap gap-1 lg:justify-end"><button onClick={() => void restoreDocument(document as TrashedDocument)} disabled={openingId !== null} className={`${button} border border-emerald-200 bg-emerald-50 px-2 text-xs text-emerald-700`}>{tr("Қалпына келтіру")}</button><button onClick={() => void permanentlyDeleteDocument(document as TrashedDocument)} disabled={openingId !== null} className={`${button} border border-rose-200 bg-white px-2 text-xs text-rose-600`}>{tr("Біржола жою")}</button></div> : <div className="flex flex-wrap gap-1 lg:justify-end"><button onClick={() => showDocument(document)} disabled={openingId !== null} className={`${button} border border-slate-200 bg-white px-2 text-xs text-slate-600`}>{openingId === document.id ? "…" : tr("Нұсқалар")}</button><button onClick={() => showDocument(document, true)} disabled={openingId !== null} className={`${button} bg-blue-50 px-2 text-xs text-blue-700`}>{tr("Ашу")}</button>{["owner", "editor"].includes((document as DocumentSummary & { permission?: string }).permission || "") && (document as DocumentSummary & { status?: string }).status !== "review" && <button onClick={() => void showDocument(document)} disabled={openingId !== null} className={`${button} bg-blue-600 px-2 text-xs text-white disabled:opacity-50`}>{tr("Бекітуге жіберу")}</button>}{(document as DocumentSummary & { permission?: string }).permission === "owner" && <button onClick={() => void deleteDocument(document)} disabled={openingId !== null} aria-label={`${tr("Себетке жіберу")}: ${document.title}`} title={tr("Себетке жіберу")} className="inline-flex h-9 w-9 min-w-9 shrink-0 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 p-0 text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"><Icon name="trash" className="size-5 text-rose-700"/></button>}</div>}
          </li>)}</ul>
        </>}
      </section>

      {selected && <aside className={`version-panel ${card} min-w-0 space-y-5`} aria-label={tr("Құжат нұсқалары")}>
        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="mb-1 text-xs font-semibold uppercase tracking-wider text-blue-600">{tr("Нұсқалар тарихы")}</p><h2 className="break-words font-bold">{selected.title}</h2><p className="mt-1 text-xs text-slate-400">{tr("{count} сақталған нұсқа", { count: selected.versionCount })}</p></div><button onClick={() => setSelected(null)} aria-label={tr("Нұсқалар панелін жабу")} className="rounded-lg px-2 py-1 text-xl text-slate-400 hover:bg-slate-100">×</button></div>
        <section aria-label={tr("Құжат паспорты")} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="mb-3 flex items-center justify-between gap-2"><h3 className="font-semibold">{tr("Құжат паспорты")}</h3><span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-blue-700">v{selected.version}</span></div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-3 text-xs">
            <div><dt className="text-slate-500">{tr("Күйі")}</dt><dd className="mt-1 font-medium text-slate-800">{tr(selected.approval?.status === "pending" ? "Күтуде" : selected.approval?.status === "approved" ? "Бекітілді" : selected.approval?.status === "rejected" ? "Қабылданбады" : "Сақталған")}</dd></div>
            <div><dt className="text-slate-500">{tr("Формат")}</dt><dd className="mt-1 font-medium text-slate-800">{extension(selected.title)}</dd></div>
            <div><dt className="text-slate-500">{tr("Кеңістік")}</dt><dd className="mt-1 truncate font-medium text-slate-800" title={props.workspaces.find(item => item.id === selected.workspaceId)?.name || tr("Жеке кеңістік")}>{props.workspaces.find(item => item.id === selected.workspaceId)?.name || tr("Жеке кеңістік")}</dd></div>
            <div><dt className="text-slate-500">{tr("Сіздің рұқсатыңыз")}</dt><dd className="mt-1 font-medium text-slate-800">{tr(selected.permission === "owner" ? "Иесі" : selected.permission === "editor" ? "Редактор" : selected.permission === "commenter" ? "Пікір қалдырушы" : "Оқырман")}</dd></div>
            <div><dt className="text-slate-500">{tr("Құрылған күні")}</dt><dd className="mt-1 font-medium text-slate-800">{date(selected.createdAt)}</dd></div>
            <div><dt className="text-slate-500">{tr("Соңғы жаңарту")}</dt><dd className="mt-1 font-medium text-slate-800">{date(selected.updatedAt)}</dd></div>
            <div className="col-span-2"><dt className="text-slate-500">{tr("Тегтер")}</dt><dd className="mt-1 flex flex-wrap gap-1">{(selected.tags || []).length ? selected.tags.map(tag => <span key={tag} className="rounded-md border border-slate-200 bg-white px-2 py-1">{tag}</span>) : <span className="font-medium text-slate-800">{tr("Тег жоқ")}</span>}</dd></div>
          </dl>
        </section>
        {(["owner", "editor"].includes(selected.permission || "")) && <form key={`deadline-${selected.id}`} onSubmit={saveDeadline} className="space-y-2 rounded-xl border border-amber-100 bg-amber-50/60 p-3"><label className="block space-y-1 text-xs font-semibold">{tr("Құжаттың аяқталу мерзімі")}<input name="dueDate" type="date" defaultValue={selected.dueDate || ""} className={field}/></label><p className="text-[11px] leading-5 text-slate-500">{tr("Мерзімді құжаттан табуды жеңілдету үшін белгілеңіз.")}</p><button className={`${button} w-full border border-amber-200 bg-white text-xs`}>{tr("Мерзімді сақтау")}</button></form>}
        <section className="space-y-3 rounded-xl border border-blue-100 bg-blue-50/40 p-3"><div><h3 className="font-semibold">{tr("Төлемдер мен міндеттемелер")}</h3><p className="mt-1 text-xs text-slate-500">{tr("Құжаттағы нақты күндерді тауып, еске салғыш жасаңыз.")}</p></div>{(selected.obligations || []).map(item=><article key={item.id} className="rounded-lg border border-slate-200 bg-white p-3"><div className="flex items-start justify-between gap-2"><p className={`text-sm font-medium ${item.status === "done" ? "text-slate-400 line-through" : ""}`}>{item.title}</p>{["owner","editor"].includes(selected.permission || "") && <button onClick={() => void updateTask(item.id, item.status === "done" ? "open" : "done")} className="shrink-0 rounded-full border px-2 py-1 text-[10px] font-semibold">{tr(item.status === "done" ? "Қайта ашу" : "Орындалды деп белгілеу")}</button>}</div><p className="mt-1 text-xs text-slate-500">{new Intl.DateTimeFormat(locale,{dateStyle:"medium"}).format(new Date(`${item.dueDate}T12:00:00`))} · {tr(item.type === "payment" ? "Төлем" : item.type === "renewal" ? "Ұзарту" : item.type === "expiry" ? "Аяқталу мерзімі" : "Міндеттеме")}</p><p className="mt-1 text-xs text-slate-500">{tr("Жауапты тарап")}: {item.responsible || tr("Әзірге белгісіз")}</p><label className="mt-2 block text-xs text-slate-500">{tr("Жауапты қызметкердің email-ы")}<input type="email" defaultValue={item.responsible.includes("@") ? item.responsible : ""} placeholder="name@example.com" onBlur={event => { if (event.target.value !== item.responsible) void updateTask(item.id, item.status || "open", event.target.value); }} className={`${field} mt-1`}/></label></article>)}{obligationSuggestions.map((item,index)=><article key={`${item.type}-${item.dueDate}`} className="rounded-lg border border-blue-100 bg-white p-3"><p className="text-sm font-medium">{tr(item.type === "payment" ? "Төлем" : item.type === "renewal" ? "Ұзарту" : item.type === "expiry" ? "Аяқталу мерзімі" : "Міндеттеме")}: {item.title}</p><p className="mt-1 text-xs text-slate-500">{new Intl.DateTimeFormat(locale,{dateStyle:"medium"}).format(new Date(`${item.dueDate}T12:00:00`))}</p>{["owner","editor"].includes(selected.permission || "") && <><label className="mt-2 block text-xs text-slate-500">{tr("Жауапты тарап")}<input value={item.responsible} onChange={event=>setObligationSuggestions(current=>current.map((entry,i)=>i===index?{...entry,responsible:event.target.value}:entry))} maxLength={100} className={`${field} mt-1`}/></label><button disabled={!!addingObligation} onClick={()=>void addObligation(item)} className={`${button} mt-2 w-full bg-blue-600 text-xs text-white disabled:opacity-50`}>{addingObligation === item.dueDate + item.type ? tr("Сақталуда…") : tr("Еске салғыш қосу")}</button></>}</article>)}{!obligationSuggestions.length && !(selected.obligations || []).length && <p className="text-xs text-slate-500">{tr("Күн жазылған міндеттеме табылмады.")}</p>}</section>
        <form key={selected.id} onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);void organize(selected,{folder:String(data.get("folder")||""),tags:String(data.get("tags")||"").split(",").map(t=>t.trim()).filter(Boolean)});}} className="space-y-2 rounded-xl bg-slate-50 p-3"><label className="block space-y-1 text-xs">{tr("Қалта")}<input name="folder" maxLength={80} defaultValue={selected.folder||""} className={field}/></label><label className="block space-y-1 text-xs">{tr("Тегтер (үтірмен бөліңіз)")}<input name="tags" defaultValue={(selected.tags||[]).join(", ")} className={field}/></label><button className={`${button} w-full border border-slate-200 bg-white text-xs`}>{tr("Реттеуді сақтау")}</button></form>
        <div className="max-h-60 space-y-2 overflow-y-auto">{[...selected.versions].reverse().map(version => <button key={version.version} onClick={() => setSnapshotNumber(version.version)} aria-pressed={snapshotNumber === version.version} className={`flex w-full items-center justify-between gap-2 rounded-xl border p-3 text-left ${snapshotNumber === version.version ? "border-blue-200 bg-blue-50" : "border-slate-200 hover:bg-slate-50"}`}><span><span className="font-mono text-sm font-bold text-slate-700">v{version.version}</span><time className="mt-1 block text-xs text-slate-500" dateTime={version.savedAt || undefined}>{date(version.savedAt)}</time></span>{version.version === selected.version && <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700">{tr("Соңғы нұсқа")}</span>}</button>)}</div>
        {selected.versions.length > 1 && <section className="space-y-3 border-t border-slate-100 pt-4"><div><h3 className="font-semibold">{tr("Нұсқаларды салыстыру")}</h3><p className="mt-1 text-xs text-slate-500">{tr("Екі сақталған нұсқаның өзгерісін жол бойынша көріңіз.")}</p></div><div className="grid grid-cols-2 gap-2"><label className="text-xs">A<select value={baselineNumber || ""} onChange={event => setBaselineNumber(Number(event.target.value))} className={`${field} mt-1`}>{[...selected.versions].map(item => <option key={item.version} value={item.version}>v{item.version}</option>)}</select></label><label className="text-xs">B<select value={snapshotNumber || ""} onChange={event => setSnapshotNumber(Number(event.target.value))} className={`${field} mt-1`}>{[...selected.versions].map(item => <option key={item.version} value={item.version}>v{item.version}</option>)}</select></label></div>{baselineNumber === snapshotNumber ? <p className="text-xs text-amber-700">{tr("Салыстыру үшін екі түрлі нұсқаны таңдаңыз.")}</p> : <div className="max-h-56 space-y-1 overflow-auto">{versionDiff.map((row,index)=><div key={index} className={`rounded px-2 py-1 font-mono text-[11px] ${row.kind === "added" ? "bg-emerald-50 text-emerald-800" : row.kind === "removed" ? "bg-rose-50 text-rose-800" : row.kind === "changed" ? "bg-amber-50 text-amber-900" : "text-slate-500"}`}><span>{row.kind === "added" ? "+ " : row.kind === "removed" ? "− " : row.kind === "changed" ? "↔ " : "  "}</span>{row.before && <span>{row.before}</span>}{row.kind === "changed" && <span> → </span>}{row.after && (row.kind !== "changed" ? <span>{row.after}</span> : <span className="font-semibold">{row.after}</span>)}</div>)}</div>}</section>}
        <section className="space-y-3 border-t border-slate-100 pt-4"><h3 className="font-semibold">{tr("Пікірлер")}</h3><div className="max-h-48 space-y-2 overflow-auto">{comments.map(comment => <article key={comment.id} className="rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-600">{comment.author}</p><p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{comment.text}</p>{comment.clause && <button className="mt-2 text-xs text-blue-600" onClick={()=>{setSnapshotNumber(comment.version!);const v=selected.versions.find(v=>v.version===comment.version);const i=v&&editorHtmlToText(v.text).split("\n").findIndex(line=>line.trim().match(/^(\d+(?:\.\d+)*)\.?\s/)?.[1]===comment.clause);requestAnimationFrame(()=>document.getElementById(`preview-line-${i}`)?.scrollIntoView({block:"center"}));}}>v{comment.version} · §{comment.clause}</button>}<time className="mt-1 block text-[11px] text-slate-400">{date(comment.createdAt)}</time></article>)}{!comments.length && <p className="text-xs text-slate-400">{tr("Пікір әлі жоқ")}</p>}</div>{["owner", "editor", "commenter"].includes(selected.permission || "") && <div className="space-y-2"><input aria-label={tr("Тармақ нөмірі")} value={clause} onChange={e=>setClause(e.target.value)} placeholder={tr("Тармақ нөмірі (мысалы, 3.1)")} maxLength={40} className={field}/><textarea value={commentText} onChange={event => setCommentText(event.target.value)} maxLength={5000} placeholder={tr("Пікір қалдыру...")} className={`${field} min-h-20`}/><button onClick={() => void addComment()} disabled={!commentText.trim()} className={`${button} bg-blue-600 text-white disabled:opacity-50`}>{tr("Пікірді жіберу")}</button></div>}</section>
        {selected.permission === "owner" && <section className="space-y-3 border-t border-slate-100 pt-4"><h3 className="font-semibold">{tr("Құжатқа қолжетімділік")}</h3>{selected.workspaceId && <label className="block text-xs font-medium text-slate-600">{tr("Компания мүшелеріне көріну")}<select aria-label={tr("Компания мүшелеріне көріну")} value={selected.visibility || "private"} onChange={event => void changeVisibility(event.target.value as "workspace" | "private")} className={`${field} mt-1`}><option value="workspace">{tr("Компания мүшелері көре алады")}</option><option value="private">{tr("Тек арнайы рұқсат алғандар көре алады")}</option></select><span className="mt-1 block text-xs text-slate-500">{tr("Өңдеу құқығын жеке адамға немесе топқа бөлек беріңіз.")}</span></label>}<ul className="space-y-2">{(selected.shares || []).map(share => <li key={share.email} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"><span className="min-w-0 truncate">{share.email} · {tr(share.permission === "viewer" ? "Оқырман" : share.permission === "commenter" ? "Пікір қалдырушы" : "Редактор")}</span><button onClick={() => void revokeShare(share.email)} className="text-rose-600 hover:underline">{tr("Алып тастау")}</button></li>)}</ul><form onSubmit={shareDocument} className="space-y-2"><input required type="email" value={shareEmail} onChange={event => { setShareEmail(event.target.value); setSharePreview(null); }} placeholder="email@example.com" className={field}/><div className="flex gap-2"><select value={sharePermission} onChange={event => { setSharePermission(event.target.value as typeof sharePermission); setSharePreview(null); }} className={`${field} min-w-0`}><option value="viewer">{tr("Оқырман")}</option><option value="commenter">{tr("Пікір қалдырушы")}</option><option value="editor">{tr("Редактор")}</option></select><button disabled={!!sharePreview && (!sharePreview.exists || !sharePreview.member)} className={`${button} shrink-0 bg-blue-600 text-white disabled:opacity-50`}>{tr("Бөлісу")}</button><button type="button" onClick={() => void previewShare()} className={secondary}>{tr("Тексеру")}</button></div>{sharePreview && <p className="rounded-lg bg-blue-50 p-2 text-xs text-blue-900">{!sharePreview.exists ? tr("Бұл email арқылы тіркелген пайдаланушы табылмады") : !sharePreview.member ? tr("Алдымен пайдаланушыны компанияға шақырыңыз") : `${tr("Қазір")}: ${tr(sharePreview.current === "none" ? "Қолжетімділік жоқ" : sharePreview.current === "viewer" ? "Оқырман" : sharePreview.current === "commenter" ? "Пікір қалдырушы" : "Редактор")} → ${tr(sharePermission === "viewer" ? "Оқырман" : sharePermission === "commenter" ? "Пікір қалдырушы" : "Редактор")}`}</p>}</form>{selected.workspaceId && <div className="space-y-2 border-t border-slate-200 pt-3"><h4 className="text-sm font-semibold">{tr("Топпен бөлісу")}</h4><ul className="space-y-2">{(selected.groupShares || []).map(share => <li key={share.groupId} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"><span>{share.name} · {tr(share.permission === "viewer" ? "Оқырман" : share.permission === "commenter" ? "Пікір қалдырушы" : "Редактор")}</span><button onClick={() => void revokeGroupShare(share.groupId)} className="text-rose-600 hover:underline">{tr("Алып тастау")}</button></li>)}</ul>{availableCompanyGroups.length > 0 && <form onSubmit={shareWithGroup} className="flex flex-wrap gap-2"><select required value={shareGroupId} onChange={event => setShareGroupId(event.target.value)} className={`${field} min-w-0 flex-1`}><option value="">{tr("Топты таңдаңыз")}</option>{availableCompanyGroups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select><select value={shareGroupPermission} onChange={event => setShareGroupPermission(event.target.value as typeof shareGroupPermission)} className={`${field} w-auto`}><option value="viewer">{tr("Оқырман")}</option><option value="commenter">{tr("Пікір қалдырушы")}</option><option value="editor">{tr("Редактор")}</option></select><button className={`${button} shrink-0 bg-blue-600 text-white`}>{tr("Топқа рұқсат беру")}</button></form>}</div>}</section>}
        {snapshot && <><div><div className="mb-2 flex items-center justify-between text-xs"><h3 className="font-semibold text-slate-600">{tr("Алдын ала қарау · v")}{snapshot.version}</h3><span className="text-slate-400">{size(new TextEncoder().encode(snapshot.text).length)}</span></div><pre id="document-preview" className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-6 text-slate-600">{editorHtmlToText(snapshot.text).split("\n").map((line,i)=><span className="block scroll-mt-10" id={`preview-line-${i}`} key={i}>{line || " "}</span>)}</pre></div>
          {selected.approval && <section className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm"><b>{tr("Бекіту күйі")}: {tr(selected.approval.status === "pending" ? "Күтуде" : selected.approval.status === "approved" ? "Бекітілді" : selected.approval.status === "rejected" ? "Қабылданбады" : selected.approval.status === "stale" ? "Ескірген нұсқа" : "Ауыстырылған")}</b><p className="mt-1 text-xs">v{selected.approval.version} · {selected.approval.steps.map(step => `${step.email}: ${step.decision}`).join(" · ")}</p></section>}
          {["owner", "editor"].includes(selected.permission || "") && <form onSubmit={requestApproval} className="space-y-2 rounded-xl border border-slate-200 p-3"><label className="block text-xs font-semibold">{tr("Бекітушілердің email-ы (үтірмен бөліңіз)")}<input required value={approverEmails} onChange={event => setApproverEmails(event.target.value)} placeholder="reviewer@example.com" className={`${field} mt-1`}/></label><button disabled={selected.approval?.status === "pending"} className={`${button} w-full bg-blue-600 text-white disabled:opacity-50`}>{tr("Осы нұсқаны бекітуге жіберу")}</button></form>}
          <div className="flex flex-wrap gap-2"><button onClick={() => openDocument(selected, snapshot)} className={`${button} grow bg-blue-600 text-white hover:bg-blue-700`}>{tr("Редакторда ашу")}</button><button onClick={() => downloadText(editorHtmlToText(snapshot.text), snapshot.title.replace(/\.[^.]+$/, "") + ".txt")} className={secondary}>TXT</button><DocumentDownloads title={snapshot.title} text={snapshot.text} onError={setNotice}/></div>
          <button onClick={() => deleteDocument(selected)} disabled={openingId !== null} className={`${button} w-full border border-rose-200 text-rose-600 hover:bg-rose-50`}>{tr("Құжатты жою")}</button>
          {snapshot.version !== selected.version && ["owner", "editor"].includes(selected.permission || "") && <button onClick={() => void restoreVersion()} className={`${button} w-full border border-blue-200 bg-blue-50 text-blue-700`}>{tr("Осы нұсқаны қалпына келтіру")}</button>}
        </>}
      </aside>}
    </div>
  </>;
}
