import { childrenOf, descendantsOf, levelsOf, parentsOf } from "../graph/dag";
import { LIMITS, type Flow, type FlowNode } from "../graph/schema";

export type NodeOutput = { text: string; items?: string[] };
export type NodeStatus = "pending" | "running" | "waiting" | "done" | "failed" | "rejected" | "skipped";

export type AgentTask = {
  node: FlowNode;
  /** Lo que produjeron los pasos anteriores, con su título. */
  context: { title: string; text: string }[];
  /** Presente cuando el agente trabaja sobre un elemento de una lista. */
  item?: { value: string; index: number; total: number };
  attempt: number;
  signal: AbortSignal;
};

export type RunEvent =
  | { type: "status"; nodeId: string; status: NodeStatus; at: number; error?: string }
  | { type: "output"; nodeId: string; output: NodeOutput; at: number }
  | { type: "attempt"; nodeId: string; item?: number; attempt: number; phase: "start" | "ok" | "error"; at: number; error?: string }
  | { type: "retry"; nodeId: string; item?: number; attempt: number; delayMs: number; error: string; at: number };

export type RunOptions = {
  runAgent: (task: AgentTask) => Promise<string>;
  /** Devuelve true para seguir y false para detener esa rama. */
  approve: (node: FlowNode, context: AgentTask["context"], signal: AbortSignal) => Promise<boolean>;
  onEvent?: (event: RunEvent) => void;
  signal?: AbortSignal;
  /** Cuántas llamadas a agentes pueden estar en curso a la vez. */
  concurrency?: number;
  /** Resultados de una ejecución anterior que no hay que repetir. */
  resume?: Record<string, NodeOutput>;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  backoffMs?: number;
};

export type RunResult = {
  status: "done" | "incomplete" | "cancelled";
  statuses: Record<string, NodeStatus>;
  outputs: Record<string, NodeOutput>;
};

/** Error que no se arregla repitiendo la llamada, por ejemplo una clave inválida. */
export class PermanentError extends Error {}

export function toItems(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
}

