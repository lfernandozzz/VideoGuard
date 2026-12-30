const DEFAULT_AGENT_URL = "http://127.0.0.1:8787";
const AGENT_URL_KEY = "videoguard-agent-url";
const AGENT_TOKEN_KEY = "videoguard-agent-token";

export function getAgentBaseUrl() {
  if (typeof window === "undefined") return DEFAULT_AGENT_URL;
  return (window.localStorage.getItem(AGENT_URL_KEY) || DEFAULT_AGENT_URL).replace(/\/$/, "");
}

export function getAgentToken() {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(AGENT_TOKEN_KEY) || "";
}

export function agentFetch(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  const token = getAgentToken();
  if (token) headers.set("authorization", `Bearer ${token}`);
  return fetch(`${getAgentBaseUrl()}${path}`, { ...init, headers });
}
