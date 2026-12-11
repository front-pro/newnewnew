import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import type { TeamProject, ProjectTaskStatus } from "../lib/projects";
import { appendAuditEvent, clearProjectCallState, consumeProjectCallSignals, currentUser, enqueueProjectCallSignal, joinProjectCallPresence, listProjectCallPresence, readStore, removeProjectCallPresence, upsertProjectCallPresence, withStoreLock, withStoreReadLock, writeStore } from "./auth/_lib";

const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const fail = (error: string, status = 400) => json({ error }, status);

export function handleProjectRequest(request: Request, path: string[]) {
  const run = () => handleProjectRequestUnlocked(request, path);
  return request.method === "GET" ? withStoreReadLock(run) : withStoreLock(run);
}

async function handleProjectRequestUnlocked(request: Request, path: string[]) {
  const store = await readStore(), user = await currentUser(request, store), method = request.method;
  if (!user) return fail("Жүйеге кіріңіз", 401);
  const now = () => new Date().toISOString();
  const canAccessProject = (project: TeamProject, userId: string) => project.members.some(member => member.userId === userId) || (!!project.workspaceId && store.memberships.some(member => member.workspaceId === project.workspaceId && member.userId === userId));
  const projectFor = (id: string) => store.projects.find(project => project.id === id && canAccessProject(project, user.id));
  if (path[1] === "calls" && path.length === 3) {
    const project = projectFor(path[0]);
    if (!project) return fail("Жоба табылмады немесе қоңырауға рұқсатыңыз жоқ", 403);
    const roomId = "main";
    if (path[2] === "config" && method === "GET") {
      const stunUrls = (process.env.KT_STUN_URLS || "stun:stun.l.google.com:19302").split(",").map(value => value.trim()).filter(Boolean);
      const turnUrls = (process.env.KT_TURN_URLS || "").split(",").map(value => value.trim()).filter(Boolean);
      const iceServers: { urls: string[]; username?: string; credential?: string }[] = stunUrls.length ? [{ urls: stunUrls }] : [];
      if (turnUrls.length && process.env.KT_TURN_USERNAME && process.env.KT_TURN_CREDENTIAL) iceServers.push({ urls: turnUrls, username: process.env.KT_TURN_USERNAME, credential: process.env.KT_TURN_CREDENTIAL });
      return json({ iceServers, maximumParticipants: 5, turnConfigured: iceServers.some(server => server.urls.some(entry => entry.startsWith("turn:"))) });
    }
    if (path[2] === "participants" && method === "GET") {
      const presence = await listProjectCallPresence(project.id, roomId);
      return json(presence.flatMap(entry => { const person = store.users.find(candidate => candidate.id === entry.userId); return person ? [{ id: person.id, name: person.name, avatar: person.avatar || null }] : []; }));
    }
    if (path[2] === "presence" && method === "POST") {
      let body; try { body = await request.json(); } catch { return fail("Сұрау пішімі қате"); }
      if (body?.action === "leave") await removeProjectCallPresence(project.id, roomId, user.id);
      else if (body?.action === "join") {
        const wasEmpty = (await listProjectCallPresence(project.id, roomId)).length === 0;
        if (!(await joinProjectCallPresence(project.id, roomId, user.id))) return fail("Бір қоңырауға ең көбі 5 адам қатыса алады", 409);
        if (wasEmpty) {
          const recipientIds = new Set([...project.members.map(member => member.userId), ...(project.workspaceId ? store.memberships.filter(member => member.workspaceId === project.workspaceId).map(member => member.userId) : [])]);
          for (const recipientId of recipientIds) {
            if (recipientId === user.id) continue;
            const recipient = store.users.find(candidate => candidate.id === recipientId);
            if (recipient) store.log.push({ owner: recipient.email, type: "Хабарландыру", tone: "green", title: "Команда бейнеқоңырауды бастады", meta: project.name, notification: { read: false, kind: "project-call", projectId: project.id } });
          }
          await writeStore(store);
        }
      } else if (body?.action === "heartbeat") await upsertProjectCallPresence(project.id, roomId, user.id);
      else return fail("Қоңырау күйі қате");
      return json({ ok: true });
    }
    if (path[2] === "signals" && method === "POST") {
      let body; try { body = await request.json(); } catch { return fail("Сұрау пішімі қате"); }
      if (body?.action === "poll") return json(await consumeProjectCallSignals(project.id, roomId, user.id));
      const recipientId = typeof body?.recipientId === "string" ? body.recipientId : "", type = body?.type;
      if (!canAccessProject(project, recipientId) || recipientId === user.id || !["offer", "answer", "ice", "leave"].includes(type) || JSON.stringify(body?.payload ?? null).length > 32000) return fail("Қоңырау сигналы жарамсыз");
      const present = await listProjectCallPresence(project.id, roomId);
      if (!present.some(entry => entry.userId === recipientId)) return fail("Қатысушы қоңырауда жоқ", 409);
      try { await enqueueProjectCallSignal(project.id, roomId, user.id, recipientId, type, body.payload); }
      catch (error) { return fail(error instanceof Error ? error.message : "Қоңырау сигналын жіберу мүмкін болмады", 429); }
      return json({ ok: true }, 201);
    }
    return fail("Қоңырау API жолы табылмады", 404);
  }
  if (!path.length && method === "GET") return json(store.projects.filter(project => canAccessProject(project, user.id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  if (!path.length && method === "POST") {
    let body; try { body = await request.json(); } catch { return fail("Сұрау пішімі қате"); }
    const name = typeof body?.name === "string" ? body.name.trim() : "", description = typeof body?.description === "string" ? body.description.trim() : "";
    if (name.length < 3 || name.length > 100 || description.length > 1000) return fail("Жоба атауы 3–100, сипаттамасы 1 000 таңбаға дейін болуы керек");
    const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId : undefined;
    if (workspaceId && !store.memberships.some(membership => membership.workspaceId === workspaceId && membership.userId === user.id)) return fail("Бұл компанияның мүшесі емессіз", 403);
    const createdAt = now();
    const project: TeamProject = { id: randomUUID(), name, description, ...(workspaceId ? { workspaceId } : {}), ownerId: user.id, createdAt, updatedAt: createdAt, members: [{ userId: user.id, email: user.email, name: user.name, role: "owner", joinedAt: createdAt }], documentIds: [], tasks: [], messages: [], meetings: [] };
    store.projects.push(project); await writeStore(store);
    await appendAuditEvent({ workspaceId, actorId: user.id, action: "project.create", resourceType: "project", resourceId: project.id });
    return json(project, 201);
  }
  if (path.length === 2 && path[1] === "invite" && method === "POST") {
    const project = projectFor(path[0]); if (!project) return fail("Жоба табылмады", 404);
    if (project.ownerId !== user.id) return fail("Жоба иесінің рұқсаты қажет", 403);
    let body; try { body = await request.json(); } catch { return fail("Сұрау пішімі қате"); }
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const invitee = store.users.find(person => person.email.toLowerCase() === email);
    if (!/^\S+@\S+\.\S+$/.test(email) || !invitee) return fail("Жүйеде тіркелген қызметкердің email-ын енгізіңіз", 404);
    if (canAccessProject(project, invitee.id)) return fail("Бұл пайдаланушыда жобаға қолжетімділік бар", 409);
    if (project.workspaceId && !store.memberships.some(member => member.workspaceId === project.workspaceId && member.userId === invitee.id)) return fail("Алдымен бұл қызметкерді компанияға қосыңыз", 409);
    for (const documentId of project.documentIds || []) { const document = store.documents.find(item => item.id === documentId && !item.deletedAt); if (document) document.shares = [...(document.shares || []).filter(share => share.email !== invitee.email), { email: invitee.email, permission: "editor" }]; }
    project.members.push({ userId: invitee.id, email: invitee.email, name: invitee.name, role: "member", joinedAt: now() }); project.updatedAt = now();
    store.log.push({ owner: invitee.email, type: "Хабарландыру", tone: "blue", title: "Сізді жобаға қосты", meta: project.name, notification: { read: false, kind: "project-invite", projectId: project.id } });
    if ((await listProjectCallPresence(project.id, "main")).length) store.log.push({ owner: invitee.email, type: "Хабарландыру", tone: "green", title: "Команда бейнеқоңырауды бастады", meta: project.name, notification: { read: false, kind: "project-call", projectId: project.id } });
    await writeStore(store); await appendAuditEvent({ workspaceId: project.workspaceId, actorId: user.id, action: "project.member_add", resourceType: "project", resourceId: project.id });
    return json(project);
  }
  const project = path[0] ? projectFor(path[0]) : undefined;
  if (!project) return fail("Жоба табылмады", 404);
  if (path.length === 1 && method === "GET") return json(project);
  if (path.length === 1 && method === "PATCH") {
    if (project.ownerId !== user.id) return fail("Жоба иесінің рұқсаты қажет", 403);
    let body; try { body = await request.json(); } catch { return fail("Сұрау пішімі қате"); }
    if (typeof body?.name === "string") { const name = body.name.trim(); if (name.length < 3 || name.length > 100) return fail("Жоба атауы 3–100 таңба болуы керек"); project.name = name; }
    if (typeof body?.description === "string") { if (body.description.length > 1000) return fail("Сипаттама 1 000 таңбадан аспауы керек"); project.description = body.description.trim(); }
    project.updatedAt = now(); await writeStore(store); return json(project);
  }
  if (path.length === 1 && method === "DELETE") {
    if (project.ownerId !== user.id) return fail("Жоба иесінің рұқсаты қажет", 403);
    await clearProjectCallState(project.id);
    store.projects = store.projects.filter(item => item.id !== project.id); await writeStore(store);
    await appendAuditEvent({ workspaceId: project.workspaceId, actorId: user.id, action: "project.delete", resourceType: "project", resourceId: project.id });
    return json({ ok: true });
  }
  if (path.length === 2 && path[1] === "documents" && method === "POST") {
    if (project.ownerId !== user.id) return fail("Жоба иесі ғана құжат тіркей алады", 403);
    let body; try { body = await request.json(); } catch { return fail("Сұрау пішімі қате"); }
    const documentId = typeof body?.documentId === "string" ? body.documentId : "";
    const document = store.documents.find(item => item.id === documentId && item.owner === user.email && !item.deletedAt);
    if (!document) return fail("Құжат табылмады немесе сіз оның иесі емессіз", 404);
    if (project.workspaceId && document.workspaceId !== project.workspaceId) return fail("Құжат осы компанияның ажырамас бөлігі болуы керек", 409);
    if (!project.workspaceId && document.workspaceId) return fail("Компания құжатын тек сол компанияның жобадарына қосуға болады", 409);
    for (const member of project.members) if (member.userId !== user.id) document.shares = [...(document.shares || []).filter(share => share.email !== member.email), { email: member.email, permission: "editor" }];
    if (!project.documentIds) project.documentIds = [];
    if (!project.documentIds.includes(documentId)) project.documentIds.push(documentId);
    project.updatedAt = now(); await writeStore(store); return json(project.documentIds, 201);
  }
  if (path.length === 3 && path[1] === "members" && method === "DELETE") {
    if (project.ownerId !== user.id) return fail("Жоба иесінің рұқсаты қажет", 403);
    const targetId = path[2];
    if (targetId === project.ownerId) return fail("Жоба иесін алып тастауға болмайды", 409);
    const before = project.members.length; project.members = project.members.filter(member => member.userId !== targetId);
    if (before === project.members.length) return fail("Қатысушы табылмады", 404);
    project.updatedAt = now(); await writeStore(store); return json(project);
  }
  if (path.length === 2 && path[1] === "messages" && method === "POST") {
    let body; try { body = await request.json(); } catch { return fail("Сұрау пішімі қате"); }
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!text || text.length > 4000) return fail("Хабарлама 1–4 000 таңба болуы керек");
    const message = { id: randomUUID(), authorId: user.id, authorName: user.name, text, createdAt: now() };
    project.messages.push(message); project.messages = project.messages.slice(-500); project.updatedAt = now(); await writeStore(store); return json(message, 201);
  }
  if (path.length === 2 && path[1] === "tasks" && method === "POST") {
    let body; try { body = await request.json(); } catch { return fail("Сұрау пішімі қате"); }
    const title = typeof body?.title === "string" ? body.title.trim() : "", description = typeof body?.description === "string" ? body.description.trim() : "";
    const dueDate = typeof body?.dueDate === "string" ? body.dueDate : "";
    if (title.length < 2 || title.length > 160 || description.length > 1000) return fail("Тапсырма атауы 2–160, сипаттамасы 1 000 таңбаға дейін болуы керек");
    if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return fail("Мерзім күнін дұрыс таңдаңыз");
    const assigneeId = typeof body.assigneeId === "string" ? body.assigneeId : undefined;
    if (assigneeId && !project.members.some(member => member.userId === assigneeId)) return fail("Орындаушы жоба мүшесі болуы керек");
    const createdAt = now();
    const task = { id: randomUUID(), title, description, status: "todo" as const, ...(assigneeId ? { assigneeId } : {}), ...(dueDate ? { dueDate } : {}), createdBy: user.id, createdAt, updatedAt: createdAt };
    project.tasks.push(task); project.updatedAt = createdAt; await writeStore(store); return json(task, 201);
  }
  if (path.length === 3 && path[1] === "tasks" && method === "PATCH") {
    let body; try { body = await request.json(); } catch { return fail("Сұрау пішімі қате"); }
    const task = project.tasks.find(item => item.id === path[2]); if (!task) return fail("Тапсырма табылмады", 404);
    const status: ProjectTaskStatus = body.status;
    if (!["todo", "doing", "done"].includes(status)) return fail("Тапсырма күйі дұрыс емес");
    task.status = status;
    if (body.assigneeId !== undefined) { if (body.assigneeId && !project.members.some(member => member.userId === body.assigneeId)) return fail("Орындаушы жоба мүшесі болуы керек"); task.assigneeId = body.assigneeId || undefined; }
    task.updatedAt = now(); project.updatedAt = task.updatedAt; await writeStore(store);
    await appendAuditEvent({ workspaceId: project.workspaceId, actorId: user.id, action: "project.task_update", resourceType: "project", resourceId: project.id, metadata: { status } });
    return json(task);
  }
  if (path.length === 2 && path[1] === "meetings" && method === "POST") {
    let body; try { body = await request.json(); } catch { return fail("Сұрау пішімі қате"); }
    const title = typeof body?.title === "string" ? body.title.trim().slice(0, 120) : "";
    const provider = body?.provider;
    if (!title || !["jitsi", "google-meet", "zoom"].includes(provider)) return fail("Кездесу атауы мен сервисін таңдаңыз");
    let url = "";
    if (provider === "jitsi") url = `https://meet.jit.si/${encodeURIComponent(`kt-${project.id.slice(0, 8)}-${randomUUID()}`)}`;
    else {
      try { const parsed = new URL(String(body.url || "")); const allowed = provider === "zoom" ? ["zoom.us", "www.zoom.us"] : ["meet.google.com"]; if (parsed.protocol !== "https:" || !allowed.includes(parsed.hostname)) return fail("Таңдалған сервиске арналған жарамды HTTPS сілтеме енгізіңіз"); url = parsed.toString(); }
      catch { return fail("Google Meet немесе Zoom сілтемесін енгізіңіз"); }
    }
    const meeting = { id: randomUUID(), title, provider, url, createdBy: user.id, createdAt: now() };
    project.meetings.push(meeting); project.meetings = project.meetings.slice(-100); project.updatedAt = meeting.createdAt; await writeStore(store);
    await appendAuditEvent({ workspaceId: project.workspaceId, actorId: user.id, action: "project.meeting_create", resourceType: "project", resourceId: project.id });
    return json(meeting, 201);
  }
  return fail("Жоба API жолы табылмады", 404);
}
