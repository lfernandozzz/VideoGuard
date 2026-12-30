import { useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import AgentStatus from "@/components/AgentStatus";
import Hls from "hls.js";
import { agentFetch, getAgentBaseUrl, getAgentToken } from "@/lib/agent";
import {
  Activity,
  AlertTriangle,
  Bell,
  Camera,
  CheckCircle2,
  ChevronRight,
  CircleUserRound,
  ClipboardList,
  Clock3,
  EthernetPort,
  FilePlus2,
  HardDrive,
  LayoutDashboard,
  Maximize2,
  MapPin,
  Menu,
  Minimize2,
  MonitorPlay,
  Plus,
  Radio,
  Search,
  Settings2,
  ShieldCheck,
  Signal,
  Users,
  WifiOff,
  X,
} from "lucide-react";

type CameraItem = { id: number; nvrId?: number | null; name: string; location: string; protocol: string; status: "online" | "offline"; stream: string };
type EventItem = { id: number; type: string; title: string; camera: string; location: string; time: string; severity: "high" | "medium" | "info" };
type CameraForm = { name: string; location: string; protocol: "ONVIF" | "RTSP"; stream: string };

const seedCameras: CameraItem[] = [
  { id: 1, name: "Entrada principal", location: "Unidade Centro", protocol: "ONVIF", status: "online", stream: "CAM 01" },
  { id: 2, name: "Estacionamento", location: "Unidade Centro", protocol: "RTSP", status: "online", stream: "CAM 02" },
  { id: 3, name: "Recepção", location: "Unidade Centro", protocol: "ONVIF", status: "online", stream: "CAM 03" },
  { id: 4, name: "Almoxarifado", location: "Unidade Norte", protocol: "RTSP", status: "offline", stream: "CAM 04" },
  { id: 5, name: "Corredor lateral", location: "Unidade Norte", protocol: "ONVIF", status: "online", stream: "CAM 05" },
  { id: 6, name: "Portão de serviço", location: "Unidade Sul", protocol: "ONVIF", status: "online", stream: "CAM 06" },
];

const seedEvents: EventItem[] = [
  { id: 1, type: "Movimento", title: "Movimento detectado", camera: "Entrada principal", location: "Unidade Centro", time: "Agora", severity: "info" },
  { id: 2, type: "Conexão", title: "Câmera desconectada", camera: "Almoxarifado", location: "Unidade Norte", time: "Há 8 min", severity: "high" },
  { id: 3, type: "Acesso", title: "Acesso autorizado", camera: "Recepção", location: "Unidade Centro", time: "Há 17 min", severity: "medium" },
  { id: 4, type: "Sistema", title: "Gravação iniciada", camera: "Portão de serviço", location: "Unidade Sul", time: "Há 31 min", severity: "info" },
];

const navItems = [
  { id: "dashboard", label: "Visão geral", icon: LayoutDashboard },
  { id: "locations", label: "Locais", icon: MapPin },
  { id: "nvrs", label: "NVRs", icon: HardDrive },
  { id: "channels", label: "Canais", icon: Camera },
  { id: "events", label: "Eventos", icon: Bell },
  { id: "settings", label: "Configurações", icon: Settings2 },
];

function StatusPill({ online }: { online: boolean }) {
  return <span className={`status-pill ${online ? "is-online" : "is-offline"}`}><span className="status-dot" />{online ? "Online" : "Offline"}</span>;
}

function HlsVideo({ camera, startDelay = 0, profile = "secondary" }: { camera: CameraItem; startDelay?: number; profile?: "primary" | "secondary" }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [connectionState, setConnectionState] = useState<"connecting" | "online" | "reconnecting">("connecting");
  const agentUrl = `${getAgentBaseUrl()}/api/streams/videoguard-camera-${camera.id}/index.m3u8?profile=${profile}`;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !camera.nvrId) return;
    let hls: Hls | null = null;
    let recoveryTimer: number | null = null;
    let started = false;
    let lastCurrentTime = -1;
    let lastProgressAt = 0;
    const markOnline = () => { void video.play().catch(() => undefined); setConnectionState("online"); };
    const createHls = () => {
      if (hls) hls.destroy();
      lastProgressAt = Date.now();
      lastCurrentTime = video.currentTime;
      hls = new Hls({ lowLatencyMode: true, maxBufferLength: 10, backBufferLength: 0, liveSyncDurationCount: 3, liveMaxLatencyDurationCount: 6, manifestLoadingMaxRetry: 8, fragLoadingMaxRetry: 8, manifestLoadingRetryDelay: 1000, fragLoadingRetryDelay: 1000, xhrSetup: (xhr) => { const token = getAgentToken(); if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`); } });
      hls.loadSource(agentUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, markOnline);
      hls.on(Hls.Events.FRAG_BUFFERED, () => { lastProgressAt = Date.now(); markOnline(); });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls?.recoverMediaError();
          lastProgressAt = Date.now();
          return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          hls?.startLoad();
          lastProgressAt = Date.now();
          return;
        }
        recover();
      });
    };
    const recover = () => {
      if (!started) return;
      setConnectionState("reconnecting");
      if (recoveryTimer !== null) return;
      recoveryTimer = window.setTimeout(() => {
        recoveryTimer = null;
        createHls();
      }, 1000);
    };
    const markReconnecting = () => recover();
    video.addEventListener("canplay", markOnline);
    video.addEventListener("playing", markOnline);
    video.addEventListener("error", markReconnecting);
    const timer = window.setTimeout(() => {
      started = true;
      lastProgressAt = Date.now();
      if (video.canPlayType("application/vnd.apple.mpegurl") && !getAgentToken()) {
        video.src = agentUrl;
      } else if (Hls.isSupported()) {
        createHls();
      }
    }, startDelay);
    const stallTimer = window.setInterval(() => {
      if (video.readyState >= 2 && video.currentTime !== lastCurrentTime) { lastCurrentTime = video.currentTime; lastProgressAt = Date.now(); }
      if (Date.now() - lastProgressAt > 20000) recover();
    }, 2500);
    return () => { window.clearTimeout(timer); window.clearInterval(stallTimer); if (recoveryTimer !== null) window.clearTimeout(recoveryTimer); hls?.destroy(); video.removeEventListener("canplay", markOnline); video.removeEventListener("playing", markOnline); video.removeEventListener("error", markReconnecting); video.removeAttribute("src"); video.load(); };
  }, [agentUrl, camera.nvrId]);

  const loadingMessage = connectionState === "reconnecting" ? "Reconectando câmera..." : "Conectando ao agente...";
  return <><video ref={videoRef} className={`hls-video ${connectionState === "online" ? "is-ready" : ""}`} autoPlay muted playsInline />{connectionState !== "online" && <div className="hls-loading"><span className="loading-spinner" />{loadingMessage}</div>}</>;
}

function CameraPreview({ camera, compact = false, startDelay = 0 }: { camera: CameraItem; compact?: boolean; startDelay?: number }) {
  const screenRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef(false);
  const [isPrimary, setIsPrimary] = useState(false);
  useEffect(() => {
    const syncProfile = () => {
      const nextIsPrimary = document.fullscreenElement === screenRef.current;
      if (nextIsPrimary === profileRef.current) return;
      profileRef.current = nextIsPrimary;
      setIsPrimary(nextIsPrimary);
    };
    document.addEventListener("fullscreenchange", syncProfile);
    return () => document.removeEventListener("fullscreenchange", syncProfile);
  }, []);
  return (
    <article className={`camera-card ${camera.status === "offline" && !camera.nvrId ? "is-offline-card" : ""} ${compact ? "compact" : ""}`}>
      <div ref={screenRef} className="camera-screen" title="Clique duas vezes para abrir em tela cheia" onDoubleClick={(event) => { if (document.fullscreenElement === event.currentTarget) void document.exitFullscreen(); else void event.currentTarget.requestFullscreen(); }}>
        {camera.nvrId ? <HlsVideo camera={camera} startDelay={startDelay} profile={isPrimary ? "primary" : "secondary"} /> : <div className="screen-noise" />}
        <div className="screen-topline"><span>{camera.stream}</span><span>{camera.nvrId ? "AGENTE" : camera.status === "online" ? "LIVE" : "NO SIGNAL"}</span></div>
        {!camera.nvrId && (camera.status === "online" ? <><div className="screen-crosshair" /><div className="screen-time">12:42:08</div><div className="screen-gridline" /></> : <div className="offline-message"><WifiOff size={18} />Sem sinal</div>)}
      </div>
      <div className="camera-meta">
        <div><strong>{camera.name}</strong><span>{camera.location} · {camera.protocol}</span></div>
        <StatusPill online={camera.status === "online"} />
      </div>
    </article>
  );
}

function MonitorWall({ cameras, screen, onScreenChange, onExit }: { cameras: CameraItem[]; screen: number; onScreenChange: (screen: number) => void; onExit: () => void }) {
  const wallRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const [gridSize, setGridSize] = useState(2);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [screenCounts, setScreenCounts] = useState(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem("videoguard-screen-counts") || "null");
      if (Array.isArray(saved) && saved.length === 6) {
        const normalized = saved.map((count) => Math.max(0, Math.min(100, Number(count) || 0)));
        if (normalized[0] === 16 && normalized.slice(1).every((count) => count === 100)) return [100, 100, 100, 100, 100, 100];
        return normalized;
      }
      return [100, 100, 100, 100, 100, 100];
    } catch { return [100, 100, 100, 100, 100, 100]; }
  });
  const gridOptions = [2, 3, 4, 5, 8, 10];
  const configuredCount = screenCounts[screen - 1] ?? 0;
  const pageSize = Math.max(1, Math.min(configuredCount || 1, gridSize * gridSize));
  const groupStart = screenCounts.slice(0, screen - 1).reduce((total, count) => total + count, 0);
  const groupCameras = cameras.slice(groupStart, groupStart + configuredCount);
  const totalPages = Math.max(1, Math.ceil(groupCameras.length / pageSize));
  const visibleCameras = groupCameras.slice(page * pageSize, (page + 1) * pageSize);
  useEffect(() => setPage(0), [screen, gridSize]);
  useEffect(() => { window.localStorage.setItem("videoguard-screen-counts", JSON.stringify(screenCounts)); }, [screenCounts]);
  useEffect(() => {
    const syncFullscreenState = () => setIsFullscreen(document.fullscreenElement === wallRef.current);
    document.addEventListener("fullscreenchange", syncFullscreenState);
    return () => document.removeEventListener("fullscreenchange", syncFullscreenState);
  }, []);
  const toggleFullscreen = async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await wallRef.current?.requestFullscreen();
  };
  const title = `Tela ${screen} · ${groupCameras.length} de até ${configuredCount} câmeras configuradas`;
  return <div ref={wallRef} className="monitor-wall"><header className="monitor-header"><div className="monitor-brand"><div className="brand-mark"><ShieldCheck size={18} /></div><div><strong>VideoGuard</strong><span>{title}</span></div></div><div className="monitor-actions"><div className="monitor-tabs">{[1, 2, 3, 4, 5, 6].map((item) => <button key={item} className={screen === item ? "active" : ""} onClick={() => onScreenChange(item)}>TV {item}</button>)}</div><label className="monitor-count">Câmeras <input type="number" min="0" max="100" value={configuredCount} onChange={(event) => { const next = Number(event.target.value); setScreenCounts((current) => current.map((count, index) => index === screen - 1 ? Math.max(0, Math.min(100, next)) : count)); setPage(0); }} /></label><div className="grid-selector"><span>Grade</span>{gridOptions.map((size) => <button key={size} className={gridSize === size ? "active" : ""} onClick={() => setGridSize(size)}>{size}×{size}</button>)}</div><div className="monitor-pages"><button disabled={page === 0} onClick={() => setPage((current) => Math.max(0, current - 1))}>‹</button><span>Página {page + 1}/{totalPages}</span><button disabled={page >= totalPages - 1} onClick={() => setPage((current) => Math.min(totalPages - 1, current + 1))}>›</button></div><button className="monitor-fullscreen" onClick={toggleFullscreen}>{isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />} {isFullscreen ? "Sair da tela cheia" : "Tela cheia"}</button><button className="monitor-exit" onClick={onExit}><X size={16} /> Sair</button></div></header><main className={`monitor-grid monitor-grid-${screen === 1 ? "priority" : "distribution"} monitor-grid-size-${gridSize}`}>{Array.from({ length: pageSize }, (_, index) => visibleCameras[index] ? <CameraPreview key={visibleCameras[index].id} camera={visibleCameras[index]} startDelay={index * 180} /> : <div className="empty-monitor-tile" key={`empty-${index}`} />)}</main><footer className="monitor-footer"><span><span className="pulse-dot" /> Monitoramento ao vivo</span><span>{visibleCameras.length} de {groupCameras.length} câmeras · grade {gridSize}×{gridSize} · página {page + 1}</span></footer></div>;
}

export default function Home() {
  const [active, setActive] = useState("dashboard");
  const [cameras, setCameras] = useState(seedCameras);
  const [events, setEvents] = useState(seedEvents);
  const [showAdd, setShowAdd] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [showBoot, setShowBoot] = useState(true);
  const [tvMode, setTvMode] = useState(false);
  const [tvScreen, setTvScreen] = useState(1);
  const [form, setForm] = useState<CameraForm>({ name: "", location: "Unidade Centro", protocol: "ONVIF", stream: "CAM 07" });
  const camerasQuery = trpc.cameras.list.useQuery();
  const eventsQuery = trpc.events.list.useQuery();
  const createCameraMutation = trpc.cameras.create.useMutation();

  useEffect(() => {
    if (camerasQuery.isLoading || eventsQuery.isLoading) return;
    const timer = window.setTimeout(() => setShowBoot(false), 900);
    return () => window.clearTimeout(timer);
  }, [camerasQuery.isLoading, eventsQuery.isLoading]);

  useEffect(() => {
      if (camerasQuery.data && camerasQuery.data.length > 0) {
      setCameras(camerasQuery.data.map((camera) => ({
        id: camera.id,
        nvrId: camera.nvrId,
        name: camera.name,
        location: camera.location,
        protocol: camera.protocol,
        status: camera.status,
        stream: camera.stream,
      })));
    }
  }, [camerasQuery.data]);

  useEffect(() => {
    if (eventsQuery.data && eventsQuery.data.length > 0) {
      setEvents(eventsQuery.data.map((event) => ({
        id: event.id,
        type: event.type,
        title: event.title,
        camera: event.camera,
        location: event.location,
        time: new Date(event.createdAt).toLocaleString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
        severity: event.severity,
      })));
    }
  }, [eventsQuery.data]);

  const onlineCount = cameras.filter((camera) => camera.status === "online").length;
  const filteredCameras = useMemo(() => cameras.filter((camera) => `${camera.name} ${camera.location}`.toLowerCase().includes(query.toLowerCase())), [cameras, query]);

  const notify = (message: string) => { setNotice(message); window.setTimeout(() => setNotice(""), 2800); };

  const addCamera = (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) return;
    const nextId = Math.max(...cameras.map((camera) => camera.id)) + 1;
    setCameras([...cameras, { ...form, id: nextId, status: "online" }]);
    setEvents([{ id: Date.now(), type: "Sistema", title: "Nova câmera adicionada", camera: form.name, location: form.location, time: "Agora", severity: "info" }, ...events]);
    createCameraMutation.mutate(form, {
      onSuccess: (saved) => {
        setCameras((current) => current.map((camera) => camera.id === nextId ? { ...camera, id: saved.id } : camera));
        notify("Câmera salva no banco de dados");
      },
      onError: () => notify("Câmera adicionada localmente; banco indisponível"),
    });
    setForm({ name: "", location: "Unidade Centro", protocol: "ONVIF", stream: `CAM ${String(nextId).padStart(2, "0")}` });
    setShowAdd(false);
    notify("Câmera adicionada ao painel");
  };

  const pageTitle = navItems.find((item) => item.id === active)?.label ?? "Visão geral";

  if (tvMode) return <MonitorWall cameras={cameras} screen={tvScreen} onScreenChange={setTvScreen} onExit={() => setTvMode(false)} />;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "mobile-open" : ""}`}>
        <div className="brand"><div className="brand-mark"><ShieldCheck size={19} /></div><div><strong>VideoGuard</strong><span>Centro de comando</span></div><button className="icon-button mobile-close" onClick={() => setMobileNav(false)}><X size={18} /></button></div>
        <div className="workspace-label">OPERAÇÃO</div>
        <nav>{navItems.map((item) => { const Icon = item.icon; return <button key={item.id} className={`nav-item ${active === item.id ? "active" : ""}`} onClick={() => { setActive(item.id); setMobileNav(false); }}><Icon size={18} /><span>{item.label}</span>{item.id === "events" && <b>3</b>}</button>; })}</nav>
        <div className="sidebar-bottom"><div className="workspace-label">SISTEMA</div><button className={`nav-item ${active === "settings" ? "active" : ""}`} onClick={() => setActive("settings")}><Settings2 size={18} /><span>Configurações</span></button><div className="system-card"><div className="system-card-head"><span className="pulse-dot" /> Sistema estável</div><span>Última verificação agora</span><div className="system-bar"><i /></div></div><div className="user-row"><div className="avatar">LF</div><div><strong>Luís Fernando</strong><span>Administrador</span></div><ChevronRight size={15} /></div></div>
      </aside>
      {mobileNav && <button className="mobile-scrim" onClick={() => setMobileNav(false)} aria-label="Fechar menu" />}
      <main className="main-content">
        <header className="topbar"><div className="topbar-title"><button className="icon-button menu-button" onClick={() => setMobileNav(true)}><Menu size={20} /></button><div><span className="eyebrow">MONITORAMENTO / {pageTitle.toUpperCase()}</span><h1>{pageTitle}</h1></div></div><div className="topbar-actions"><div className="connection"><span className="pulse-dot" />Todos os sistemas operacionais</div><button className="secondary-button tv-launch" onClick={() => setTvMode(true)}><MonitorPlay size={15} /> Modo TV</button><button className="icon-button notification-button" onClick={() => { setActive("events"); notify("Você tem 3 eventos pendentes"); }}><Bell size={18} /><i /></button><div className="top-avatar">LF</div></div></header>
        <div className="content-wrap">
          {active === "dashboard" && <Dashboard cameras={cameras} onlineCount={onlineCount} events={events} onAdd={() => setShowAdd(true)} onSeeEvents={() => setActive("events")} onSeeCameras={() => setActive("channels")} />}
          {active === "channels" && <section className="page-section"><div className="section-heading"><div><span className="eyebrow">GERENCIAMENTO DE CANAIS</span><h2>Canais</h2><p>Visualize os canais distribuídos entre seus NVRs.</p></div><button className="primary-button" onClick={() => setShowAdd(true)}><Plus size={17} /> Adicionar canal</button></div><div className="toolbar"><div className="search-box"><Search size={16} /><input placeholder="Buscar por canal ou local" value={query} onChange={(event) => setQuery(event.target.value)} /></div><span className="toolbar-count">{filteredCameras.length} canais encontrados</span></div><div className="camera-grid">{filteredCameras.map((camera, index) => <CameraPreview key={camera.id} camera={camera} startDelay={index * 900} />)}</div></section>}
          {active === "nvrs" && <NvrsPage />}
          {active === "events" && <EventsPage events={events} />}
          {active === "locations" && <LocationsPage cameras={cameras} />}
          {active === "settings" && <SettingsPage />}
        </div>
      </main>
      {showAdd && <div className="modal-backdrop" onMouseDown={() => setShowAdd(false)}><div className="modal" onMouseDown={(event) => event.stopPropagation()}><div className="modal-header"><div><span className="eyebrow">NOVO CANAL</span><h2>Adicionar câmera</h2></div><button className="icon-button" onClick={() => setShowAdd(false)}><X size={18} /></button></div><form onSubmit={addCamera}><label>Nome da câmera<input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Ex.: Entrada lateral" /></label><label>Local<select value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })}><option>Unidade Centro</option><option>Unidade Norte</option><option>Unidade Sul</option></select></label><label>Protocolo<select value={form.protocol} onChange={(event) => setForm({ ...form, protocol: event.target.value as CameraForm["protocol"] })}><option>ONVIF</option><option>RTSP</option></select></label><label>Endereço RTSP ou ONVIF<input value={form.stream} onChange={(event) => setForm({ ...form, stream: event.target.value })} placeholder="rtsp://192.168.0.10:554/stream" /></label><div className="form-note"><EthernetPort size={16} /> O endereço será usado na próxima etapa para conectar o stream real.</div><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShowAdd(false)}>Cancelar</button><button type="submit" className="primary-button"><Plus size={17} /> Adicionar canal</button></div></form></div></div>}
      {notice && <div className="toast"><CheckCircle2 size={17} />{notice}</div>}
      {showBoot && <div className="boot-screen"><div className="boot-glow" /><div className="boot-card"><div className="boot-mark"><ShieldCheck size={25} /></div><div className="boot-brand">VideoGuard</div><div className="boot-subtitle">CENTRO DE COMANDO</div><div className="boot-loader"><i /></div><div className="boot-status"><span className="pulse-dot" /> Sincronizando câmeras e eventos</div></div></div>}
    </div>
  );
}

function Dashboard({ cameras, onlineCount, events, onAdd, onSeeEvents, onSeeCameras }: { cameras: CameraItem[]; onlineCount: number; events: EventItem[]; onAdd: () => void; onSeeEvents: () => void; onSeeCameras: () => void }) {
  return <section className="dashboard"><div className="welcome-row"><div><span className="eyebrow">TERÇA-FEIRA, 08 DE DEZEMBRO DE 2026</span><h2>Bom dia, Luís.</h2><p>Veja o que está acontecendo nas suas unidades agora.</p></div><button className="primary-button" onClick={onAdd}><Plus size={17} /> Adicionar câmera</button></div><div className="metric-grid"><Metric icon={<Radio size={18} />} label="Canais ativos" value={`${onlineCount}/${cameras.length}`} detail="sinal disponível" tone="cyan" /><Metric icon={<WifiOff size={18} />} label="Câmeras offline" value={String(cameras.length - onlineCount).padStart(2, "0")} detail="requer atenção" tone="red" /><Metric icon={<AlertTriangle size={18} />} label="Eventos hoje" value="12" detail="3 não tratados" tone="amber" /><Metric icon={<MapPin size={18} />} label="Locais monitorados" value="03" detail="em operação" tone="green" /></div><div className="dashboard-grid"><div className="panel live-panel"><div className="panel-heading"><div><span className="eyebrow">VISÃO AO VIVO</span><h3>Canais principais</h3></div><button className="text-button" onClick={onSeeCameras}>Ver todas <ChevronRight size={15} /></button></div><div className="camera-grid compact-grid">{cameras.slice(0, 4).map((camera) => <CameraPreview key={camera.id} camera={camera} compact />)}</div></div><div className="panel event-panel"><div className="panel-heading"><div><span className="eyebrow">ATIVIDADE RECENTE</span><h3>Últimos eventos</h3></div><button className="text-button" onClick={onSeeEvents}>Ver todos <ChevronRight size={15} /></button></div><div className="event-list">{events.slice(0, 4).map((event) => <EventRow key={event.id} event={event} />)}</div></div></div></section>;
}

function Metric({ icon, label, value, detail, tone }: { icon: React.ReactNode; label: string; value: string; detail: string; tone: string }) { return <div className="metric-card"><div className={`metric-icon ${tone}`}>{icon}</div><div><span>{label}</span><strong>{value}</strong><small>{detail}</small></div></div>; }
function EventRow({ event }: { event: EventItem }) { const Icon = event.severity === "high" ? AlertTriangle : event.severity === "medium" ? ClipboardList : Activity; return <div className="event-row"><div className={`event-icon ${event.severity}`}><Icon size={16} /></div><div className="event-copy"><strong>{event.title}</strong><span>{event.camera} · {event.location}</span></div><time>{event.time}</time></div>; }
function EventsPage({ events }: { events: EventItem[] }) { return <section className="page-section"><div className="section-heading"><div><span className="eyebrow">CENTRAL DE OCORRÊNCIAS</span><h2>Eventos</h2><p>Acompanhe as atividades recentes dos seus equipamentos.</p></div><button className="secondary-button"><FilePlus2 size={17} /> Exportar relatório</button></div><div className="event-table panel">{events.concat(events).map((event, index) => <EventRow key={`${event.id}-${index}`} event={event} />)}</div></section>; }
function LocationsPage({ cameras }: { cameras: CameraItem[] }) { const locations = [...new Set(cameras.map((camera) => camera.location))]; return <section className="page-section"><div className="section-heading"><div><span className="eyebrow">ESTRUTURA OPERACIONAL</span><h2>Locais</h2><p>Organize o monitoramento por unidade ou área.</p></div><button className="primary-button"><Plus size={17} /> Novo local</button></div><div className="location-grid">{locations.map((location) => { const localCameras = cameras.filter((camera) => camera.location === location); const online = localCameras.filter((camera) => camera.status === "online").length; return <div className="location-card" key={location}><div className="location-icon"><MapPin size={19} /></div><div className="location-copy"><h3>{location}</h3><span>{localCameras.length} canais cadastrados</span></div><div className="location-status"><strong>{online}/{localCameras.length}</strong><small>online</small></div><ChevronRight size={17} /></div>; })}</div></section>; }
function NvrsPage() {
  const query = trpc.nvrs.list.useQuery();
  const camerasQuery = trpc.cameras.list.useQuery();
  const create = trpc.nvrs.create.useMutation({ onSuccess: () => query.refetch() });
  const remove = trpc.nvrs.delete.useMutation({ onSuccess: () => { query.refetch(); camerasQuery.refetch(); } });
  const [form, setForm] = useState({ name: "", manufacturer: "Intelbras", host: "", rtspPort: "554", username: "admin", password: "", channelCount: "32" });
  const [agentNotice, setAgentNotice] = useState("");
  const submit = (event: React.FormEvent) => { event.preventDefault(); if (!form.name || !form.host || !form.password) return; create.mutate({ ...form, rtspPort: Number(form.rtspPort), channelCount: Number(form.channelCount) }); };
  const prepareAgent = async (nvr: NonNullable<typeof query.data>[number]) => {
    const password = window.prompt(`Digite a senha do NVR ${nvr.name}. Ela será enviada somente ao agente local.`);
    if (!password) return;
    const nvrCameras = (camerasQuery.data ?? []).filter((camera) => camera.nvrId === nvr.id);
    if (nvrCameras.length === 0) { setAgentNotice("Nenhum canal encontrado para este NVR."); return; }
    try {
      await Promise.all(nvrCameras.map(async (camera) => {
        const response = await agentFetch("/api/cameras", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: `videoguard-camera-${camera.id}`, name: camera.name, protocol: "RTSP", url: camera.stream, username: nvr.username, password }) });
        if (!response.ok) throw new Error(`Falha no canal ${camera.channel}`);
      }));
      setAgentNotice(`${nvrCameras.length} canais preparados no agente. Abra Canais para iniciar o vídeo.`);
    } catch (error) {
      setAgentNotice(error instanceof Error ? error.message : "Não foi possível conectar ao agente local.");
    }
  };
  return <section className="page-section"><div className="section-heading"><div><span className="eyebrow">INFRAESTRUTURA DE VÍDEO</span><h2>NVRs</h2><p>Cadastre cada gravador uma vez; os canais serão criados automaticamente.</p></div></div>{agentNotice && <div className="form-note"><EthernetPort size={16} /> {agentNotice}</div>}<div className="nvr-layout"><form className="panel nvr-form" onSubmit={submit}><div className="panel-heading"><div><span className="eyebrow">NOVO EQUIPAMENTO</span><h3>Adicionar NVR</h3></div><HardDrive size={19} /></div><label>Nome do NVR<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="NVR Central" /></label><label>Fabricante<select value={form.manufacturer} onChange={(event) => setForm({ ...form, manufacturer: event.target.value })}><option>Intelbras</option><option>Hikvision / Hik-Connect</option><option>Dahua</option><option>Outro</option></select></label><div className="form-two"><label>IP ou hostname<input value={form.host} onChange={(event) => setForm({ ...form, host: event.target.value })} placeholder="192.168.1.10" /></label><label>Porta RTSP<input type="number" value={form.rtspPort} onChange={(event) => setForm({ ...form, rtspPort: event.target.value })} /></label></div><div className="form-two"><label>Usuário<input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} /></label><label>Senha<input type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></label></div><label>Quantidade de canais<input type="number" min="1" max="2048" value={form.channelCount} onChange={(event) => setForm({ ...form, channelCount: event.target.value })} /></label><button className="primary-button" disabled={create.isPending}><Plus size={17} /> {create.isPending ? "Salvando..." : "Salvar NVR e gerar canais"}</button></form><div className="nvr-list"><div className="nvr-list-head"><span className="eyebrow">EQUIPAMENTOS CADASTRADOS</span><span>{query.data?.length ?? 0} NVRs</span></div>{query.data?.map((nvr) => <div className="nvr-card panel" key={nvr.id}><div className="nvr-icon"><HardDrive size={19} /></div><div className="nvr-copy"><strong>{nvr.name}</strong><span>{nvr.manufacturer} · {nvr.host}:{nvr.rtspPort}</span><small>{nvr.channelCount} canais gerados · usuário {nvr.username}</small></div><span className="mode-badge">{nvr.status === "online" ? "ONLINE" : "A TESTAR"}</span><button className="secondary-button" onClick={() => prepareAgent(nvr)}>Preparar canais</button><button className="secondary-button" onClick={() => { if (window.confirm(`Excluir ${nvr.name} e seus canais?`)) remove.mutate({ id: nvr.id }); }}>Excluir</button></div>)}{query.data?.length === 0 && <div className="empty-panel panel"><HardDrive size={22} /><p>Nenhum NVR cadastrado ainda.</p><span>Adicione o primeiro gravador ao lado.</span></div>}</div></div></section>;
}