export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function createLimiter(max: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>((resolve) => queue.push(resolve));
    else active++;
    try {
      return await task();
    } finally {
      // El lugar pasa directo al siguiente de la fila.
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  };
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function runFlow(flow: Flow, options: RunOptions): Promise<RunResult> {
  if (levelsOf(flow.nodes, flow.edges).cyclic.length) throw new Error("El flujo tiene un ciclo.");

  const now = options.now ?? Date.now;
  const wait = options.sleep ?? sleep;
  const signal = options.signal ?? new AbortController().signal;
  const limit = createLimiter(Math.max(1, options.concurrency ?? 4));
  const nodes = new Map(flow.nodes.map((n) => [n.id, n]));
  const statuses: Record<string, NodeStatus> = {};
  const outputs: Record<string, NodeOutput> = {};
  const emit = (event: RunEvent) => options.onEvent?.(event);

  const setStatus = (nodeId: string, status: NodeStatus, error?: string) => {
    statuses[nodeId] = status;
    emit({ type: "status", nodeId, status, at: now(), error });
  };
  for (const id of nodes.keys()) statuses[id] = "pending";

  const contextFor = (node: FlowNode) =>
    parentsOf(flow.edges, node.id)
      .filter((id) => nodes.get(id)!.kind !== "trigger" && outputs[id]?.text)
      .map((id) => ({ title: nodes.get(id)!.title, text: outputs[id]!.text }));

  async function callAgent(node: FlowNode, context: AgentTask["context"], item?: AgentTask["item"]) {
    for (let attempt = 1; ; attempt++) {
      try {
        // La espera entre intentos queda fuera del limitador para no ocupar un lugar.
        const text = await limit(async () => {
          signal.throwIfAborted();
          emit({ type: "attempt", nodeId: node.id, item: item?.index, attempt, phase: "start", at: now() });
          return options.runAgent({ node, context, item, attempt, signal });
        });
        emit({ type: "attempt", nodeId: node.id, item: item?.index, attempt, phase: "ok", at: now() });
        return text;
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        const message = messageOf(error);
        emit({ type: "attempt", nodeId: node.id, item: item?.index, attempt, phase: "error", at: now(), error: message });
        if (error instanceof PermanentError || attempt > node.retries) throw error;
        const delayMs = (options.backoffMs ?? 800) * 2 ** (attempt - 1);
        emit({ type: "retry", nodeId: node.id, item: item?.index, attempt: attempt + 1, delayMs, error: message, at: now() });
        await wait(delayMs, signal);
      }
    }
  }

  async function runAgentNode(node: FlowNode): Promise<NodeOutput> {
    const context = contextFor(node);
    if (!node.forEach) return { text: await callAgent(node, context) };

    const items = parentsOf(flow.edges, node.id).flatMap((id) => {
      const output = outputs[id];
      return output ? (output.items ?? toItems(output.text)) : [];
    });
    if (!items.length) throw new PermanentError("No recibió elementos para trabajar uno por uno.");
    if (items.length > LIMITS.items) {
      throw new PermanentError(`Recibió ${items.length} elementos y el máximo es ${LIMITS.items}.`);
    }
    // Se espera a todos aunque uno falle: así no queda trabajo suelto en segundo plano.
    const results = await Promise.allSettled(
      items.map((value, index) => callAgent(node, [], { value, index, total: items.length })),
    );
    signal.throwIfAborted();
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length) throw new Error(`Fallaron ${failed.length} de ${items.length} elementos: ${messageOf(failed[0]!.reason)}`);
    const texts = results.map((r) => (r as PromiseFulfilledResult<string>).value);
    return { text: items.map((item, i) => `## ${item}\n${texts[i]}`).join("\n\n"), items: texts };
  }

  async function execute(node: FlowNode): Promise<NodeOutput | null> {
    switch (node.kind) {
      case "trigger":
        return { text: "" };
      case "input":
        return { text: node.instructions, items: toItems(node.instructions) };
      case "agent":
        return runAgentNode(node);
      case "approval": {
        const context = contextFor(node);
        if (!(await options.approve(node, context, signal))) return null;
        return passThrough(node);
      }
      case "output":
        return passThrough(node);
    }
  }

  function passThrough(node: FlowNode): NodeOutput {
    const sources = parentsOf(flow.edges, node.id).filter((id) => nodes.get(id)!.kind !== "trigger");
    if (sources.length === 1) return outputs[sources[0]!]!;
    return { text: contextFor(node).map((c) => `# ${c.title}\n${c.text}`).join("\n\n") };
  }

  const started = new Map<string, Promise<void>>();

  function startReady(ids: Iterable<string>) {
    for (const id of ids) {
      if (signal.aborted || started.has(id) || statuses[id] !== "pending") continue;
      if (parentsOf(flow.edges, id).every((p) => statuses[p] === "done")) started.set(id, runNode(nodes.get(id)!));
    }
  }

  async function runNode(node: FlowNode) {
    try {
      const previous = options.resume?.[node.id];
      let output: NodeOutput | null;
      if (previous) output = previous;
      else {
        setStatus(node.id, node.kind === "approval" ? "waiting" : "running");
        output = await execute(node);
        signal.throwIfAborted();
      }
      if (!output) {
        setStatus(node.id, "rejected");
        skipAfter(node.id);
        return;
      }
      outputs[node.id] = output;
      emit({ type: "output", nodeId: node.id, output, at: now() });
      setStatus(node.id, "done");
      startReady(childrenOf(flow.edges, node.id));
    } catch (error) {
      if (signal.aborted) {
        setStatus(node.id, "skipped");
        return;
      }
      setStatus(node.id, "failed", messageOf(error));
      skipAfter(node.id);
    }
  }

  function skipAfter(id: string) {
    for (const child of descendantsOf(flow.edges, id)) {
      if (statuses[child] === "pending") setStatus(child, "skipped");
    }
  }

  startReady(nodes.keys());
  // Cada paso que termina puede arrancar otros, así que se repite hasta agotar la lista.
  let settled = 0;
  while (settled < started.size) {
    settled = started.size;
    await Promise.all(started.values());
  }

  if (signal.aborted) {
    for (const id of nodes.keys()) if (statuses[id] === "pending") setStatus(id, "skipped");
    return { status: "cancelled", statuses, outputs };
  }
  const complete = Object.values(statuses).every((s) => s === "done");
  return { status: complete ? "done" : "incomplete", statuses, outputs };
}
