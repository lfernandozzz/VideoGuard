import { useState } from "react";
import { CheckCircle2, Link2, RefreshCw, Server, WifiOff } from "lucide-react";
import { agentFetch, getAgentBaseUrl, getAgentToken } from "@/lib/agent";

const AGENT_URL_KEY = "videoguard-agent-url";
const AGENT_TOKEN_KEY = "videoguard-agent-token";

export default function AgentStatus() {
  const [agentUrl, setAgentUrl] = useState(getAgentBaseUrl);
  const [agentToken, setAgentToken] = useState(getAgentToken);
  const [state, setState] = useState<"idle" | "checking" | "online" | "offline">("idle");
  const [message, setMessage] = useState("Ainda não verificado");

  const checkAgent = async () => {
    const base = agentUrl.replace(/\/$/, "");
    if (agentToken.trim().length < 32) {
      setState("offline");
      setMessage("O token precisa ter pelo menos 32 caracteres.");
      return;
    }
    localStorage.setItem(AGENT_URL_KEY, base);
    localStorage.setItem(AGENT_TOKEN_KEY, agentToken.trim());
    setState("checking");
    setMessage("Verificando agente local...");
    try {
      const response = await agentFetch("/api/health");
      if (!response.ok) throw new Error("Resposta inválida");
      const data = await response.json();
      setState("online");
      setMessage(`${data.service} conectado em ${base}`);
    } catch {
      setState("offline");
      setMessage("Agente indisponível. Confira o endereço, o token e execute npm start na pasta agent.");
    }
  };

  return <div className="agent-card panel"><div className="agent-card-icon"><Server size={19} /></div><div className="agent-card-copy"><span className="eyebrow">PONTE COM A REDE LOCAL</span><h3>VideoGuard Agent</h3><p>Informe o endereço do agente alcançável por este computador e o token configurado no agente.</p><div className="agent-url-row"><Link2 size={14} /><input value={agentUrl} onChange={(event) => setAgentUrl(event.target.value)} aria-label="Endereço do agente local" placeholder="http://192.168.1.10:8787" /><button className="secondary-button" onClick={checkAgent} disabled={state === "checking"}>{state === "checking" ? <RefreshCw size={14} className="spin" /> : state === "online" ? <CheckCircle2 size={14} /> : state === "offline" ? <WifiOff size={14} /> : <RefreshCw size={14} />} Testar conexão</button></div><div className="agent-url-row"><input type="password" value={agentToken} onChange={(event) => setAgentToken(event.target.value)} aria-label="Token de autenticação do agente" placeholder="Token do agente (mínimo 32 caracteres)" autoComplete="off" minLength={32} /></div><span className={`agent-message ${state}`}>{message}</span></div></div>;
}
