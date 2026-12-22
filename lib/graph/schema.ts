import { z } from "zod";

export const NODE_KINDS = ["trigger", "input", "agent", "approval", "output"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const KIND_LABEL: Record<NodeKind, string> = {
  trigger: "Inicio",
  input: "Datos",
  agent: "Agente",
  approval: "Aprobación",
  output: "Entrega",
};

export const LIMITS = { nodes: 40, items: 25, instructions: 4000, text: 100_000 } as const;

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);

export const flowNodeSchema = z.object({
  id,
  kind: z.enum(NODE_KINDS),
  title: z.string().trim().min(1).max(120),
  /** Agente: qué hacer. Datos: un elemento por línea. Aprobación: qué revisar. */
  instructions: z.string().max(LIMITS.instructions).default(""),
  /** El agente se ejecuta una vez por cada elemento que recibe. */
  forEach: z.boolean().default(false),
  webSearch: z.boolean().default(false),
  /** Reintentos después del primer intento. */
  retries: z.number().int().min(0).max(5).default(2),
  position: z.object({ x: z.number(), y: z.number() }).default({ x: 0, y: 0 }),
});
export type FlowNode = z.infer<typeof flowNodeSchema>;

export const flowEdgeSchema = z.object({ from: id, to: id });
export type FlowEdge = z.infer<typeof flowEdgeSchema>;

export const flowSchema = z.object({
  name: z.string().trim().min(1).max(120),
  schedule: z.object({ cron: z.string().max(60), label: z.string().max(120) }).nullable().default(null),
  nodes: z.array(flowNodeSchema).max(LIMITS.nodes),
  edges: z.array(flowEdgeSchema).max(400),
});
export type Flow = z.infer<typeof flowSchema>;
