import { NextResponse } from "next/server";
import os from "node:os";
import nodePath from "node:path";
import { readdir, stat } from "node:fs/promises";
import { appendAuditEvent, consumeAuthRateLimit, cookieHeader, createSession, currentUser, deliverAuthEmail, getAuthenticatedStoreRevision, getSessionToken, newToken, publicUser, readRecentAuditEvents, readRecentRegistrationDates, readStore, sessionUserId, stamp, tokenHash, withRoleDefaults, withStoreLock, withStoreReadLock, writeStore } from "../auth/_lib";
import { analyzeComparison, type ComparisonChangeInput } from "../../lib/ai-comparison";
import type { Store, Template, User } from "../auth/_lib";
import { handleApprovalRequest, handleDocumentRequest } from "../documents-handler";
import { handleWorkspaceRequest } from "../workspaces-handler";
import { handleProjectRequest } from "../projects-handler";
import { accessModules, canAccessModule, effectivePermissions } from "../../lib/access-control";

type Clause = { n: string; text: string };
const clauses = (value: string): Clause[] => value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => { const match = line.match(/^(\d+(?:\.\d+)*)\.?\s+(.*)$/); return { n: match?.[1] || "", text: match?.[2] || line }; });
const words = (text: string) => new Set(text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
const similarity = (a: string, b: string) => { const x = words(a), y = words(b); if (!x.size || !y.size) return 0; let shared = 0; x.forEach(word => { if (y.has(word)) shared++; }); return shared / (x.size + y.size - shared); };
function compare(aText: string, bText: string) {
  const a = clauses(aText), b = clauses(bText), usedA = new Set<number>(), matchedB = new Set<number>();
  const changes: { id: number; type: string; title: string; description: string; a: string; b: string; beforeText: string; afterText: string }[] = [];
  const ref = (item?: Clause) => item ? (item.n ? `${item.n}-тармақ` : "жол") : "Жоқ";
  const add = (type: string, title: string, description: string, old?: Clause, next?: Clause) => changes.push({ id: changes.length + 1, type, title, description, a: ref(old), b: ref(next), beforeText: old?.text || "", afterText: next?.text || "" });
  b.forEach((item, j) => { const i = a.findIndex((old, k) => !usedA.has(k) && old.text.toLocaleLowerCase().replace(/\s+/g, " ").trim() === item.text.toLocaleLowerCase().replace(/\s+/g, " ").trim()); if (i >= 0) { usedA.add(i); matchedB.add(j); if (a[i].n !== item.n) add("CHANGED", "Нөмірі өзгерген тармақ", `«${a[i].n || "нөмірсіз"}» тармағы «${item.n || "нөмірсіз"}» болып өзгерді.`, a[i], item); } });
  b.forEach((item, j) => { if (matchedB.has(j)) return; let best = -1, score = 0; a.forEach((old, i) => { const value = usedA.has(i) ? 0 : similarity(old.text, item.text); if (value > score) { score = value; best = i; } }); if (best >= 0 && score >= .45) { usedA.add(best); matchedB.add(j); add("CHANGED", "Өзгертілген тармақ", `«${a[best].text.slice(0, 70)}» → «${item.text.slice(0, 70)}» (ұқсастық ${Math.round(score * 100)}%)`, a[best], item); } else add("NEW_CLAUSE", "Жаңа тармақ", item.text.slice(0, 140), undefined, item); });
  a.forEach((item, i) => { if (!usedA.has(i)) add("LOST_FUNCTION", "Жоғалған функция (Lost Function)", item.text.slice(0, 140), item); });
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) { const score = similarity(b[i].text, b[j].text); if (score >= .6 && b[i].text.toLocaleLowerCase() !== b[j].text.toLocaleLowerCase()) add("CONFLICT", "Overlapping / қайталанатын функция", `Екі тармақ мазмұны ${Math.round(score * 100)}% сәйкес: «${b[i].text.slice(0, 60)}» және «${b[j].text.slice(0, 60)}»`, b[i], b[j]); }
  const count = (type: string) => changes.filter(change => change.type === type).length;
  const metrics = { total: changes.length, conflicts: count("CONFLICT"), lost: count("LOST_FUNCTION"), news: count("NEW_CLAUSE"), changed: count("CHANGED") };
  return { summary: `A құжаты (${a.length} тармақ) мен B құжаты (${b.length} тармақ) салыстырылды: ${metrics.total} өзгеріс табылды.`, metrics, changes };
}
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const sameHistoryEntry = (row: { type: string; title: string; meta: string; documentId?: string }, body: Record<string, unknown>) => row.type === body.type && row.title === body.title && row.meta === body.meta && (row.documentId || "") === (typeof body.documentId === "string" ? body.documentId : "");
const accessible = (user: Awaited<ReturnType<typeof currentUser>>, template: Template, store?: Store) => !!user && (!template.workspaceId ? template.access === "public" || user.role === "employee" || user.role === "admin" : !!store?.memberships.some(item => item.workspaceId === template.workspaceId && item.userId === user.id));
const apiError = (e: unknown) => e instanceof SyntaxError ? fail("JSON сұрауының форматы қате", 400) : fail("Сервер қатесі", 500);
const auditType = (action: string) => action.startsWith("document.") ? "Құжат" : action.startsWith("analysis.") ? "Талдау" : action.startsWith("template.") ? "Үлгі" : action.startsWith("workspace.") || action.startsWith("membership.") ? "Компания" : action.startsWith("approval.") ? "Бекіту" : action.startsWith("admin.") ? "Әкімші аудиті" : action.startsWith("auth.") ? "Аккаунт" : "Жүйе";
const auditKind = (action: string) => action.startsWith("document.") ? "documents" : action.startsWith("analysis.") ? "analyses" : action.startsWith("template.") ? "templates" : action.startsWith("workspace.") || action.startsWith("membership.") ? "companies" : "other";
const adminSettingRules: Record<string, Record<string, { type: "string" | "number" | "boolean"; min?: number; max?: number; values?: string[] }>> = {
  general: { name: { type: "string" }, timezone: { type: "string", values: ["Asia/Almaty", "Asia/Qyzylorda", "Asia/Aqtobe", "UTC"] }, language: { type: "string", values: ["kk", "ru", "en"] }, dateFormat: { type: "string", values: ["dd.MM.yyyy", "MM/dd/yyyy", "yyyy-MM-dd"] } },
  appearance: { theme: { type: "string", values: ["system", "light", "dark"] }, accent: { type: "string" }, density: { type: "string", values: ["comfortable", "compact"] }, fontSize: { type: "number", min: 12, max: 22 }, reducedMotion: { type: "boolean" } },
  security: { twoFactor: { type: "boolean" }, minPasswordLength: { type: "number", min: 8, max: 128 }, sessionHours: { type: "number", min: 1, max: 720 }, loginLimit: { type: "number", min: 3, max: 20 } },
  documents: { maxFileMb: { type: "number", min: 1, max: 500 }, formats: { type: "string" }, ocrLanguages: { type: "string" }, autoCategorize: { type: "boolean" }, duplicateDetection: { type: "boolean" }, retentionDays: { type: "number", min: 1, max: 36500 } },
  storage: { quotaGb: { type: "number", min: 1, max: 100000 }, provider: { type: "string", values: ["local", "S3", "MinIO"] }, backups: { type: "string", values: ["Күн сайын", "Апта сайын", "Ай сайын"] } },
  notifications: { email: { type: "boolean" }, push: { type: "boolean" }, quietHours: { type: "string" } },
  integrations: { ncalayer: { type: "boolean" }, smtp: { type: "boolean" }, erp: { type: "boolean" } },
  license: { plan: { type: "string" }, userLimit: { type: "number", min: 1, max: 100000 } },
  data: { exportEnabled: { type: "boolean" }, retentionDays: { type: "number", min: 1, max: 36500 }, privacyNotice: { type: "boolean" } },
};
function validAdminSetting(section: string, value: unknown): value is Record<string, string | number | boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const rules = adminSettingRules[section];
  const entries = Object.entries(value as Record<string, unknown>);
  return !!rules && entries.length > 0 && entries.every(([key, item]) => {
    const rule = rules[key];
    if (!rule) return false;
    if (rule.type === "string" && (typeof item !== "string" || item.length > 500 || (rule.values && !rule.values.includes(item)))) return false;
    if (rule.type === "number" && (typeof item !== "number" || !Number.isFinite(item) || item < (rule.min ?? -Infinity) || item > (rule.max ?? Infinity))) return false;
    if (rule.type === "boolean" && typeof item !== "boolean") return false;
    return true;
  });
}
async function handle(request: Request) {
  try {
    const url = new URL(request.url), path = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean).map(decodeURIComponent), method = request.method;
    if (path.length === 1 && path[0] === "sync" && method === "GET") {
      const revision = await getAuthenticatedStoreRevision(request);
      if (!revision) return fail("Жүйеге кіріңіз", 401);
      return json({ revision });
    }
    if (path[0] === "admin" && path[1] === "password-reset" && method === "POST") {
      const store = await readStore(), admin = await currentUser(request, store);
      if (admin?.role !== "admin") return fail("Бұл әрекет тек әкімшіге қолжетімді", admin ? 403 : 401);
      const body = await request.json(), email = typeof body?.email === "string" ? body.email.toLowerCase() : "";
      const user = store.users.find(person => person.email === email);
      if (!user) return fail("Аккаунт табылмады", 404);
      const token = newToken();
      for (const [key, value] of Object.entries(store.passwordResetTokens)) if (value.userId === user.id) delete store.passwordResetTokens[key];
      store.passwordResetTokens[tokenHash(token)] = { userId: user.id, expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() };
      store.log.push({ owner: admin.email, type: "Әкімші аудиті", tone: "blue", title: "Құпиясөзді қалпына келтіру сілтемесі жіберілді", meta: `${stamp()} · ${email}` });
      await writeStore(store);
      const delivered = await deliverAuthEmail(email, "Құпиясөзді қалпына келтіру", `Әкімші аккаунтыңызға құпиясөзді жаңартуды сұрады. Қалпына келтіру коды: ${token}\nКод 1 сағат жарамды.`);
      if (!delivered) return fail("Қалпына келтіру хатын жіберу мүмкін болмады. Email жеткізу баптауын тексеріңіз.", 503);
      return json({ ok: true });
    }
    if (path[0] === "admin" && ["settings", "roles", "documents", "audit", "dashboard", "approvals", "projects"].includes(path[1] || "")) {
      const store = await readStore(), admin = await currentUser(request, store);
      if (admin?.role !== "admin") return fail("Бұл бөлім тек әкімшіге арналған", admin ? 403 : 401);
      if (path[1] === "dashboard" && method === "GET") {
        const registrationDates = await readRecentRegistrationDates(100);
        const recentUsers = registrationDates.flatMap(registration => {
          const person = store.users.find(candidate => candidate.id === registration.userId);
          return person ? [{ id: person.id, name: person.name, role: person.role, emailVerified: !!person.emailVerifiedAt, createdAt: registration.createdAt }] : [];
        }).slice(0, 5);
        const auditEvents = await readRecentAuditEvents(100);
        const recentAudit = auditEvents.slice(0, 5).map(event => {
          const actor = store.users.find(person => person.id === event.actorId);
          return { id: event.id, actor: actor?.name || actor?.email || "Жүйе", type: auditType(event.action), title: event.action, at: event.createdAt, details: [event.resourceType, event.resourceId].filter(Boolean).join(" · ") };
        });
        const legacy = store.log.slice(-500).reverse().map((entry, index) => ({ id: `legacy-${entry.owner}-${entry.meta}-${index}`, actor: store.users.find(person => person.email === entry.owner)?.name || entry.owner, type: entry.type, title: entry.title, at: entry.meta.split(" · ")[0] || "", details: entry.meta.split(" · ").slice(1).join(" · ") }));
        const merged = [...recentAudit, ...legacy].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
        recentAudit.splice(0, recentAudit.length, ...merged.slice(0, 5));
        return json({
          counts: {
            total: store.users.length,
            admin: store.users.filter(person => person.role === "admin").length,
            employee: store.users.filter(person => person.role === "employee").length,
            verified: store.users.filter(person => !!person.emailVerifiedAt).length,
            unverified: store.users.filter(person => !person.emailVerifiedAt).length,
            suspended: store.users.filter(person => !!person.suspendedAt).length,
          },
          recentAudit,
          recentUsers,
        });
      }
      if (path[1] === "approvals" && method === "GET") return json(store.approvals.map(flow => { const document = store.documents.find(item => item.id === flow.documentId); const requester = store.users.find(item => item.id === flow.requestedBy); return { id: flow.id, documentId: flow.documentId, title: document?.title || "Құжат табылмады", owner: requester?.name || requester?.email || "—", requestedAt: flow.requestedAt, version: flow.version, status: flow.status, steps: flow.steps.map(step => ({ email: step.email, decision: step.decision, decidedAt: step.decidedAt || "" })) }; }).sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)));
      if (path[1] === "projects" && method === "GET") return json(store.projects.map(project => ({ id: project.id, name: project.name, description: project.description, workspaceId: project.workspaceId || null, workspaceName: store.workspaces.find(workspace => workspace.id === project.workspaceId)?.name || "Жеке жоба", owner: project.members.find(member => member.userId === project.ownerId)?.name || project.members.find(member => member.userId === project.ownerId)?.email || "—", createdAt: project.createdAt, updatedAt: project.updatedAt, members: project.members.map(member => ({ id: member.userId, name: member.name, email: member.email, role: member.role, joinedAt: member.joinedAt })), taskCount: project.tasks.length, documentCount: project.documentIds?.length || 0, meetingCount: project.meetings.length })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
      if (path[1] === "settings" && method === "GET") return json(store.adminSettings || {});
      if (path[1] === "settings" && method === "PATCH") {
        const body = await request.json();
        if (!body || typeof body !== "object" || Array.isArray(body) || !body.settings || typeof body.settings !== "object" || Array.isArray(body.settings)) return fail("Баптаулар нысаны қате");
        const entries = Object.entries(body.settings as Record<string, unknown>);
        if (entries.length > 1 || entries.some(([key, value]) => !validAdminSetting(key, value))) return fail("Баптау бөлімі немесе мәні жарамсыз");
        store.adminSettings = { ...(store.adminSettings || {}), ...Object.fromEntries(entries) };
        store.log.push({ owner: admin.email, type: "Әкімші аудиті", tone: "blue", title: "Жүйе баптаулары жаңартылды", meta: `${stamp()} · ${entries.map(([key]) => key).join(", ")}` });
        await writeStore(store);
        return json(store.adminSettings);
      }
      if (path[1] === "roles" && method === "GET") {
        const configured = store.adminSettings?.rolePermissions as Partial<Record<"user" | "employee", unknown>> | undefined;
        const defaults = (role: "user" | "employee") => Array.isArray(configured?.[role]) ? configured[role] : accessModules;
        return json({ user: defaults("user"), employee: defaults("employee"), modules: accessModules });
      }
      if (path[1] === "roles" && method === "PATCH") {
        const body = await request.json(), role = body?.role, permissions = body?.permissions;
        if (!(role === "user" || role === "employee") || !Array.isArray(permissions) || permissions.length > accessModules.length || permissions.some((module: unknown) => typeof module !== "string" || !accessModules.includes(module as typeof accessModules[number]))) return fail("Әдепкі рөл құқықтары қате");
        const current = (store.adminSettings?.rolePermissions || {}) as Record<string, unknown>;
        store.adminSettings = { ...(store.adminSettings || {}), rolePermissions: { ...current, [role]: [...new Set(permissions)] } };
        store.log.push({ owner: admin.email, type: "Әкімші аудиті", tone: "blue", title: "Рөлдің әдепкі құқықтары өзгертілді", meta: `${stamp()} · ${role} · ${[...new Set(permissions)].join(", ")}` });
        await writeStore(store);
        await appendAuditEvent({ actorId: admin.id, action: "admin.role_policy.update", resourceType: "role", resourceId: role, metadata: { permissions: [...new Set(permissions)].join(",") } });
        return json({ role, permissions: [...new Set(permissions)] });
      }
      if (path[1] === "documents" && method === "GET") {
        if (path.length === 3) {
          const document = store.documents.find(item => item.id === path[2] && !item.deletedAt);
          if (!document) return fail("Құжат табылмады", 404);
          const owner = store.users.find(person => person.email === document.owner);
          await appendAuditEvent({ actorId: admin.id, action: "admin.document.read", resourceType: "document", resourceId: document.id });
          return json({ id: document.id, title: document.title, owner: owner?.name || document.owner, ownerEmail: document.owner, source: document.source, createdAt: document.createdAt, updatedAt: document.updatedAt, status: store.approvals.some(flow => flow.documentId === document.id && flow.status === "pending") ? "review" : "stored", versionCount: document.versions.length, versions: document.versions.map(version => ({ version: version.version, title: version.title, text: version.text, savedAt: version.savedAt })) });
        }
        if (path.length !== 2) return fail("API маршруты табылмады", 404);
        const params = url.searchParams, page = Math.max(1, Math.min(100000, Number(params.get("page")) || 1)), pageSize = 25;
        const query = (params.get("q") || "").trim().toLocaleLowerCase().slice(0, 200), status = params.get("status") || "all";
        const rows = store.documents.filter(document => !document.deletedAt).map(document => ({ id: document.id, title: document.title, owner: store.users.find(person => person.email === document.owner)?.name || document.owner, ownerEmail: document.owner, source: document.source, createdAt: document.createdAt, updatedAt: document.updatedAt, versions: document.versions.length, status: store.approvals.some(flow => flow.documentId === document.id && flow.status === "pending") ? "review" : "stored" })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        const filtered = rows.filter(row => (!query || `${row.title} ${row.owner} ${row.ownerEmail}`.toLocaleLowerCase().includes(query)) && (status === "all" || row.status === status));
        return json({ items: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length, page, pageSize });
      }
      if (path[1] === "audit" && method === "GET") {
        const events = await readRecentAuditEvents(5000);
        const auditRows = events.map(event => {
          const actor = store.users.find(person => person.id === event.actorId);
          return { id: event.id, actor: actor?.name || actor?.email || "Жүйе", email: actor?.email || "", type: auditType(event.action), title: event.action, at: event.createdAt, details: [event.resourceType, event.resourceId, event.metadata.reason ? `Себеп: ${event.metadata.reason}` : ""].filter(Boolean).join(" · ") };
        });
        const legacyRows = store.log.slice(-5000).reverse().map((entry, index) => ({ id: `legacy-${entry.owner}-${entry.meta}-${index}`, actor: store.users.find(person => person.email === entry.owner)?.name || entry.owner, email: entry.owner, type: entry.type, title: entry.title, at: entry.meta.split(" · ")[0] || "", details: entry.meta.split(" · ").slice(1).join(" · ") }));
        const params = url.searchParams, query = (params.get("q") || "").trim().toLocaleLowerCase().slice(0, 200), type = params.get("type") || "all", period = params.get("period") || "all";
        const cutoff = period === "day" ? 86400000 : period === "week" ? 7 * 86400000 : period === "month" ? 30 * 86400000 : 0;
        const filtered = [...auditRows, ...legacyRows].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).filter(row => {
          const at = Date.parse(row.at), age = Date.now() - at;
          return (!query || `${row.actor} ${row.email} ${row.type} ${row.title} ${row.details}`.toLocaleLowerCase().includes(query)) && (type === "all" || row.type === type) && (!cutoff || (Number.isFinite(at) && age >= 0 && age <= cutoff));
        }).slice(0, 5000);
        if (params.get("export") === "csv") {
          const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
          const csv = ["id,actor,email,type,title,at,details", ...filtered.map(row => [row.id, row.actor, row.email, row.type, row.title, row.at, row.details].map(escape).join(","))].join("\r\n");
          return new Response(`\uFEFF${csv}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="admin-audit.csv"', "Cache-Control": "private, no-store" } });
        }
        const page = Math.max(1, Math.min(200, Number(params.get("page")) || 1)), pageSize = 25;
        return json({ items: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length, page, pageSize });
      }
      return fail("API маршруты табылмады", 404);
    }
    if (path[0] === "admin" && path[1] === "act-as" && path.length === 2) {
      const store = await readStore(), targetToken = getSessionToken(request), adminToken = decodeURIComponent(request.headers.get("cookie")?.split(";").map(value => value.trim()).find(value => value.startsWith("kt_admin_session="))?.slice("kt_admin_session=".length) || ""), adminId = sessionUserId(store.sessions[adminToken]), originalAdmin = store.users.find(person => person.id === adminId);
      if (method === "GET") return json({ active: !!originalAdmin && targetToken !== adminToken });
      if (method !== "POST") return fail("Әдіс қолдау таппайды", 405);
      const body = await request.json();
      if (body.action === "stop") {
        if (!originalAdmin) return fail("Әкімші сессиясы табылмады", 401);
        const targetUserId = sessionUserId(store.sessions[targetToken]);
        if (targetToken && targetToken !== adminToken) delete store.sessions[targetToken];
        store.log.push({ owner: originalAdmin.email, type: "Әкімші аудиті", tone: "blue", title: "Пайдаланушы аккаунтын қарау аяқталды", meta: `${stamp()} · ${originalAdmin.email}` });
        await writeStore(store);
        await appendAuditEvent({ actorId: originalAdmin.id, action: "admin.impersonation.stop", resourceType: "user", resourceId: targetUserId });
        const response = json({ user: publicUser(originalAdmin) }); response.headers.append("Set-Cookie", cookieHeader(adminToken)); response.headers.append("Set-Cookie", `kt_admin_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`); return response;
      }
      const admin = await currentUser(request, store);
      if (!admin || admin.role !== "admin" || adminToken) return fail("Бұл әрекет тек әкімшіге қолжетімді", 403);
      const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
      if (reason.length < 8) return fail("Аккаунтты ашу себебін кемінде 8 таңбамен жазыңыз");
      const target = store.users.find(person => person.email === String(body.email || "").toLowerCase());
      if (!target || target.id === admin.id) return fail("Пайдаланушы табылмады", 404);
      if (target.suspendedAt) return fail("Тоқтатылған аккаунтты ашуға болмайды", 403);
      const impersonationToken = createSession(store, target, request);
      store.log.push({ owner: admin.email, type: "Әкімші аудиті", tone: "blue", title: `${target.email} аккаунтын қарау басталды`, meta: `${stamp()} · ${admin.email} · Себеп: ${reason}` });
      await writeStore(store);
      await appendAuditEvent({ actorId: admin.id, action: "admin.impersonation.start", resourceType: "user", resourceId: target.id, metadata: { reason } });
      const response = json({ user: publicUser(target) }); response.headers.append("Set-Cookie", cookieHeader(impersonationToken)); response.headers.append("Set-Cookie", `kt_admin_session=${encodeURIComponent(targetToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${process.env.NODE_ENV === "production" ? "; Secure" : ""}`); return response;
    }
    if (path[0] === "admin" && path[1] === "overview" && path.length === 2 && method === "GET") {
      const store = await readStore(), user = await currentUser(request, store);
      if (user?.role !== "admin") return fail("Бұл бөлім тек әкімшіге арналған", user ? 403 : 401);
      const now = Date.now(), liveSessions = Object.values(store.sessions).filter(session => typeof session !== "string" && Date.parse(session.expiresAt) > now).length;
      const backupDirectory = nodePath.resolve(process.env.KT_AGENT_BACKUP_DIR || nodePath.join(process.env.KT_AGENT_DATA_DIR || nodePath.join(process.cwd(), ".data"), "backups"));
      let backupFiles: { name: string; modifiedAt: string; modifiedMs: number }[] = [];
      try {
        const entries = await readdir(backupDirectory, { withFileTypes: true });
        backupFiles = (await Promise.all(entries.filter(entry => entry.isFile() && /^agent-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.sqlite$/.test(entry.name)).map(async entry => {
          const info = await stat(nodePath.join(backupDirectory, entry.name));
          return { name: entry.name, modifiedAt: info.mtime.toISOString(), modifiedMs: info.mtimeMs };
        }))).sort((a, b) => b.modifiedMs - a.modifiedMs);
      } catch { /* A missing backup directory means no managed snapshots yet. */ }
      const memory = process.memoryUsage(), totalMemory = os.totalmem(), freeMemory = os.freemem();
      const requestedDays = Number(new URL(request.url).searchParams.get("days"));
      const days = [7, 14, 30].includes(requestedDays) ? requestedDays : 14;
      const start = new Date(now); start.setUTCHours(0, 0, 0, 0); start.setUTCDate(start.getUTCDate() - days + 1);
      const daily = Array.from({ length: days }, (_, index) => { const date = new Date(start); date.setUTCDate(start.getUTCDate() + index); return { day: date.toISOString().slice(0, 10), documents: 0, analyses: 0, templates: 0, companies: 0, other: 0, total: 0 }; });
      const auditEvents = await readRecentAuditEvents(5000);
      const activity = auditEvents.flatMap(event => {
        const at = event.createdAt, day = at.slice(0, 10), point = daily.find(item => item.day === day);
        if (!point) return [];
        const kind = auditKind(event.action);
        point[kind]++; point.total++;
        const actor = store.users.find(candidate => candidate.id === event.actorId);
        return [{ actor: actor?.name || actor?.email || "Жүйе", actorEmail: actor?.email || "", actorRole: actor?.role || "system", kind, action: event.action, title: [event.resourceType, event.resourceId].filter(Boolean).join(" · ") || event.action, at }];
      });
      const roles = ["admin", "employee", "user"].map(role => ({ role, count: store.users.filter(person => person.role === role).length }));
      const completedApprovals = store.approvals.filter(flow => (flow.status === "approved" || flow.status === "rejected") && Date.parse(flow.requestedAt) > 0 && flow.steps.some(step => Date.parse(step.decidedAt || "") > 0));
      const approvalMetrics = { pending: store.approvals.filter(flow => flow.status === "pending").length, completed: completedApprovals.length, averageHours: completedApprovals.length ? Math.round(completedApprovals.reduce((sum, flow) => { const finishedAt = Math.max(...flow.steps.map(step => Date.parse(step.decidedAt || "0")).filter(Number.isFinite)); return sum + Math.max(0, finishedAt - Date.parse(flow.requestedAt)) / 3600000; }, 0) / completedApprovals.length * 10) / 10 : 0 };
      return json({
        capturedAt: new Date(now).toISOString(), uptimeSeconds: Math.floor(process.uptime()),
        memory: { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, heapTotalBytes: memory.heapTotal, systemUsedBytes: totalMemory - freeMemory, systemTotalBytes: totalMemory },
        cpu: { cores: os.cpus().length, loadAverage: os.loadavg() },
        days, daily, roles, approvalMetrics, health: { emailDeliveryConfigured: !!process.env.KT_EMAIL_DELIVERY_URL && !!process.env.KT_EMAIL_DELIVERY_TOKEN, antivirusConfigured: !!process.env.KT_ANTIVIRUS_COMMAND, mfaEnabled: false, automatedBackupsEnabled: false, latestBackupAt: backupFiles[0]?.modifiedAt || null, backupCount: backupFiles.length, storage: "SQLite · бір сервер" }, verification: { verified: store.users.filter(person => !!person.emailVerifiedAt).length, unverified: store.users.filter(person => !person.emailVerifiedAt).length },
        counts: { users: store.users.length, verifiedUsers: store.users.filter(person => !!person.emailVerifiedAt).length, documents: store.documents.length, templates: store.templates.length, analyses: Object.keys(store.analyses).length, liveSessions },
        activity: activity.slice(0, 500),
      });
    }
    if (path[0] === "documents") return await handleDocumentRequest(request, path.slice(1));
    if (path[0] === "approvals") {
      const user = await currentUser(request);
      if (user && !canAccessModule(user, "approvals")) return fail("Бұл бөлімге қол жеткізуге рұқсат жоқ", 403);
      return await handleApprovalRequest(request, path.slice(1));
    }
    if (path[0] === "workspaces") {
      const user = await currentUser(request);
      if (user && !canAccessModule(user, "company")) return fail("Компания бөліміне қол жеткізуге рұқсат жоқ", 403);
      return await handleWorkspaceRequest(request, path.slice(1));
    }
    if (path[0] === "projects") return await handleProjectRequest(request, path.slice(1));
    const store = await readStore(), user = await currentUser(request, store), role = user?.role || "guest";
    if (path[0] === "notifications") {
      if (!user) return fail("Жүйеге кіріңіз", 401);
      const rows = store.log.filter(item => item.owner === user.email && item.notification).slice(-50).reverse();
      if (method === "GET") return json(rows);
      if (method === "PATCH") {
        for (const item of rows) if (item.notification) item.notification.read = true;
        await writeStore(store);
        return json({ ok: true });
      }
    }
    if (path[0] === "analysis" && path[1] === "run" && method === "POST") {
      if (user && !canAccessModule(user, "compare")) return fail("Салыстыру бөліміне қол жеткізуге рұқсат жоқ", 403);
      const body = await request.json(); if (!body || typeof body !== "object" || Array.isArray(body)) return fail("Сұрау объект болуы керек");
      const a = String(body.a || ""), b = String(body.b || "");
      if (!a.trim() || !b.trim()) return fail("Екі құжаттың мәтінін енгізіңіз (A және B)");
      if (a.length > 200000 || b.length > 200000) return fail("Құжат тым үлкен (макс. 200 000 таңба)", 413);
      const countLines = (text: string) => text.split(/\r?\n/).filter(line => line.trim()).length;
      if (countLines(a) > 1000 || countLines(b) > 1000) return fail("Әр құжатта ең көбі 1 000 мәтіндік жол болуы керек", 413);
      const comparison = compare(a, b);
      let aiAnalysis: Awaited<ReturnType<typeof analyzeComparison>> | undefined;
      let aiAnalysisError: string | undefined;
      if (body.withAi === true) {
        if (!user) aiAnalysisError = "ИИ талдауы үшін жүйеге кіріңіз.";
        else {
          const limit = await withStoreLock(() => consumeAuthRateLimit(request, user.email, 4, 60_000, "ai-comparison"));
          if (limit.limited) aiAnalysisError = "ИИ талдау сұрауы жиі жіберілді. Бір минуттан кейін қайталап көріңіз.";
          else {
            const language = body.language === "ru" || body.language === "en" ? body.language : "kk";
            try { aiAnalysis = await analyzeComparison(comparison.changes as ComparisonChangeInput[], language, request.signal); }
            catch (error) { aiAnalysisError = error instanceof Error ? error.message : "ИИ талдау орындалмады."; }
          }
        }
      }
      const resultData = { ...comparison, isSaved: !!user, ...(aiAnalysis ? { aiAnalysis } : {}), ...(aiAnalysisError ? { aiAnalysisError } : {}) };
      if (!user) return json({ id: store.nextId, ...resultData });
      const result = await withStoreLock(async () => {
        const latest = await readStore();
        const id = latest.nextId++;
        const saved = { id, ...resultData };
        latest.analyses[String(id)] = { owner: user.email, result: saved };
        latest.log.push({ owner: user.email, type: "ЖИ талдауы", tone: "blue", title: `Салыстыру #${id}`, meta: `${stamp()} · ${comparison.metrics.total} өзгеріс анықталды` });
        await writeStore(latest);
        return saved;
      });
      return json(result);
    }
    if (path[0] === "analysis" && path[1] === "history" && method === "GET") {
      if (!user) return fail("Жүйеге кіріңіз", 401);
      if (!canAccessModule(user, "compare")) return fail("Салыстыру бөліміне қол жеткізуге рұқсат жоқ", 403);
      const percent = (value: number, total: number) => total ? Math.round(value / total * 1000) / 10 : 0;
      const entries = Object.entries(store.analyses)
        .filter(([, record]) => record.owner === user.email)
        .map(([id, record]) => {
          const result = record.result as ReturnType<typeof compare> & { metrics: { total: number; conflicts: number; lost: number; news: number; changed: number } };
          const log = store.log.find(item => item.owner === user.email && item.title === `Салыстыру #${id}`);
          const runAt = log?.meta.split(" · ")[0]?.trim() || "";
          const total = result.metrics.total;
          return { id: Number(id), runAt, actor: user.name || user.email, actorEmail: user.email, summary: result.summary, metrics: result.metrics, percentages: { conflicts: percent(result.metrics.conflicts, total), lost: percent(result.metrics.lost, total), newItems: percent(result.metrics.news, total), changed: percent(result.metrics.changed, total) } };
        }).sort((a, b) => Date.parse(b.runAt) - Date.parse(a.runAt));
      return json(entries);
    }
    if (path[0] === "analysis" && path[1] && path.length === 2 && method === "GET") {
      if (!user) return fail("Жүйеге кіріңіз", 401);
      if (!canAccessModule(user, "compare")) return fail("Салыстыру бөліміне қол жеткізуге рұқсат жоқ", 403);
      const record = store.analyses[path[1]];
      if (!record || record.owner !== user.email) return fail("Талдау табылмады", 404);
      return json(record.result);
    }
    if (path[0] === "analysis" && path[1] && path[2] === "export" && method === "GET") {
      if (!user) return fail("Жүйеге кіріңіз", 401);
      if (!canAccessModule(user, "compare")) return fail("Салыстыру бөліміне қол жеткізуге рұқсат жоқ", 403);
      const record = store.analyses[path[1]];
      if (!record || record.owner !== user.email) return fail("Талдау табылмады", 404);
      const result = record.result as { changes: { type: string; title: string; a: string; b: string; description: string }[] };
      const quote = (value: string) => {
        const text = String(value);
        const safe = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
        return `"${safe.replace(/"/g, '""')}"`;
      };
      return json({ csv: ["type,title,a,b,description", ...result.changes.map(c => [c.type, c.title, c.a, c.b, c.description].map(quote).join(","))].join("\n") });
    }
    if (path[0] === "templates" && method === "GET" && path.length === 1) {
      if (!user) return fail("Жүйеге кіріңіз", 401);
      if (!canAccessModule(user, "templates")) return fail("Үлгілер бөліміне қол жеткізуге рұқсат жоқ", 403);
      return json(store.templates.filter(t => !t.workspaceId || accessible(user, t, store)).map(t => accessible(user, t, store) ? t : { id: t.id, title: t.title, desc: t.desc, access: t.access, owner: t.owner, category: t.category, design: t.design, locked: true }));
    }
    if (path[0] === "templates" && path[1] && path.length === 2 && method === "GET") {
      if (!user) return fail("Жүйеге кіріңіз", 401);
      if (!canAccessModule(user, "templates")) return fail("Үлгілер бөліміне қол жеткізуге рұқсат жоқ", 403);
      const template = store.templates.find(t => t.id === Number(path[1])); if (!template) return fail("Үлгі табылмады", 404);
      if (!accessible(user, template, store)) return fail("Бұл үлгі тек компания мүшелеріне қолжетімді", 403); return json(template);
    }
    if (path[0] === "templates" && path[1] && path[2] === "use" && method === "POST") {
      if (!user) return fail("Жүйеге кіріңіз", 401);
      if (!canAccessModule(user, "templates") || !canAccessModule(user, "editor")) return fail("Үлгіні қолдануға рұқсат жоқ", 403);
      const template = store.templates.find(t => t.id === Number(path[1])); if (!template) return fail("Үлгі табылмады", 404);
      if (!accessible(user, template, store)) return fail("Бұл үлгі тек компания мүшелеріне қолжетімді", 403);
      store.log.push({ owner: user.email, type: "Үлгі", tone: "violet", title: template.title, meta: `${stamp()} · редакторда ашылды` }); await writeStore(store); return json(template);
    }
    if (path[0] === "templates" && method === "POST" && path.length === 1) {
      if (!user) return fail("Жүйеге кіріңіз", 401);
      if (!canAccessModule(user, "templates")) return fail("Үлгілер бөліміне қол жеткізуге рұқсат жоқ", 403);
      const body = await request.json(); if (!body || typeof body !== "object" || Array.isArray(body)) return fail("Сұрау объект болуы керек");
      const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId : undefined;
      if (workspaceId && !store.memberships.some(item => item.workspaceId === workspaceId && item.userId === user.id)) return fail("Компания үлгісін тек компания мүшесі жасай алады", 403);
      if (!workspaceId && !["employee", "admin"].includes(role)) return fail("Жеке үлгі қосуға қызметкер рұқсаты қажет", 403);
      const title = String(body.title || "").trim(), desc = String(body.desc || "").trim(), text = String(body.body || ""), access = body.access === "employee" ? "employee" : "public";
      if (title.length < 3 || title.length > 160) return fail("Атауы 3–160 таңба болуы керек"); if (desc.length > 1000) return fail("Сипаттама тым ұзын"); if (!text.trim()) return fail("Үлгі мәтіні бос"); if (text.length > 200000) return fail("Үлгі мәтіні тым үлкен", 413);
      const designBody = body.design && typeof body.design === "object" ? body.design as Record<string, unknown> : {};
      const theme = ["classic", "modern", "minimal"].includes(String(designBody.theme)) ? designBody.theme as "classic" | "modern" | "minimal" : "classic";
      const accent = /^#[0-9a-fA-F]{6}$/.test(String(designBody.accent || "")) ? String(designBody.accent) : "#2563eb";
      const category = body.category === "table" || (!body.category && /<table\b/i.test(text)) ? "table" : "document";
      const template: Template = { id: Math.max(0, ...store.templates.map(t => t.id)) + 1, title, desc, body: text, access, owner: user.email, workspaceId, category, design: { theme, accent } };
      store.templates.push(template); store.log.push({ owner: user.email, type: "Үлгі", tone: "violet", title, meta: `${stamp()} · жаңа үлгі қосылды` }); await writeStore(store); return json(template, 201);
    }
    if (path[0] === "templates" && path[1] && method === "PATCH" && path.length === 2) {
      if (!user) return fail("Жүйеге кіріңіз", 401);
      if (!canAccessModule(user, "templates")) return fail("Үлгілер бөліміне қол жеткізуге рұқсат жоқ", 403);
      const template = store.templates.find(item => item.id === Number(path[1])); if (!template) return fail("Үлгі табылмады", 404);
      if (template.owner === "system" && role !== "admin") return fail("Жүйелік үлгіні тек әкімші өзгерте алады", 403);
      const workspaceAdmin = !!template.workspaceId && store.memberships.some(item => item.workspaceId === template.workspaceId && item.userId === user.id && item.role === "admin");
      if (role !== "admin" && template.owner !== user.email && !workspaceAdmin) return fail("Тек өз үлгіңізді немесе компания әкімшісі ретінде ортақ үлгіні өзгерте аласыз", 403);
      const body = await request.json(); if (!body || typeof body !== "object" || Array.isArray(body)) return fail("Сұрау объект болуы керек");
      const title = String(body.title || "").trim(), desc = String(body.desc || "").trim(), text = String(body.body || ""), designBody = body.design && typeof body.design === "object" ? body.design as Record<string, unknown> : {};
      if (title.length < 3 || title.length > 160) return fail("Атауы 3–160 таңба болуы керек"); if (desc.length > 1000) return fail("Сипаттама тым ұзын"); if (!text.trim()) return fail("Үлгі мәтіні бос"); if (text.length > 200000) return fail("Үлгі мәтіні тым үлкен", 413);
      const theme = ["classic", "modern", "minimal"].includes(String(designBody.theme)) ? designBody.theme as "classic" | "modern" | "minimal" : "classic";
      const accent = /^#[0-9a-fA-F]{6}$/.test(String(designBody.accent || "")) ? String(designBody.accent) : "#2563eb";
      template.title = title; template.desc = desc; template.body = text; template.access = body.access === "employee" ? "employee" : "public"; template.category = body.category === "table" || (!body.category && /<table\b/i.test(text)) ? "table" : "document"; template.design = { theme, accent };
      store.log.push({ owner: user.email, type: "Үлгі", tone: "violet", title, meta: `${stamp()} · үлгі жаңартылды` }); await writeStore(store); return json(template);
    }
    if (path[0] === "templates" && path[1] && method === "DELETE") {
      if (!user) return fail("Жүйеге кіріңіз", 401);
      if (!canAccessModule(user, "templates")) return fail("Үлгілер бөліміне қол жеткізуге рұқсат жоқ", 403);
      const template = store.templates.find(t => t.id === Number(path[1])); if (!template) return fail("Үлгі табылмады", 404);
      if (template.owner === "system" && role !== "admin") return fail("Жүйелік үлгіні тек әкімші өшіре алады", 403);
      const workspaceAdmin = !!template.workspaceId && store.memberships.some(item => item.workspaceId === template.workspaceId && item.userId === user.id && item.role === "admin");
      if (role !== "admin" && template.owner !== user.email && !workspaceAdmin) return fail("Тек өз үлгіңізді немесе компания әкімшісі ретінде ортақ үлгіні өшіре аласыз", 403);
      store.templates = store.templates.filter(t => t.id !== template.id);
      if (template.owner === "system") store.deletedTemplateIds = [...new Set([...(store.deletedTemplateIds || []), template.id])];
      store.log.push({ owner: user.email, type: "Үлгі", tone: "rose", title: template.title, meta: `${stamp()} · үлгі өшірілді` });
      await writeStore(store); return json({ ok: true });
    }
    if (path[0] === "history" && path[1] === "trash" && method === "GET") { if (!user) return fail("Жүйеге кіріңіз", 401); if (!canAccessModule(user, "history")) return fail("Тарих бөліміне қол жеткізуге рұқсат жоқ", 403); return json(store.historyTrash.filter(row => row.owner === user.email).reverse()); }
    if (path[0] === "history" && path[1] === "trash" && (method === "POST" || method === "DELETE")) {
      if (!user) return fail("Жүйеге кіріңіз", 401);
      if (!canAccessModule(user, "history")) return fail("Тарих бөліміне қол жеткізуге рұқсат жоқ", 403);
      let body;
      try { body = await request.json(); } catch { return fail("JSON сұрауының форматы қате"); }
      if (!body || typeof body.type !== "string" || typeof body.title !== "string" || typeof body.meta !== "string") return fail("Тарих жазбасы көрсетілмеген");
      const index = store.historyTrash.findIndex(row => row.owner === user.email && sameHistoryEntry(row, body));
      if (index < 0) return fail("Себеттегі тарих жазбасы табылмады", 404);
      const [entry] = store.historyTrash.splice(index, 1);
      if (method === "POST") store.log.push({ owner: entry.owner, type: entry.type, tone: entry.tone, title: entry.title, meta: entry.meta, ...(entry.documentId ? { documentId: entry.documentId } : {}) });
      await writeStore(store);
      return json({ ok: true });
    }
    if (path[0] === "history" && method === "GET") { if (!user) return fail("Жүйеге кіріңіз", 401); if (!canAccessModule(user, "history")) return fail("Тарих бөліміне қол жеткізуге рұқсат жоқ", 403); return json(store.log.filter(row => row.owner === user.email).reverse()); }
    if (path[0] === "history" && method === "DELETE") {
      if (!user) return fail("Жүйеге кіріңіз", 401);
      if (!canAccessModule(user, "history")) return fail("Тарих бөліміне қол жеткізуге рұқсат жоқ", 403);
      let body;
      try { body = await request.json(); } catch { return fail("JSON сұрауының форматы қате"); }
      if (!body || typeof body.type !== "string" || typeof body.title !== "string" || typeof body.meta !== "string") return fail("Тарих жазбасы көрсетілмеген");
      const index = store.log.findIndex(row => row.owner === user.email && sameHistoryEntry(row, body));
      if (index < 0) return fail("Тарих жазбасы табылмады", 404);
      const [entry] = store.log.splice(index, 1);
      store.historyTrash.push({ ...entry, trashedAt: new Date().toISOString() });
      await writeStore(store);
      return json({ ok: true });
    }
    if (path[0] === "users" && path[1] === "bulk" && method === "POST") {
      if (!user || role !== "admin") return fail("Бұл бөлім тек әкімшіге арналған", user ? 403 : 401);
      const body = await request.json();
      const action = body?.action;
      const emails = Array.isArray(body?.emails) ? [...new Set(body.emails.filter((email: unknown): email is string => typeof email === "string").map((email: string) => email.trim().toLowerCase()))] : [];
      if (!(action === "suspend" || action === "restore") || emails.length < 1 || emails.length > 100) return fail("Жаппай әрекеттің деректері қате");
      if (emails.includes(user.email)) return fail("Өз аккаунтыңызды жаппай әрекетке қоса алмайсыз", 409);
      const targets = emails.map(email => store.users.find(person => person.email === email));
      if (targets.some(target => !target)) return fail("Таңдалған пайдаланушылардың бірі табылмады", 404);
      const resolved = targets as User[];
      if (action === "suspend" && resolved.some(target => target.role === "admin" && !target.suspendedAt) && store.users.filter(person => person.role === "admin" && !person.suspendedAt && !emails.includes(person.email)).length < 1) return fail("Жүйеде кемінде бір белсенді әкімші қалуы керек", 409);
      for (const target of resolved) {
        if (action === "suspend" && !target.suspendedAt) {
          target.suspendedAt = new Date().toISOString();
          for (const [token, session] of Object.entries(store.sessions)) if (sessionUserId(session) === target.id) delete store.sessions[token];
          await appendAuditEvent({ actorId: user.id, action: "admin.user.suspend", resourceType: "user", resourceId: target.id, metadata: { targetEmail: target.email, bulk: true } });
        } else if (action === "restore" && target.suspendedAt) {
          target.suspendedAt = null;
          await appendAuditEvent({ actorId: user.id, action: "admin.user.reactivate", resourceType: "user", resourceId: target.id, metadata: { targetEmail: target.email, bulk: true } });
        }
      }
      store.log.push({ owner: user.email, type: "Әкімші аудиті", tone: action === "suspend" ? "rose" : "blue", title: action === "suspend" ? "Пайдаланушылар жаппай тоқтатылды" : "Пайдаланушылар жаппай қайта қосылды", meta: `${stamp()} · ${emails.join(", ")}` });
      await writeStore(store);
      return json({ ok: true, affected: resolved.length });
    }
    if (path[0] === "users" && method === "GET") {
      if (role !== "admin") return fail("Бұл бөлім тек әкімшіге арналған", user ? 403 : 401);
      const params = new URL(request.url).searchParams;
      const pageSize = 20, page = Math.max(1, Number.parseInt(params.get("page") || "1", 10) || 1);
      const query = (params.get("q") || "").trim().toLocaleLowerCase();
      const roleFilter = params.get("role") || "all", statusFilter = params.get("status") || "all", accountFilter = params.get("account") || "all", sort = params.get("sort") || "name";
      const roles = ["admin", "employee", "user"];
      const matching = store.users.filter(person => {
        const personRole = roles.includes(person.role) ? person.role : "user";
        return (!query || `${person.name || ""} ${person.email || ""}`.toLocaleLowerCase().includes(query))
          && (roleFilter === "all" || personRole === roleFilter)
          && (statusFilter === "all" || (statusFilter === "verified") === !!person.emailVerifiedAt)
          && (accountFilter === "all" || (accountFilter === "suspended") === !!person.suspendedAt);
      }).sort((a, b) => {
        const roleA = roles.includes(a.role) ? a.role : "user", roleB = roles.includes(b.role) ? b.role : "user";
        const byName = (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" }) || (a.email || "").localeCompare(b.email || "");
        if (sort === "role" || sort === "role-desc") return (roles.indexOf(roleA) - roles.indexOf(roleB)) * (sort === "role-desc" ? -1 : 1) || byName;
        if (sort === "status" || sort === "status-desc") return (Number(!!b.emailVerifiedAt) - Number(!!a.emailVerifiedAt)) * (sort === "status-desc" ? -1 : 1) || byName;
        return byName;
      });
      if (params.get("export") === "csv") {
        const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
        const csv = ["id,name,email,role,emailVerified,suspended", ...matching.map(person => [person.id, person.name, person.email, person.role, !!person.emailVerifiedAt, !!person.suspendedAt].map(escape).join(","))].join("\r\n");
        return new Response(`\uFEFF${csv}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="users.csv"', "Cache-Control": "private, no-store" } });
      }
      const total = matching.length;
      const rows = matching.slice((page - 1) * pageSize, page * pageSize);
      const users = rows.map(({ id, name, email, role: storedRole, permissions, emailVerifiedAt, avatar, company, position, suspendedAt }) => {
        const userRole = roles.includes(storedRole) ? storedRole : "user";
        const activeSessions = Object.values(store.sessions).filter(session => sessionUserId(session) === id);
        const lastSessionAt = activeSessions.map(session => typeof session === "string" ? "" : session.createdAt).filter(Boolean).sort().at(-1) || null;
        return { id, name, email, role: userRole, permissions: effectivePermissions(withRoleDefaults(store, { id, name, email, role: userRole, permissions } as User)), emailVerified: !!emailVerifiedAt, suspendedAt: suspendedAt || null, activeSessionCount: activeSessions.length, lastSessionAt, avatar: avatar || null, company: company || "", position: position || "", documents: store.documents.filter(document => document.owner === email && !document.deletedAt).map(({ id: documentId, title, source, createdAt, updatedAt }) => ({ id: documentId, title, source, createdAt, updatedAt })), activity: store.log.filter(entry => entry.owner === email).slice(-20).reverse().map(({ type, title, meta, documentId }) => ({ type, title, meta, documentId })) };
      });
      const counts = { total: store.users.length, verified: store.users.filter(person => !!person.emailVerifiedAt).length, admin: store.users.filter(person => person.role === "admin").length, employee: store.users.filter(person => person.role === "employee").length };
      return json({ users, total, page, pageSize, counts });
    }
    if (path[0] === "users" && path[1] && method === "PATCH") {
      if (!user || role !== "admin") return fail("Бұл бөлім тек әкімшіге арналған", user ? 403 : 401);
      const email = path[1], body = await request.json(); if (!body || typeof body !== "object" || Array.isArray(body)) return fail("Сұрау объект болуы керек");
      const target = store.users.find(item => item.email === email); if (!target) return fail("Пайдаланушы табылмады", 404);
      if (body.role !== undefined) {
        const nextRole = String(body.role); if (!["user", "employee", "admin"].includes(nextRole)) return fail("Рөл қате");
        if (email === user.email) return fail("Өз рөліңізді өзгертуге болмайды");
        if (target.role === "admin" && nextRole !== "admin" && !target.suspendedAt && store.users.filter(item => item.role === "admin" && !item.suspendedAt).length <= 1) return fail("Жүйеде кемінде бір белсенді әкімші қалуы керек", 409);
        if (target.role !== nextRole) {
          const previousRole = target.role;
          target.role = nextRole as User["role"];
          if (previousRole === "admin") {
            const savedPermissions = Array.isArray(target.permissions) ? target.permissions.filter(value => accessModules.includes(value)) : [];
            target.permissions = savedPermissions.length ? savedPermissions : ["dashboard"];
          }
          store.log.push({ owner: user.email, type: "Әкімші аудиті", tone: "blue", title: "Пайдаланушы рөлі өзгертілді", meta: `${stamp()} · ${target.email} · ${previousRole} → ${nextRole}` });
          await appendAuditEvent({ actorId: user.id, action: "admin.user.role_change", resourceType: "user", resourceId: target.id, metadata: { targetEmail: target.email, fromRole: previousRole, toRole: nextRole } });
        }
      }
      if (body.suspended !== undefined) {
        if (typeof body.suspended !== "boolean") return fail("Аккаунт күйі қате");
        if (target.id === user.id) return fail("Өз аккаунтыңызды тоқтата алмайсыз");
        if (body.suspended && target.role === "admin" && !target.suspendedAt && store.users.filter(item => item.role === "admin" && !item.suspendedAt).length <= 1) return fail("Жүйеде кемінде бір белсенді әкімші қалуы керек", 409);
        if (body.suspended && !target.suspendedAt) {
          target.suspendedAt = new Date().toISOString();
          for (const [token, session] of Object.entries(store.sessions)) if (sessionUserId(session) === target.id) delete store.sessions[token];
          store.log.push({ owner: user.email, type: "Әкімші аудиті", tone: "rose", title: "Пайдаланушы аккаунты уақытша тоқтатылды", meta: `${stamp()} · ${target.email}` });
          await appendAuditEvent({ actorId: user.id, action: "admin.user.suspend", resourceType: "user", resourceId: target.id, metadata: { targetEmail: target.email } });
        } else if (!body.suspended && target.suspendedAt) {
          target.suspendedAt = null;
          store.log.push({ owner: user.email, type: "Әкімші аудиті", tone: "blue", title: "Пайдаланушы аккаунты қайта қосылды", meta: `${stamp()} · ${target.email}` });
          await appendAuditEvent({ actorId: user.id, action: "admin.user.reactivate", resourceType: "user", resourceId: target.id, metadata: { targetEmail: target.email } });
        }
      }
      if (body.permissions !== undefined) {
        if (!Array.isArray(body.permissions) || body.permissions.some((value: unknown) => typeof value !== "string" || !accessModules.includes(value as typeof accessModules[number]))) return fail("Рұқсаттар тізімі қате");
        if (target.role === "admin") return fail("Әкімшіге барлық бөлімдер қолжетімді");
        const previousPermissions = effectivePermissions(withRoleDefaults(store, target));
        const nextPermissions = [...new Set(body.permissions as typeof accessModules[number][])];
        target.permissions = nextPermissions;
        if (previousPermissions.join(",") !== nextPermissions.join(",")) {
          store.log.push({ owner: user.email, type: "Әкімші аудиті", tone: "blue", title: "Пайдаланушы бөлімдерінің рұқсаттары өзгертілді", meta: `${stamp()} · ${target.email} · ${previousPermissions.join(", ")} → ${nextPermissions.join(", ")}` });
          await appendAuditEvent({ actorId: user.id, action: "admin.user.permissions_change", resourceType: "user", resourceId: target.id, metadata: { targetEmail: target.email, fromPermissions: previousPermissions.join(","), toPermissions: nextPermissions.join(",") } });
        }
      }
      await writeStore(store);
      return json({ name: target.name, email: target.email, role: target.role, permissions: effectivePermissions(withRoleDefaults(store, target)), emailVerified: !!target.emailVerifiedAt, suspendedAt: target.suspendedAt || null });
    }
    return fail("API маршрут табылмады", 404);
  } catch (error) { return apiError(error); }
}
const lockedHandle = (request: Request) => {
  const pathname = new URL(request.url).pathname;
  const handlerOwnsLock = /^\/api\/(documents|approvals|workspaces|projects)(\/|$)/.test(pathname) || (request.method === "POST" && pathname === "/api/analysis/run");
  if (handlerOwnsLock) return handle(request);
  return request.method === "GET" ? withStoreReadLock(() => handle(request)) : withStoreLock(() => handle(request));
};
export const GET = lockedHandle;
export const POST = lockedHandle;
export const PATCH = lockedHandle;
export const DELETE = lockedHandle;

