import { layoutFlow } from "../graph/dag";
import type { Flow, FlowEdge, FlowNode, NodeKind } from "../graph/schema";
import { parseSchedule } from "./schedule";

/**
 * Convierte una descripción en español en un DAG con reglas, sin usar un modelo.
 * Reconoce verbos comunes en imperativo; lo que no reconoce lo deja como agente,
 * para que se pueda corregir en pantalla.
 */

type Role = "source" | "work" | "write" | "deliver" | "approve";

const VERBS: Record<Exclude<Role, "approve">, string[]> = {
  source: ["junta", "reúne", "recopila", "recoge", "lee", "toma", "lista", "obtén", "descarga", "extrae", "trae", "carga"],
  work: [
    "investiga", "busca", "analiza", "compara", "clasifica", "evalúa", "consulta", "revisa", "calcula", "verifica",
    "encuentra", "identifica", "ordena", "prioriza", "filtra", "estudia", "explora", "selecciona", "elige", "monitorea",
  ],
  write: [
    "resume", "redacta", "escribe", "genera", "prepara", "crea", "traduce", "haz", "elabora", "arma", "combina",
    "sintetiza", "corrige", "diseña", "propón",
  ],
  deliver: ["manda", "envía", "publica", "avisa", "notifica", "guarda", "entrega", "comparte", "sube", "muestra", "enseña", "pasa"],
};

const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const ROLE_BY_VERB = new Map<string, Role>(
  Object.entries(VERBS).flatMap(([role, verbs]) => verbs.map((v) => [fold(v), role as Role] as const)),
);

/** «mándame», «investígalos» y «envíaselo» se reducen a su verbo. */
function roleOfWord(word: string): Role | undefined {
  let stem = fold(word).replace(/[^a-z]/g, "");
  for (let i = 0; i < 3; i++) {
    const role = ROLE_BY_VERB.get(stem);
    if (role) return role;
    const shorter = stem.replace(/(?:me|te|se|nos|los|las|les|lo|la|le)$/, "");
    if (shorter === stem) break;
    stem = shorter;
  }
  return ROLE_BY_VERB.get(stem);
}

const APPROVAL = /\b(?:aprob\w+|aprueb\w+|autoric\w+|autoriza\w*|visto bueno|permiso|confirm\w+|dej(?:a|ame)\w* (?:que lo )?(?:revis\w+|ver\w*))/;
const FOR_EACH = /\b(?:cada un[oa]|cada \w+|un[oa] por un[oa]|investigal[oa]s|revisal[oa]s|analizal[oa]s|resumel[oa]s|clasifical[oa]s)\b/;
const PARALLEL = /\b(?:en paralelo|al mismo tiempo|mientras|a la vez|simultaneamente)\b/;
const SEQUENCE = /^(?:y |e )?(?:luego|despues|entonces|al final|finalmente|por ultimo|con eso|a partir de eso|una vez)\b/;
const REFERENCE = /\b(?:es[oae]s?|est[oae]s?|resultados?|lo anterior|encontrad[oa]s?|cada un[oa])\b/;
const DOCUMENT = /\b(?:resumen|informe|reporte|boletin|correo con|comparativa|analisis|propuesta|borrador)\b/;
const CONNECTOR = /^(?:y|e|luego|después|entonces|finalmente|también|además|por último|al final|mientras|en paralelo|al mismo tiempo|a la vez|pero|que)\b[\s,]*/iu;

const LINK = /^(?:y|e|pero|luego|después|mientras)$/iu;
const FILLER = /^(?:y|e|pero|luego|después|entonces|también|además|finalmente|mientras|por último|al final|en paralelo|al mismo tiempo|a la vez)\s+/iu;

/** Una «y» solo separa pasos si lo que sigue es otra acción. */
function opensStep(rest: string): boolean {
  let text = rest;
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(FILLER, "");
  }
  return /^(?:antes|p[ií]de|espera)/iu.test(text) || roleOfWord(text.split(/\s+/)[0] ?? "") !== undefined;
}

function splitClauses(text: string): string[] {
  const clauses: string[] = [];
  for (const sentence of text.split(/[.;\n]+|,/)) {
    let current: string[] = [];
    const words = sentence.trim().split(/\s+/).filter(Boolean);
    words.forEach((word, i) => {
      // En «y luego resume» el corte va en la «y», no otra vez en «luego».
      const onlyLinks = current.every((w) => LINK.test(w));
      if (!onlyLinks && LINK.test(word) && opensStep(words.slice(i).join(" "))) {
        clauses.push(current.join(" "));
        current = [];
      }
      current.push(word);
    });
    if (current.length) clauses.push(current.join(" "));
  }
  return clauses;
}

function stripConnectors(clause: string): string {
  let text = clause.trim();
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(CONNECTOR, "");
  }
  return text;
}

function titleFrom(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const short = clean.length > 58 ? `${clean.slice(0, 57).replace(/\s+\S*$/, "")}…` : clean;
  return short.charAt(0).toUpperCase() + short.slice(1);
}

function roleOf(clause: string): Role | undefined {
  if (APPROVAL.test(fold(clause))) return "approve";
  for (const word of clause.split(/\s+/).slice(0, 5)) {
    const role = roleOfWord(word);
    if (role) return role;
  }
  return undefined;
}

/** «pídeme aprobación» no dice qué revisar; una frase más larga quizá sí. */
const reviewText = (clause: string) =>
  clause.split(/\s+/).length > 6 ? clause : "Revisa el resultado antes de seguir.";

