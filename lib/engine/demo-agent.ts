import { sleep, type AgentTask } from "./run";

/** Marca que lleva todo texto inventado por el modo demo. */
export const DEMO_MARK = "[Simulado]";

function hash(text: string): number {
  let h = 0;
  for (const char of text) h = (h * 31 + char.codePointAt(0)!) >>> 0;
  // Mezcla final: sin ella, textos parecidos darían tiempos casi iguales.
  return Math.imul(h ^ (h >>> 13), 2654435761) >>> 8;
}

export type DemoOptions = {
  /** Hace fallar el primer intento de algunos agentes, para ver los reintentos. */
  flaky?: boolean;
  /** Multiplica los tiempos simulados. */
  speed?: number;
};

/** Agente sin modelo: tarda un poco y devuelve un texto de muestra. */
export function createDemoAgent({ flaky = true, speed = 1 }: DemoOptions = {}) {
  return async (task: AgentTask): Promise<string> => {
    const { node, item, attempt, context, signal } = task;
    const seed = hash(node.id + (item?.value ?? ""));
    await sleep((900 + (seed % 1600)) * speed, signal);

    const fails = item ? item.index === 1 : !node.forEach && node.webSearch;
    if (flaky && attempt === 1 && fails) throw new Error("Fallo simulado: el servicio no respondió");

    if (item) {
      return `${DEMO_MARK} Aquí iría el resultado de aplicar «${node.title}» a «${item.value}».`;
    }
    const received = context.map((c) => `- ${c.title}`).join("\n");
    return [
      `${DEMO_MARK} Aquí iría el resultado de «${node.title}».`,
      received && `Recibió el resultado de:\n${received}`,
    ]
      .filter(Boolean)
      .join("\n\n");
  };
}
