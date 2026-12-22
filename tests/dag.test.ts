import { describe, expect, it } from "vitest";
import { layoutFlow, levelsOf, validateFlow, wouldCreateCycle } from "@/lib/graph/dag";
import { flowOf, step } from "./helpers";

const diamond = flowOf([step("a"), step("b"), step("c"), step("d")], "a>b", "a>c", "b>d", "c>d");

describe("grafo", () => {
  it("agrupa por niveles los pasos que pueden correr juntos", () => {
    expect(levelsOf(diamond.nodes, diamond.edges)).toEqual({ levels: [["a"], ["b", "c"], ["d"]], cyclic: [] });
  });

  it("detecta las flechas que cerrarían un ciclo", () => {
    expect(wouldCreateCycle(diamond.edges, "d", "a")).toBe(true);
    expect(wouldCreateCycle(diamond.edges, "a", "a")).toBe(true);
    expect(wouldCreateCycle(diamond.edges, "a", "d")).toBe(false);
  });

  it("señala los pasos atrapados en un ciclo", () => {
    const flow = flowOf([step("a"), step("b"), step("c")], "a>b", "b>c", "c>b");
    expect(validateFlow(flow)).toEqual([expect.objectContaining({ nodeIds: ["b", "c"] })]);
  });

  it("rechaza flechas sueltas, repetidas y hacia el inicio", () => {
    expect(validateFlow(flowOf([step("a")], "a>x"))[0]!.message).toContain("no existen");
    expect(validateFlow(flowOf([step("a"), step("b")], "a>b", "a>b"))[0]!.message).toContain("repetida");
    expect(validateFlow(flowOf([step("a"), step("t", "trigger")], "a>t"))[0]!.message).toContain("inicio");
  });

  it("pide instrucciones a los agentes y datos a las entradas", () => {
    const flow = flowOf([step("a", "agent", { instructions: " " }), step("b", "input", { instructions: "" })]);
    expect(validateFlow(flow).map((p) => p.nodeIds)).toEqual([["a"], ["b"]]);
  });

  it("coloca cada paso a la derecha de sus dependencias y sin encimarlos", () => {
    const { nodes, edges } = layoutFlow(diamond);
    const at = Object.fromEntries(nodes.map((n) => [n.id, n.position]));
    for (const e of edges) expect(at[e.to]!.x).toBeGreaterThan(at[e.from]!.x);
    expect(Math.abs(at.b!.y - at.c!.y)).toBeGreaterThanOrEqual(140);
  });
});
