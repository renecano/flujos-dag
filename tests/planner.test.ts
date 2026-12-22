import { describe, expect, it } from "vitest";
import { EXAMPLES } from "@/lib/examples";
import { validateFlow } from "@/lib/graph/dag";
import { PlanError, planWithRules } from "@/lib/planner/heuristic";
import { parseSchedule } from "@/lib/planner/schedule";
import { parents } from "./helpers";

describe("de texto a grafo", () => {
  it("convierte el ejemplo original: datos, un agente por elemento, resumen y entrega", () => {
    const flow = planWithRules("cada lunes junta mis pendientes, investiga cada uno y mándame un resumen");
    expect(flow.schedule).toEqual({ cron: "0 9 * * 1", label: "Cada lunes a las 9:00" });
    expect(flow.nodes.map((n) => [n.kind, n.forEach])).toEqual([
      ["trigger", false], ["input", false], ["agent", true], ["agent", false], ["output", false],
    ]);
    expect(flow.edges).toHaveLength(4);
  });

  it("deja en paralelo las búsquedas independientes y las junta después", () => {
    const flow = planWithRules("Busca noticias del sector, busca precios de la competencia y analiza las tendencias. Luego redacta un informe");
    expect(parents(flow, "agente-1")).toEqual(["inicio"]);
    expect(parents(flow, "agente-2")).toEqual(["inicio"]);
    expect(parents(flow, "agente-3")).toEqual(["inicio"]);
    expect(parents(flow, "agente-4")).toEqual(["agente-1", "agente-2", "agente-3"]);
  });

  it.each([
    "Redacta un correo, pídeme aprobación y envíalo a Ana",
    "Redacta un correo y antes de enviarlo pídeme permiso. Envíalo a Ana",
    "Redacta un correo, envíalo a Ana, pero antes déjame aprobarlo",
  ])("pone la aprobación antes de la entrega: %s", (text) => {
    const flow = planWithRules(text);
    expect(parents(flow, "entrega-1")).toEqual(["aprobacion-1"]);
    expect(parents(flow, "aprobacion-1")).toEqual(["agente-1"]);
  });

  it("respeta «al mismo tiempo» y varias entregas", () => {
    const flow = planWithRules(EXAMPLES[2]!.text);
    expect(parents(flow, "agente-1")).toEqual(["datos-1", "datos-2"]);
    expect(parents(flow, "entrega-1")).toEqual(parents(flow, "entrega-2"));
  });

  it("no parte una frase por una «y» que une cosas", () => {
    const flow = planWithRules("Compara precios y calidad de tres celulares y escribe una recomendación");
    expect(flow.nodes.filter((n) => n.kind === "agent")).toHaveLength(2);
  });

  it.each(EXAMPLES.map((e) => e.text))("produce un grafo válido: %s", (text) => {
    expect(validateFlow(planWithRules(text))).toEqual([]);
  });

  it("explica qué falta cuando no hay acciones", () => {
    expect(() => planWithRules("hola qué tal")).toThrow(PlanError);
  });
});

describe("horarios", () => {
  it.each([
    ["todos los días a las 7 am lee", "0 7 * * *"],
    ["cada viernes a las 5 de la tarde lee", "0 17 * * 5"],
    ["cada miércoles a las 18:30 lee", "30 18 * * 3"],
    ["entre semana a las 8 lee", "0 8 * * 1-5"],
    ["cada hora lee", "0 * * * *"],
    ["cada mes lee", "0 9 1 * *"],
    ["todos los domingos a las 12 am lee", "0 0 * * 0"],
  ])("%s", (text, cron) => {
    expect(parseSchedule(text)).toMatchObject({ schedule: { cron }, rest: "lee" });
  });

  it("sin horario deja el texto igual", () => {
    expect(parseSchedule("lee cada correo")).toEqual({ schedule: null, rest: "lee cada correo" });
  });
});
