"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient, type SupabaseClient, type RealtimeChannel } from "@supabase/supabase-js";
import { ArrowRight, Ban, Check, Flag, Heart, LockKeyhole, MessageCircle, Mic, MicOff, PhoneOff, RefreshCw, Send, ShieldCheck, Shuffle, Sparkles, Video, VideoOff, Wifi, X } from "lucide-react";

type Mode = "text" | "video";
type Gender = "male" | "female" | "other" | "unspecified";
type Looking = "any" | "male" | "female" | "other";
type Status = "idle" | "searching" | "connecting" | "connected";
type Match = { status: string; match_id?: string; partner_id?: string };
type Message = { id: string; from: "you" | "stranger"; text: string; time: string };

const topics = ["Music", "Movies", "Travel", "Gaming", "Food", "Technology", "Books", "Life", "Art", "Sports"];

export default function Home() {
  const [db, setDb] = useState<SupabaseClient | null>(null);
  const [guest, setGuest] = useState("");
  const [ready, setReady] = useState(false);
  const [setupError, setSetupError] = useState("");
  const [mode, setMode] = useState<Mode>("video");
  const [gender, setGender] = useState<Gender>("unspecified");
  const [looking, setLooking] = useState<Looking>("any");
  const [interests, setInterests] = useState<string[]>([]);
  const [age, setAge] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [match, setMatch] = useState<Match | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [rules, setRules] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const matchRef = useRef<Match | null>(null);
  const guestRef = useRef("");
  const readyTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const remoteVideo = useRef<HTMLVideoElement | null>(null);
  const localVideo = useRef<HTMLVideoElement | null>(null);
  const offerSent = useRef(false);

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) {
      setSetupError("Realtime is not connected yet. Add the two Supabase environment variables in Vercel and run the SQL setup from the repository.");
      return;
    }
    const supabase = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    setDb(supabase);
    let alive = true;
    (async () => {
      const { data } = await supabase.auth.getSession();
      let user = data.session?.user;
      if (!user) {
        const result = await supabase.auth.signInAnonymously();
        if (result.error) throw result.error;
        user = result.data.user ?? undefined;
      }
      if (alive && user) {
        guestRef.current = user.id;
        setGuest(user.id);
        setReady(true);
      }
    })().catch((error: Error) => { if (alive) setSetupError(error.message); });
    return () => { alive = false; };
  }, []);

  useEffect(() => { if (localVideo.current && localStream) localVideo.current.srcObject = localStream; }, [localStream]);
  useEffect(() => { if (remoteVideo.current && remoteStream) remoteVideo.current.srcObject = remoteStream; }, [remoteStream]);

  const cleanup = useCallback(async () => {
    if (readyTimer.current) window.clearInterval(readyTimer.current);
    readyTimer.current = null;
    if (channelRef.current && db) {
      const ch = channelRef.current;
      channelRef.current = null;
      await db.removeChannel(ch);
    }
    if (peerRef.current) { peerRef.current.close(); peerRef.current = null; }
    if (localRef.current) localRef.current.getTracks().forEach((track) => track.stop());
    localRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    offerSent.current = false;
  }, [db]);

  const leave = useCallback(async (notify = true) => {
    if (notify && channelRef.current) void channelRef.current.send({ type: "broadcast", event: "peer-left", payload: {} });
    const hadMatch = Boolean(matchRef.current);
    await cleanup();
    if (db) {
      if (hadMatch) await db.rpc("leave_hush_match");
      else await db.rpc("leave_hush_queue");
    }
    matchRef.current = null;
    setMatch(null);
    setMessages([]);
    setStatus("idle");
  }, [cleanup, db]);

  useEffect(() => () => {
    if (readyTimer.current) window.clearInterval(readyTimer.current);
    if (channelRef.current && db) void db.removeChannel(channelRef.current);
    if (peerRef.current) peerRef.current.close();
    if (localRef.current) localRef.current.getTracks().forEach((track) => track.stop());
  }, [db]);

  const connect = useCallback(async (result: Match, selectedMode: Mode) => {
    if (!db || !result.match_id || !result.partner_id) return;
    matchRef.current = result;
    setMatch(result);
    setStatus("connecting");
    setMessages([]);
    try {
      if (selectedMode === "video") {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        localRef.current = stream;
        setLocalStream(stream);
        const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
        peerRef.current = pc;
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
        pc.ontrack = (event) => { if (event.streams[0]) setRemoteStream(event.streams[0]); };
        pc.onicecandidate = (event) => {
          if (event.candidate && channelRef.current) void channelRef.current.send({
            type: "broadcast", event: "ice-candidate", payload: { candidate: event.candidate.toJSON() }
          });
        };
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === "failed") setNotice("Video connection failed. Try Next to find someone else.");
        };
      }
      const ch = db.channel("room:" + result.match_id, { config: { private: true, broadcast: { self: false, ack: false }, presence: { key: guestRef.current } } });
      channelRef.current = ch;
      const initiator = guestRef.current.localeCompare(result.partner_id) < 0;
      ch.on("broadcast", { event: "chat-message" }, ({ payload }) => {
        if (payload?.from !== guestRef.current && typeof payload?.text === "string") {
          setMessages((items) => [...items, { id: crypto.randomUUID(), from: "stranger", text: payload.text, time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }]);
        }
      });
      ch.on("broadcast", { event: "peer-ready" }, async () => {
        if (readyTimer.current) window.clearInterval(readyTimer.current);
        readyTimer.current = null;
        if (initiator && selectedMode === "video" && peerRef.current && !offerSent.current) {
          offerSent.current = true;
          const offer = await peerRef.current.createOffer();
          await peerRef.current.setLocalDescription(offer);
          await ch.send({ type: "broadcast", event: "offer", payload: { description: offer } });
        }
      });
      ch.on("broadcast", { event: "offer" }, async ({ payload }) => {
        if (!initiator && peerRef.current && payload?.description) {
          await peerRef.current.setRemoteDescription(payload.description);
          const answer = await peerRef.current.createAnswer();
          await peerRef.current.setLocalDescription(answer);
          await ch.send({ type: "broadcast", event: "answer", payload: { description: answer } });
        }
      });
      ch.on("broadcast", { event: "answer" }, async ({ payload }) => {
        if (initiator && peerRef.current && payload?.description) await peerRef.current.setRemoteDescription(payload.description);
      });
      ch.on("broadcast", { event: "ice-candidate" }, async ({ payload }) => {
        if (peerRef.current && payload?.candidate) {
          try { await peerRef.current.addIceCandidate(payload.candidate); } catch { /* ICE may precede remote SDP */ }
        }
      });
      ch.on("broadcast", { event: "peer-left" }, () => {
        setNotice("The other person left the conversation.");
        void leave(false);
      });
      ch.on("presence", { event: "leave" }, () => {
        setNotice("The other person disconnected.");
        void leave(false);
      });
      ch.subscribe(async (state) => {
        if (state === "SUBSCRIBED") {
          await ch.track({ user_id: guestRef.current });
          setStatus("connected");
          const announce = () => {
            if (channelRef.current) void channelRef.current.send({ type: "broadcast", event: "peer-ready", payload: {} });
          };
          announce();
          readyTimer.current = window.setInterval(announce, 1200);
        } else if (state === "CHANNEL_ERROR" || state === "TIMED_OUT") {
          setNotice("Could not join the private room. Please try again.");
          setStatus("idle");
        }
      });
    } catch (error) {
      await db.rpc("leave_hush_match");
      matchRef.current = null;
      setMatch(null);
      await cleanup();
      setStatus("idle");
      setNotice(selectedMode === "video" ? "Camera or microphone unavailable. Allow access and try again." : (error instanceof Error ? error.message : "Could not connect."));
    }
  }, [db, cleanup, leave]);

  useEffect(() => {
    if (status !== "searching" || !db || !guest) return;
    let stopped = false;
    let running = false;
    const poll = async () => {
      if (stopped || running) return;
      running = true;
      const { data, error } = await db.rpc("match_hush_user", {
        p_mode: mode, p_gender: gender, p_looking_for: looking, p_interests: interests
      });
      running = false;
      if (stopped) return;
      if (error) { setNotice(error.message); setStatus("idle"); return; }
      const result = data as Match;
      if (result?.status === "matched" && result.match_id && result.partner_id) {
        stopped = true;
        await connect(result, mode);
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1800);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [status, db, guest, mode, gender, looking, interests, connect]);

  const start = () => {
    if (!age) { setNotice("Please confirm that you are 18 or older and agree to the community rules."); return; }
    if (!ready || !db) { setNotice(setupError || "Your anonymous guest session is starting. Try again in a moment."); return; }
    setNotice(""); setStatus("searching");
  };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = draft.trim().slice(0, 1000);
    if (!text || !channelRef.current || status !== "connected") return;
    setMessages((items) => [...items, { id: crypto.randomUUID(), from: "you", text, time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }]);
    setDraft("");
    await channelRef.current.send({ type: "broadcast", event: "chat-message", payload: { from: guestRef.current, text } });
  };

  const next = async () => { await leave(true); setNotice(""); setStatus("searching"); };
  const report = async () => {
    if (!db || !matchRef.current?.match_id) return;
    const reason = window.prompt("Briefly describe the issue. Do not include personal information.");
    if (!reason?.trim()) return;
    const { error } = await db.rpc("report_hush_user", { p_match_id: matchRef.current.match_id, p_reason: reason.trim().slice(0, 500) });
    setNotice(error ? "Report failed. Please leave this conversation." : "Report submitted. Thank you.");
  };
  const block = async () => {
    if (!db || !matchRef.current?.partner_id) return;
    const { error } = await db.rpc("block_hush_user", { p_user_id: matchRef.current.partner_id });
    await leave(true);
    setNotice(error ? "Could not block this user." : "User blocked. You will not be matched again.");
  };
  const initials = guest ? guest.slice(0, 2).toUpperCase() : "HU";
  const inRoom = status === "connecting" || status === "connected";

  return <main className="hush-app">
    <header className="hush-header">
      <a className="hush-brand" href="/"><span className="hush-logo">h</span> hush<span className="brand-period">.</span></a>
      <div className="header-center"><span className="live-dot"/> ANONYMOUS CONVERSATIONS</div>
      <button className="rules-trigger" onClick={() => setRules(true)}><ShieldCheck size={16}/> Safety</button>
    </header>
    <section className="hush-hero">
      <div className="hero-eyebrow"><Sparkles size={14}/> THE INTERNET, A LITTLE MORE HUMAN</div>
      <h1>Strangers today.<br/><em>Stories tomorrow.</em></h1>
      <p className="hero-description">One little hello can go anywhere. Meet someone new, share a moment, and leave whenever you like.</p>
      <div className="hero-trust"><span><LockKeyhole size={14}/> No sign-up</span><span><Shuffle size={14}/> One-click next</span><span><ShieldCheck size={14}/> You stay in control</span></div>
    </section>

    {!inRoom ? <section className="lobby-card">
      <div className="lobby-heading"><div><span className="section-label">YOUR NEXT CONVERSATION</span><h2>{status === "searching" ? "Finding your person…" : "Who will you meet?"}</h2><p>{status === "searching" ? "You are in the queue. Looking for a compatible stranger." : "Choose how you want to say hello."}</p></div><span className="guest-chip"><span className="guest-avatar">{initials}</span> GUEST</span></div>
      <div className="mode-picker">
        <button className={"mode-card " + (mode === "video" ? "selected" : "")} onClick={() => setMode("video")} disabled={status === "searching"}><Video size={21}/><strong>Video chat</strong><span>Face to face, wherever you are</span>{mode === "video" && <Check className="mode-check" size={16}/>}</button>
        <button className={"mode-card " + (mode === "text" ? "selected" : "")} onClick={() => setMode("text")} disabled={status === "searching"}><MessageCircle size={21}/><strong>Text chat</strong><span>Let the conversation find you</span>{mode === "text" && <Check className="mode-check" size={16}/>}</button>
      </div>
      <div className="preferences-grid">
        <label><span>I AM</span><select value={gender} onChange={(e) => setGender(e.target.value as Gender)} disabled={status === "searching"}><option value="unspecified">Prefer not to say</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></label>
        <label><span>LOOKING FOR</span><select value={looking} onChange={(e) => setLooking(e.target.value as Looking)} disabled={status === "searching"}><option value="any">Anyone</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></label>
      </div>
      <div className="interest-section"><div className="field-top"><span>SHARED INTERESTS</span><small>OPTIONAL · UP TO 5</small></div><div className="interest-list">{topics.map((item) => <button key={item} className={"interest-pill " + (interests.includes(item) ? "active" : "")} disabled={status === "searching"} onClick={() => setInterests((old) => old.includes(item) ? old.filter((x) => x !== item) : old.length < 5 ? [...old, item] : old)}>{interests.includes(item) ? "✓ " : "+ "}{item}</button>)}</div></div>
      <label className="age-consent"><input type="checkbox" checked={age} onChange={(e) => setAge(e.target.checked)}/><span>I confirm that I am 18 or older and agree to the <button type="button" className="text-link" onClick={() => setRules(true)}>community rules</button>.</span></label>
      {setupError && <div className="setup-notice"><Wifi size={16}/><span>{setupError}</span></div>}
      {notice && <div className="inline-notice">{notice}</div>}
      <button className="primary-action" onClick={status === "searching" ? () => void leave(false) : start} disabled={!ready && !setupError}>{status === "searching" ? <><X size={18}/> Cancel search</> : <>{mode === "video" ? <Video size={18}/> : <MessageCircle size={18}/>} Start chatting <ArrowRight size={18}/></>}</button>
      <p className="privacy-note"><LockKeyhole size={12}/> No account or profile. A temporary guest session is created automatically.</p>
    </section> : <section className="room-shell">
      <div className="room-topbar"><button className="back-action" onClick={() => void leave(true)}>← Leave room</button><span className="room-label"><span className="live-dot"/> PRIVATE CONVERSATION</span><span className="room-mode">{mode.toUpperCase()} SESSION</span></div>
      <div className="room-grid">
        <div className="media-column">{mode === "video" ? <div className="video-stage">
          {remoteStream ? <video ref={remoteVideo} autoPlay playsInline className="remote-video"/> : <div className="video-wait"><div className="pulse-orb"><Video size={28}/></div><h3>{status === "connecting" ? "Connecting…" : "Waiting for their camera"}</h3><p>Keep this tab open while the video connection is established.</p></div>}
          <div className="local-video-wrap">{localStream ? <video ref={localVideo} autoPlay muted playsInline className="local-video"/> : <div className="local-video-placeholder">{initials}</div>}<span>You</span></div>
          <div className="video-controls"><button onClick={() => { const value = !muted; localRef.current?.getAudioTracks().forEach((t) => { t.enabled = !value; }); setMuted(value); }} aria-label="Toggle microphone">{muted ? <MicOff size={18}/> : <Mic size={18}/>}</button><button onClick={() => { const value = !cameraOff; localRef.current?.getVideoTracks().forEach((t) => { t.enabled = !value; }); setCameraOff(value); }} aria-label="Toggle camera">{cameraOff ? <VideoOff size={18}/> : <Video size={18}/>}</button><button className="hangup" onClick={() => void leave(true)} aria-label="End call"><PhoneOff size={18}/></button></div>
        </div> : <div className="text-stage"><div className="text-stage-icon"><MessageCircle size={30}/></div><span className="section-label">YOU ARE CONNECTED</span><h2>A new conversation<br/><em>starts here.</em></h2><p>Say hello. You never know where the conversation might go.</p></div>}
          <div className="room-footer"><span><span className="live-dot"/> {status.toUpperCase()}</span><span>GUEST · {initials}</span></div>
        </div>
        <aside className="chat-panel">
          <div className="chat-panel-head"><div><h3>Conversation</h3><span><span className="live-dot"/> STRANGER CONNECTED</span></div><div className="safety-actions"><button title="Report user" onClick={() => void report()}><Flag size={15}/></button><button title="Block user" onClick={() => void block()}><Ban size={15}/></button></div></div>
          <div className="chat-messages">{messages.length === 0 ? <div className="empty-chat"><div><Heart size={20}/></div><strong>It starts with a hello.</strong><p>Be kind. Keep personal details private.</p></div> : messages.map((item) => <div key={item.id} className={"chat-bubble " + (item.from === "you" ? "mine" : "theirs")}><span>{item.from === "you" ? "YOU" : "STRANGER"} · {item.time}</span><p>{item.text}</p></div>)}</div>
          {mode === "text" && <form className="message-form" onSubmit={send}><input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Write something kind…" maxLength={1000}/><button type="submit" disabled={!draft.trim()} aria-label="Send message"><Send size={17}/></button></form>}
          {notice && <div className="room-notice">{notice}</div>}
          <div className="chat-bottom-actions"><button onClick={() => void next()}><RefreshCw size={15}/> Next stranger</button><button onClick={() => void leave(true)}><PhoneOff size={15}/> End chat</button></div>
          <p className="chat-footnote"><ShieldCheck size={13}/> Never share passwords, payment details or your address.</p>
        </aside>
      </div>
    </section>}

    <section className="how-section"><div><span className="section-label">SIMPLE BY DESIGN</span><h2>Good conversations<br/><em>don’t need a plan.</em></h2></div><div className="how-cards"><article><span>01</span><Shuffle size={23}/><h3>Drop in</h3><p>No account, no profile. Pick a mode and you’re in.</p></article><article><span>02</span><Sparkles size={23}/><h3>Say hello</h3><p>Meet someone new, with shared interests if you like.</p></article><article><span>03</span><ArrowRight size={23}/><h3>Keep exploring</h3><p>Stay for the story or move on. You’re always in control.</p></article></div></section>
    <footer className="hush-footer"><a className="hush-brand" href="/"><span className="hush-logo">h</span> hush<span className="brand-period">.</span></a><span>Somewhere between hello and goodbye.</span><span>18+ · Be kind. Stay safe.</span></footer>
    {rules && <div className="modal-backdrop" onClick={() => setRules(false)}><div className="rules-dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}><button className="dialog-close" onClick={() => setRules(false)}><X size={18}/></button><div className="dialog-icon"><ShieldCheck size={22}/></div><span className="section-label">THE HUSH PROMISE</span><h2>Keep it human.<br/><em>Keep it kind.</em></h2><p>Hush is an adults-only space for respectful conversations. Anonymity should never come at someone else’s expense.</p><ul><li>18+ only. Do not misrepresent your age.</li><li>Harassment, hate, threats and exploitation are not allowed.</li><li>Never share your address, phone number, financial details or passwords.</li><li>Do not record or redistribute another person’s conversation without consent.</li><li>Leave and report harmful behavior. Block users to avoid future matches.</li></ul><button className="dialog-done" onClick={() => setRules(false)}>I understand <Check size={15}/></button></div></div>}
  </main>;
}