const EXAMPLE_DATA = "Ejemplo uno\nEjemplo dos\nEjemplo tres";

function exampleData(clause: string): string {
  const text = fold(clause);
  if (/pendiente|tarea/.test(text)) return "Renovar el seguro del coche\nElegir proveedor de internet\nPlanear el viaje de marzo";
  if (/correo|mensaje/.test(text)) return "Correo de un cliente: pide una cotización\nCorreo del banco: aviso de cargo\nCorreo del equipo: junta del jueves";
  return EXAMPLE_DATA;
}

export class PlanError extends Error {}

export function planWithRules(description: string): Flow {
  const { schedule, rest } = parseSchedule(description);
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  const counters: Partial<Record<NodeKind, number>> = {};

  const add = (kind: NodeKind, title: string, extra: Partial<FlowNode>, parents: string[]): string => {
    const count = (counters[kind] = (counters[kind] ?? 0) + 1);
    const id = kind === "trigger" ? "inicio" : `${{ input: "datos", agent: "agente", approval: "aprobacion", output: "entrega" }[kind]}-${count}`;
    nodes.push({
      id, kind, title, instructions: "", forEach: false, webSearch: false,
      retries: kind === "agent" ? 2 : 0, position: { x: 0, y: 0 }, ...extra,
    });
    for (const from of parents) edges.push({ from, to: id });
    return id;
  };

  const root = add("trigger", schedule?.label ?? "Inicio manual", {}, []);
  const leaves = () => {
    const open = nodes.filter((n) => n.id !== root && !edges.some((e) => e.from === n.id)).map((n) => n.id);
    return open.length ? open : [root];
  };

  let previous: { role: Role; id: string; parents: string[] } | null = null;
  let approveBeforeDelivery: string | null = null;

  for (const raw of splitClauses(rest)) {
    const folded = fold(raw);
    const text = stripConnectors(raw);
    const role = roleOf(raw);
    if (!role) {
      // Un complemento suelto («de esta semana») se suma a las instrucciones del paso anterior.
      const last = nodes.at(-1)!;
      if (last.kind === "agent" && text) last.instructions += `, ${text}`;
      continue;
    }

    const sequential = SEQUENCE.test(folded);
    const parallel = PARALLEL.test(folded);
    const sibling: string[] | null = parallel && previous ? previous.parents : null;
    let parents: string[];
    let id: string;

    if (role === "approve") {
      if (/^(?:pero |y )?antes\b/.test(folded) && previous?.role === "deliver") {
        // «mándalo, pero antes déjame aprobarlo»: la aprobación va antes de la entrega.
        const delivery: string = previous.id;
        id = add("approval", "Revisar y aprobar", { instructions: reviewText(text) }, previous.parents);
        for (let i = edges.length - 1; i >= 0; i--) if (edges[i]!.to === delivery) edges.splice(i, 1);
        edges.push({ from: id, to: delivery });
        previous = { role: "deliver", id: delivery, parents: [id] };
        continue;
      }
      if (/^(?:pero |y )?antes de\b/.test(folded) && !/^(?:pero |y )?antes de (?:eso|esto)\b/.test(folded)) {
        // «antes de enviarlo, pídeme permiso» puede venir antes de la entrega.
        approveBeforeDelivery = text;
        continue;
      }
      parents = leaves();
      id = add("approval", "Revisar y aprobar", { instructions: reviewText(text) }, parents);
    } else if (/^(?:pero |y )?antes de\b/.test(folded)) {
      approveBeforeDelivery ??= "";
      continue;
    } else if (role === "source") {
      parents = sequential && previous ? leaves() : [root];
      id = add("input", titleFrom(text), { instructions: exampleData(text) }, parents);
    } else if (role === "deliver") {
      let from = sibling ?? (previous?.role === "deliver" && !sequential ? previous.parents : leaves());
      if (previous?.role !== "write" && previous?.role !== "approve" && previous?.role !== "deliver" && DOCUMENT.test(folded)) {
        const kind = folded.match(DOCUMENT)![0].replace("boletin", "boletín").replace("analisis", "análisis").replace(/^correo con$/, "correo");
        from = [add("agent", `Escribir ${kind}`, { instructions: `Con los resultados anteriores: ${text}` }, from)];
      }
      if (approveBeforeDelivery !== null) {
        from = [add("approval", "Revisar y aprobar", { instructions: reviewText(approveBeforeDelivery) }, from)];
        approveBeforeDelivery = null;
      }
      parents = from;
      id = add("output", titleFrom(text), {}, parents);
    } else {
      const each: boolean = FOR_EACH.test(folded) && previous !== null;
      const independent = role === "work" && previous?.role === "work" && !each && !sequential && !REFERENCE.test(folded);
      parents = sibling ?? (independent ? previous!.parents : leaves());
      id = add("agent", titleFrom(text), {
        instructions: text,
        forEach: each,
        webSearch: /^(?:investig|busc|consult|monitore|encuentr)/.test(fold(text)),
      }, parents);
    }
    previous = { role, id, parents };
  }

  if (nodes.length === 1) {
    throw new PlanError(
      "No encontré acciones en la descripción. Escribe los pasos con verbos, por ejemplo: «junta mis pendientes, investiga cada uno y mándame un resumen».",
    );
  }
  if (approveBeforeDelivery !== null) {
    add("approval", "Revisar y aprobar", { instructions: reviewText(approveBeforeDelivery) }, leaves());
  }
  return layoutFlow({ name: titleFrom(stripConnectors(rest) || description), schedule, nodes, edges });
}
