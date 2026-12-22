import type { Flow, FlowEdge, FlowNode } from "./schema";

export type Problem = { message: string; nodeIds: string[] };

export function parentsOf(edges: FlowEdge[], id: string): string[] {
  return edges.filter((e) => e.to === id).map((e) => e.from);
}

export function childrenOf(edges: FlowEdge[], id: string): string[] {
  return edges.filter((e) => e.from === id).map((e) => e.to);
}

/** Todos los nodos alcanzables desde `id`, sin incluirlo. */
export function descendantsOf(edges: FlowEdge[], id: string): Set<string> {
  const seen = new Set<string>();
  const stack = childrenOf(edges, id);
  while (stack.length) {
    const next = stack.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    stack.push(...childrenOf(edges, next));
  }
  return seen;
}

export function wouldCreateCycle(edges: FlowEdge[], from: string, to: string): boolean {
  return from === to || descendantsOf(edges, to).has(from);
}

/**
 * Agrupa los nodos por nivel: cada nivel solo depende de los anteriores.
 * Los nodos atrapados en un ciclo quedan en `cyclic`.
 */
export function levelsOf(nodes: Pick<FlowNode, "id">[], edges: FlowEdge[]): { levels: string[][]; cyclic: string[] } {
  const pending = new Map(nodes.map((n) => [n.id, new Set(parentsOf(edges, n.id))]));
  const levels: string[][] = [];
  while (pending.size) {
    const level = [...pending].filter(([, parents]) => parents.size === 0).map(([id]) => id);
    if (!level.length) break;
    for (const id of level) pending.delete(id);
    for (const parents of pending.values()) for (const id of level) parents.delete(id);
    levels.push(level);
  }
  return { levels, cyclic: [...pending.keys()] };
}

export function validateFlow(flow: Flow): Problem[] {
  const problems: Problem[] = [];
  const byId = new Map<string, FlowNode>();
  for (const node of flow.nodes) {
    if (byId.has(node.id)) problems.push({ message: `Hay dos pasos con el id «${node.id}».`, nodeIds: [node.id] });
    byId.set(node.id, node);
  }
  if (!flow.nodes.length) problems.push({ message: "El flujo no tiene pasos.", nodeIds: [] });

  const seen = new Set<string>();
  for (const { from, to } of flow.edges) {
    if (!byId.has(from) || !byId.has(to)) {
      problems.push({ message: `Una flecha une pasos que no existen (${from}, ${to}).`, nodeIds: [] });
    }
    const key = `${from}>${to}`;
    if (seen.has(key)) problems.push({ message: "Hay una flecha repetida.", nodeIds: [from, to] });
    seen.add(key);
    if (byId.get(to)?.kind === "trigger") {
      problems.push({ message: "El inicio no puede depender de otro paso.", nodeIds: [to] });
    }
  }

  const { cyclic } = levelsOf(flow.nodes, flow.edges);
  if (cyclic.length && !problems.some((p) => p.message.includes("no existen"))) {
    problems.push({ message: "Hay pasos que dependen unos de otros en círculo.", nodeIds: cyclic });
  }

  for (const node of flow.nodes) {
    if (node.kind === "agent" && !node.instructions.trim()) {
      problems.push({ message: `Al agente «${node.title}» le faltan instrucciones.`, nodeIds: [node.id] });
    }
    if (node.kind === "input" && !node.instructions.trim()) {
      problems.push({ message: `«${node.title}» no tiene datos.`, nodeIds: [node.id] });
    }
  }
  return problems;
}

const COLUMN = 290;
const ROW = 140;

/** Coloca los nodos por niveles, de izquierda a derecha, cerca de sus padres. */
export function layoutFlow(flow: Flow): Flow {
  const { levels, cyclic } = levelsOf(flow.nodes, flow.edges);
  if (cyclic.length) levels.push(cyclic);
  const position = new Map<string, { x: number; y: number }>();
  levels.forEach((level, column) => {
    const center = (id: string) => {
      const ys = parentsOf(flow.edges, id).flatMap((p) => position.get(p)?.y ?? []);
      return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0;
    };
    const sorted = level.map((id) => ({ id, y: center(id) })).sort((a, b) => a.y - b.y);
    const middle = sorted.reduce((sum, n) => sum + n.y, 0) / sorted.length;
    sorted.forEach(({ id }, row) => {
      position.set(id, { x: column * COLUMN, y: Math.round(middle + (row - (sorted.length - 1) / 2) * ROW) });
    });
  });
  return { ...flow, nodes: flow.nodes.map((n) => ({ ...n, position: position.get(n.id) ?? n.position })) };
}
