import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { PermanentError } from "@/lib/engine/run";
import { checkAccess } from "@/lib/server/access";
import { agentPrompt, errorResponse, planWithClaude, runAgentWithClaude, type MessagesClient } from "@/lib/server/claude";

type Reply = { stop_reason: string; content: unknown[] };
const reply = (text: string, stop_reason = "end_turn"): Reply => ({ stop_reason, content: [{ type: "text", text }] });

function fakeClient(...replies: Reply[]) {
  const create = vi.fn(async (_: Anthropic.Beta.MessageCreateParamsNonStreaming) => replies.shift());
  return { create, client: { beta: { messages: { create } } } as unknown as MessagesClient };
}

const planStep = (id: string, kind: string, dependsOn: string[]) => ({
  id, kind, title: id, instructions: "algo", forEach: false, webSearch: false, dependsOn,
});
const plan = (...steps: unknown[]) => reply(JSON.stringify({ name: "Plan", schedule: null, steps }));
const task = { title: "Investigar", instructions: "Investiga", webSearch: true, context: [] };

describe("acceso", () => {
  const env = { ANTHROPIC_API_KEY: "k", APP_ACCESS_CODE: "secreto" };
  const request = (code?: string) => new Request("http://x", { headers: code ? { "x-access-code": code } : {} });

  it("queda cerrado si falta la clave o el código", () => {
    expect(checkAccess(request("secreto"), {})?.status).toBe(503);
    expect(checkAccess(request("secreto"), { ANTHROPIC_API_KEY: "k" })?.status).toBe(503);
  });

  it("exige el código correcto", () => {
    expect(checkAccess(request(), env)?.status).toBe(401);
    expect(checkAccess(request("otro"), env)?.status).toBe(401);
    expect(checkAccess(request("secreto"), env)).toBeNull();
  });
});

describe("plan con Claude", () => {
  it("convierte la respuesta en un flujo", async () => {
    const { client } = fakeClient(plan(planStep("inicio", "trigger", []), planStep("a", "agent", ["inicio"])));
    expect(await planWithClaude("algo", client)).toMatchObject({ edges: [{ from: "inicio", to: "a" }] });
  });

  it("pide una corrección si el grafo tiene un ciclo", async () => {
    const { client, create } = fakeClient(
      plan(planStep("a", "agent", ["b"]), planStep("b", "agent", ["a"])),
      plan(planStep("a", "agent", [])),
    );
    await planWithClaude("algo", client);
    expect(JSON.stringify(create.mock.calls[1]![0].messages)).toContain("en círculo");
  });

  it("se rinde después de dos intentos", async () => {
    const { client } = fakeClient(reply("no es json"), reply("tampoco"));
    await expect(planWithClaude("algo", client)).rejects.toThrow("grafo válido");
  });
});

describe("agente con Claude", () => {
  it("continúa cuando la búsqueda pausa el turno", async () => {
    const { client, create } = fakeClient(reply("parcial", "pause_turn"), reply("final"));
    expect(await runAgentWithClaude(task, client)).toBe("final");
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("solo ofrece la búsqueda si el paso la pide", async () => {
    const { client, create } = fakeClient(reply("ok"));
    await runAgentWithClaude({ ...task, webSearch: false }, client);
    expect(create.mock.calls[0]![0].tools).toBeUndefined();
  });

  it("trata el rechazo como permanente y la respuesta cortada como reintentable", async () => {
    await expect(runAgentWithClaude(task, fakeClient(reply("", "refusal")).client)).rejects.toBeInstanceOf(PermanentError);
    await expect(runAgentWithClaude(task, fakeClient(reply("x", "max_tokens")).client)).rejects.not.toBeInstanceOf(PermanentError);
  });

  it("separa la tarea de los datos", () => {
    const prompt = agentPrompt({ ...task, context: [{ title: "Datos", text: "uno" }], item: { value: "dos", index: 0, total: 2 } });
    expect(prompt).toContain('<resultado paso="Datos">\nuno');
    expect(prompt).toContain("(1 de 2)");
  });
});

describe("errores", () => {
  it.each([
    [new PermanentError("no"), 422, true],
    [new Anthropic.RateLimitError(429, undefined, "", new Headers()), 429, false],
    [new Anthropic.AuthenticationError(401, undefined, "", new Headers()), 502, true],
  ])("%s", async (error, status, permanent) => {
    const response = errorResponse(error);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ permanent });
  });
});
