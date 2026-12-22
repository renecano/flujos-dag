import type { Flow } from "../graph/schema";
import { PermanentError, type AgentTask } from "./run";

async function post<T>(url: string, code: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-access-code": code },
    body: JSON.stringify(body),
    signal,
  });
  const data = await response.json().catch(() => null);
  if (response.ok && data) return data as T;
  const message = data?.error ?? `El servidor respondió ${response.status}.`;
  throw data?.permanent ? new PermanentError(message) : new Error(message);
}

export function requestPlan(description: string, code: string): Promise<Flow> {
  return post<Flow>("/api/plan", code, { description });
}

/** Agente real: cada llamada pasa por el servidor, que guarda la clave. */
export function createLiveAgent(code: string) {
  return async ({ node, context, item, signal }: AgentTask): Promise<string> => {
    const { title, instructions, webSearch } = node;
    const { text } = await post<{ text: string }>("/api/node", code, { title, instructions, webSearch, context, item }, signal);
    return text;
  };
}
