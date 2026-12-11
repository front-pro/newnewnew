"use client";

import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";
import { useLanguage } from "./LanguageProvider";
import type { SessionUser } from "./workspace-context";
import { button } from "./styles";

type Project = { id: string; name: string };
type Participant = { id: string; name: string; avatar: string | null };
type Signal = { id: number; senderId: string; type: "offer" | "answer" | "ice" | "leave"; payload: unknown };
type IceConfig = { iceServers: RTCIceServer[]; maximumParticipants: number; turnConfigured: boolean };
type ApiPeer = { connection: RTCPeerConnection; candidates: RTCIceCandidateInit[] };

function RemoteVideo({ stream, name }: { stream: MediaStream; name: string }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (video.current) { video.current.srcObject = stream; void video.current.play().catch(() => {}); } }, [stream]);
  return <div className="relative min-h-44 overflow-hidden rounded-2xl bg-slate-950"><video ref={video} autoPlay playsInline className="size-full min-h-44 object-cover"/><span className="absolute bottom-3 left-3 rounded-full bg-black/55 px-3 py-1 text-xs text-white">{name}</span></div>;
}

export default function ProjectVideoCall({ project, user, onClose }: { project: Project; user: SessionUser; onClose: () => void }) {
  const { tr } = useLanguage();
  const localVideo = useRef<HTMLVideoElement>(null), streamRef = useRef<MediaStream | null>(null), mediaRequest = useRef<Promise<MediaStream> | null>(null), mounted = useRef(false), peers = useRef<Map<string, ApiPeer>>(new Map()), polling = useRef(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null), [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [participants, setParticipants] = useState<Participant[]>([]), [muted, setMuted] = useState(false), [cameraOff, setCameraOff] = useState(false), [error, setError] = useState(""), [state, setState] = useState("Қосылуда…"), [turnConfigured, setTurnConfigured] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const base = `/api/projects/${encodeURIComponent(project.id)}/calls`;

  useEffect(() => {
    let active = true, heartbeat: number | undefined, participantTimer: number | undefined, signalTimer: number | undefined; mounted.current = true;
    const activePeers = peers.current;
    const send = async (recipientId: string, type: Signal["type"], payload: unknown) => {
      try { const response = await fetch(`${base}/signals`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recipientId, type, payload }) }); if (!response.ok && active) { const result = await response.json(); setError(tr(result.error || "Қоңырау сигналы жіберілмеді")); } }
      catch { if (active) setError(tr("Қоңырау серверіне қосылу үзілді.")); }
    };
    const createPeer = (participant: Participant, config: IceConfig, local: MediaStream) => {
      const existing = peers.current.get(participant.id);
      if (existing) return existing;
      const connection = new RTCPeerConnection({ iceServers: config.iceServers });
      const peer: ApiPeer = { connection, candidates: [] };
      peers.current.set(participant.id, peer);
      local.getTracks().forEach(track => connection.addTrack(track, local));
      connection.onicecandidate = event => { if (event.candidate) void send(participant.id, "ice", event.candidate.toJSON()); };
      connection.ontrack = event => {
        const media = event.streams[0] || new MediaStream([event.track]);
        setRemoteStreams(current => ({ ...current, [participant.id]: media }));
      };
      connection.onconnectionstatechange = () => { if (connection.connectionState === "failed" && active) setError(tr("Байланыс орнамады. TURN серверін баптау қажет болуы мүмкін.")); };
      return peer;
    };
    const applyPendingIce = async (peer: ApiPeer) => {
      for (const candidate of peer.candidates.splice(0)) await peer.connection.addIceCandidate(candidate).catch(() => {});
    };
    async function run() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Камера мен микрофон тек HTTPS немесе localhost бетінде ашылады.");
        const configResponse = await fetch(`${base}/config`, { cache: "no-store" });
        const configData = await configResponse.json();
        if (!configResponse.ok) throw new Error(configData.error || "Қоңырау баптауын алу мүмкін болмады");
        const config = configData as IceConfig;
        setTurnConfigured(config.turnConfigured);
        const request = mediaRequest.current || (mediaRequest.current = navigator.mediaDevices.getUserMedia({ audio: true, video: true }));
        let local: MediaStream;
        try { local = await request; } catch (error) { if (mediaRequest.current === request) mediaRequest.current = null; throw error; }
        if (!active) { if (!mounted.current) local.getTracks().forEach(track => track.stop()); return; }
        streamRef.current = local; setLocalStream(local); if (localVideo.current) localVideo.current.srcObject = local;
        const entered = await fetch(`${base}/presence`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "join" }) });
        const enteredData = await entered.json(); if (!entered.ok) throw new Error(enteredData.error || "Қоңырауға кіру мүмкін болмады");
        setState(tr("Қоңырауда"));
        heartbeat = window.setInterval(() => { void fetch(`${base}/presence`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "heartbeat" }) }).catch(() => {}); }, 5000);
        participantTimer = window.setInterval(async () => {
          try {
            const response = await fetch(`${base}/participants?room=main`, { cache: "no-store" });
            const people = await response.json(); if (!response.ok || !active) return;
            const others = (people as Participant[]).filter(person => person.id !== user.id);
            setParticipants(people as Participant[]);
            const activeIds = new Set(others.map(person => person.id));
            for (const [id, peer] of peers.current) if (!activeIds.has(id)) { peer.connection.close(); peers.current.delete(id); setRemoteStreams(current => { const next = { ...current }; delete next[id]; return next; }); }
            for (const person of others) {
              if (user.id < person.id && !peers.current.has(person.id)) {
                const peer = createPeer(person, config, local);
                const offer = await peer.connection.createOffer(); await peer.connection.setLocalDescription(offer); await send(person.id, "offer", peer.connection.localDescription);
              }
            }
          } catch { if (active) setError(tr("Қоңырау қатысушыларын жаңарту мүмкін болмады.")); }
        }, 2500);
        signalTimer = window.setInterval(async () => {
          if (polling.current) return; polling.current = true;
          try {
            const response = await fetch(`${base}/signals`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "poll" }) });
            const signals = await response.json(); if (!response.ok || !active) return;
            for (const signal of signals as Signal[]) {
              if (signal.type === "leave") { const old = peers.current.get(signal.senderId); old?.connection.close(); peers.current.delete(signal.senderId); setRemoteStreams(current => { const next = { ...current }; delete next[signal.senderId]; return next; }); continue; }
              const person = { id: signal.senderId, name: tr("Қатысушы"), avatar: null };
              const peer = createPeer(person, config, local), connection = peer.connection;
              if (signal.type === "offer") {
                await connection.setRemoteDescription(signal.payload as RTCSessionDescriptionInit); await applyPendingIce(peer);
                const answer = await connection.createAnswer(); await connection.setLocalDescription(answer); await send(signal.senderId, "answer", connection.localDescription);
              } else if (signal.type === "answer") { await connection.setRemoteDescription(signal.payload as RTCSessionDescriptionInit); await applyPendingIce(peer); }
              else if (signal.type === "ice") { const candidate = signal.payload as RTCIceCandidateInit; if (connection.remoteDescription) await connection.addIceCandidate(candidate).catch(() => {}); else peer.candidates.push(candidate); }
            }
          } catch { if (active) setError(tr("Қоңырау сигналдарын оқу мүмкін болмады.")); }
          finally { polling.current = false; }
        }, 700);
      } catch (value) {
        streamRef.current?.getTracks().forEach(track => track.stop()); streamRef.current = null; mediaRequest.current = null;
        if (active) {
          setState(tr("Қосылмады"));
          const errorName = value instanceof DOMException || value instanceof Error ? value.name : "";
          const errorMessage = value instanceof Error ? value.message.toLowerCase() : "";
          if (["NotReadableError", "TrackStartError"].includes(errorName) || errorMessage.includes("device in use")) setError(tr("Камера немесе микрофон басқа бағдарламада қолданылып тұр. Басқа қоңырауды жауып, қайта қосылыңыз."));
          else if (["NotAllowedError", "PermissionDeniedError"].includes(errorName)) setError(tr("Браузерге камера мен микрофонды пайдалануға рұқсат беріңіз."));
          else setError(value instanceof Error ? tr(value.message) : tr("Камера немесе микрофонды қосу мүмкін болмады."));
        }
      }
    }
    void run();
    return () => {
      active = false; mounted.current = false;
      if (heartbeat) window.clearInterval(heartbeat); if (participantTimer) window.clearInterval(participantTimer); if (signalTimer) window.clearInterval(signalTimer);
      for (const [id, peer] of activePeers) { void fetch(`${base}/signals`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recipientId: id, type: "leave", payload: null }), keepalive: true }).catch(() => {}); peer.connection.close(); }
      activePeers.clear();
      void fetch(`${base}/presence`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "leave" }), keepalive: true }).catch(() => {});
      streamRef.current?.getTracks().forEach(track => track.stop()); streamRef.current = null;
    };
  }, [base, user.id, tr, attempt]);

  useEffect(() => { if (localVideo.current && localStream) { localVideo.current.srcObject = localStream; void localVideo.current.play().catch(() => {}); } }, [localStream]);
  const remoteParticipants = participants.filter(person => person.id !== user.id);
  return <section className="fixed inset-0 z-[70] flex flex-col bg-slate-950 text-white" aria-label={tr("Жоба бейнеқоңырауы")}>
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3 sm:px-6"><div><h1 className="font-semibold">{project.name}</h1><p className="text-xs text-slate-400">{tr(state)} · {tr("Қатысушылар")}: {participants.length}/5</p></div><button onClick={onClose} className="rounded-xl border border-white/15 px-3 py-2 text-sm text-slate-200 hover:bg-white/10">{tr("Қоңыраудан шығу")}</button></header>
    {error && <div role="status" className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-amber-300/10 px-3 py-2 text-xs text-amber-100 sm:mx-6"><span>{error}</span>{state === tr("Қосылмады") && <button onClick={() => { setError(""); setState(tr("Қосылуда…")); setAttempt(value => value + 1); }} className="rounded-lg border border-amber-200/40 px-3 py-1.5 font-semibold hover:bg-amber-100/10">{tr("Қайта қосылу")}</button>}</div>}
    {!turnConfigured && <p role="note" className="mx-4 mt-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-300 sm:mx-6">{tr("Екі құрылғы да бірдей HTTPS серверіне кіріп, жоба мүшесі болуы керек. localhost әр құрылғыда бөлек.")}</p>}
    <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-1 gap-3 overflow-auto p-4 sm:grid-cols-2 sm:p-6">{remoteParticipants.map(person => remoteStreams[person.id] ? <RemoteVideo key={person.id} stream={remoteStreams[person.id]} name={person.name}/> : <div key={person.id} className="flex min-h-44 items-center justify-center rounded-2xl bg-slate-900 text-sm text-slate-300">{person.name} · {tr("Қосылуда…")}</div>)}<div className="relative min-h-44 overflow-hidden rounded-2xl bg-slate-900"><video ref={localVideo} autoPlay playsInline muted className={`size-full min-h-44 object-cover ${cameraOff ? "invisible" : ""}`}/>{cameraOff && <div className="absolute inset-0 flex items-center justify-center text-slate-400">{user.name.slice(0, 1).toUpperCase()}</div>}<span className="absolute bottom-3 left-3 rounded-full bg-black/55 px-3 py-1 text-xs">{tr("Сіз")}</span></div>{!remoteParticipants.length && <div className="flex min-h-44 items-center justify-center rounded-2xl border border-dashed border-white/20 px-6 text-center text-sm text-slate-400">{tr("Басқа команда мүшелері қосылғанша күтіңіз. Бұл жобаға рұқсаты бар команда мүшелері қоңырауға кіре алады.")}</div>}</div>
    <footer className="flex items-center justify-center gap-3 border-t border-white/10 px-4 py-4"><button title={tr(muted ? "Микрофонды қосу" : "Микрофонды өшіру")} aria-label={tr(muted ? "Микрофонды қосу" : "Микрофонды өшіру")} onClick={() => { const next = !muted; setMuted(next); streamRef.current?.getAudioTracks().forEach(track => { track.enabled = !next; }); }} className={`flex size-12 items-center justify-center rounded-full ${muted ? "bg-rose-600" : "bg-white/10 hover:bg-white/20"}`}><Icon name={muted ? "micOff" : "mic"}/></button><button title={tr(cameraOff ? "Камераны қосу" : "Камераны өшіру")} aria-label={tr(cameraOff ? "Камераны қосу" : "Камераны өшіру")} onClick={() => { const next = !cameraOff; setCameraOff(next); streamRef.current?.getVideoTracks().forEach(track => { track.enabled = !next; }); }} className={`flex size-12 items-center justify-center rounded-full ${cameraOff ? "bg-rose-600" : "bg-white/10 hover:bg-white/20"}`}><Icon name={cameraOff ? "cameraOff" : "camera"}/></button><button onClick={onClose} className={`${button} bg-rose-600 text-white hover:bg-rose-700`}>{tr("Аяқтау")}</button></footer>
  </section>;
}