function UsersPage() { return <section className="page-section"><div className="section-heading"><div><span className="eyebrow">CONTROLE DE ACESSO</span><h2>Usuários</h2><p>Gerencie quem pode acessar o VideoGuard.</p></div><button className="primary-button"><Plus size={17} /> Convidar usuário</button></div><div className="users-list panel"><div className="user-list-row"><div className="avatar">LF</div><div><strong>Luís Fernando</strong><span>luis@videoguard.local</span></div><span className="role-badge">Administrador</span><StatusPill online /></div><div className="user-list-row"><div className="avatar avatar-purple">MS</div><div><strong>Marina Souza</strong><span>marina@videoguard.local</span></div><span className="role-badge">Operador</span><StatusPill online /></div><div className="user-list-row"><div className="avatar avatar-amber">RC</div><div><strong>Rafael Costa</strong><span>rafael@videoguard.local</span></div><span className="role-badge">Visualizador</span><StatusPill online={false} /></div></div></section>; }
function SettingsPage() { return <section className="page-section"><div className="section-heading"><div><span className="eyebrow">PREFERÊNCIAS DO SISTEMA</span><h2>Configurações</h2><p>Ajuste a operação do seu painel.</p></div></div><AgentStatus /><div className="settings-grid"><div className="panel setting-card"><Signal size={20} /><div><h3>Monitoramento</h3><p>Atualização automática dos canais e eventos a cada 30 segundos.</p></div><span className="toggle on"><i /></span></div><div className="panel setting-card"><Clock3 size={20} /><div><h3>Fuso horário</h3><p>America/Sao_Paulo (UTC−03:00)</p></div><ChevronRight size={17} /></div><div className="panel setting-card"><ShieldCheck size={20} /><div><h3>Modo sem IA</h3><p>Recursos de inteligência artificial não estão habilitados.</p></div><span className="mode-badge">ATIVO</span></div></div></section>; }
