import { useState } from "react";
import { CheckCircle2, Link2, RefreshCw, Server, WifiOff } from "lucide-react";

const DEFAULT_AGENT_URL = "http://127.0.0.1:8787";

export default function AgentStatus() {
  const [agentUrl, setAgentUrl] = useState(() => localStorage.getItem("videoguard-agent-url") || DEFAULT_AGENT_URL);
  const [state, setState] = useState<"idle" | "checking" | "online" | "offline">("idle");
  const [message, setMessage] = useState("Ainda não verificado");

  const checkAgent = async () => {
    const base = agentUrl.replace(/\/$/, "");
    localStorage.setItem("videoguard-agent-url", base);
    setState("checking");
    setMessage("Verificando agente local...");
    try {
      const response = await fetch(`${base}/api/health`);
      if (!response.ok) throw new Error("Resposta inválida");
      const data = await response.json();
      setState("online");
      setMessage(`${data.service} conectado na porta local`);
    } catch {
      setState("offline");
      setMessage("Agente não encontrado. Execute npm start na pasta agent.");
    }
  };

  return <div className="agent-card panel"><div className="agent-card-icon"><Server size={19} /></div><div className="agent-card-copy"><span className="eyebrow">PONTE COM A REDE LOCAL</span><h3>VideoGuard Agent</h3><p>O agente conecta o navegador às câmeras RTSP/ONVIF sem expor as câmeras na internet.</p><div className="agent-url-row"><Link2 size={14} /><input value={agentUrl} onChange={(event) => setAgentUrl(event.target.value)} aria-label="Endereço do agente local" /><button className="secondary-button" onClick={checkAgent} disabled={state === "checking"}>{state === "checking" ? <RefreshCw size={14} className="spin" /> : state === "online" ? <CheckCircle2 size={14} /> : state === "offline" ? <WifiOff size={14} /> : <RefreshCw size={14} />} Testar conexão</button></div><span className={`agent-message ${state}`}>{message}</span></div></div>;
}
