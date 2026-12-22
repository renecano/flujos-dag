import type { Flow, FlowNode, NodeKind } from "@/lib/graph/schema";

export function step(id: string, kind: NodeKind = "agent", extra: Partial<FlowNode> = {}): FlowNode {
  return {
    id, kind, title: id, instructions: `hacer ${id}`, forEach: false, webSearch: false,
    retries: 0, position: { x: 0, y: 0 }, ...extra,
  };
}

/** `arrows` usa la forma "a>b". */
export function flowOf(nodes: FlowNode[], ...arrows: string[]): Flow {
  return {
    name: "prueba",
    schedule: null,
    nodes,
    edges: arrows.map((arrow) => {
      const [from, to] = arrow.split(">") as [string, string];
      return { from, to };
    }),
  };
}

export const parents = (flow: Flow, id: string) => flow.edges.filter((e) => e.to === id).map((e) => e.from).sort();
