import { describe, expect, it, vi } from "vitest";
import { PermanentError, runFlow, toItems, type RunEvent, type RunOptions } from "@/lib/engine/run";
import { flowOf, step } from "./helpers";

const base = (extra: Partial<RunOptions> = {}): RunOptions => ({
  runAgent: async ({ node, item }) => `${node.id}${item ? `:${item.value}` : ""}`,
  approve: async () => true,
  sleep: async () => {},
  ...extra,
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("motor", () => {
  it("corre a la vez lo independiente y espera a todas las dependencias", async () => {
    const flow = flowOf([step("a"), step("b"), step("c"), step("d")], "a>b", "a>c", "b>d", "c>d");
    const release: Record<string, () => void> = {};
    const started: string[] = [];
    const done = runFlow(flow, base({
      runAgent: ({ node }) => {
        started.push(node.id);
        return new Promise((resolve) => (release[node.id] = () => resolve(node.id)));
      },
    }));
    await tick();
    expect(started).toEqual(["a"]);
    release.a!();
    await tick();
    expect(started).toEqual(["a", "b", "c"]);
    release.b!();
    await tick();
    expect(started).not.toContain("d");
    release.c!();
    await tick();
    expect(started).toContain("d");
    release.d!();
    expect((await done).status).toBe("done");
  });

  it("entrega a cada agente solo el resultado de sus dependencias directas", async () => {
    const flow = flowOf([step("a"), step("b"), step("c")], "a>b", "b>c");
    const seen: Record<string, string[]> = {};
    await runFlow(flow, base({
      runAgent: async ({ node, context }) => {
        seen[node.id] = context.map((c) => c.text);
        return `texto de ${node.id}`;
      },
    }));
    expect(seen).toEqual({ a: [], b: ["texto de a"], c: ["texto de b"] });
  });

  it("nunca pasa del límite de agentes simultáneos", async () => {
    const items = Array.from({ length: 10 }, (_, i) => `e${i}`).join("\n");
    const flow = flowOf([step("datos", "input", { instructions: items }), step("a", "agent", { forEach: true })], "datos>a");
    let active = 0;
    let peak = 0;
    const result = await runFlow(flow, base({
      concurrency: 3,
      runAgent: async ({ item }) => {
        peak = Math.max(peak, ++active);
        await tick();
        active--;
        return item!.value;
      },
    }));
    expect(peak).toBe(3);
    expect(result.outputs.a!.items).toEqual(items.split("\n"));
  });

  it("reintenta con esperas cada vez más largas", async () => {
    const sleep = vi.fn(async () => {});
    const runAgent = vi.fn(async ({ attempt }: { attempt: number }) => {
      if (attempt < 3) throw new Error("caído");
      return "ok";
    });
    const result = await runFlow(flowOf([step("a", "agent", { retries: 2 })]), base({ runAgent, sleep, backoffMs: 100 }));
    expect(result.outputs.a!.text).toBe("ok");
    expect(sleep.mock.calls.map((c: unknown[]) => c[0])).toEqual([100, 200]);
  });

  it("solo repite el elemento que falló", async () => {
    const flow = flowOf(
      [step("d", "input", { instructions: "x\ny" }), step("a", "agent", { forEach: true, retries: 1 })], "d>a",
    );
    const calls: string[] = [];
    const result = await runFlow(flow, base({
      runAgent: async ({ item, attempt }) => {
        calls.push(`${item!.value}${attempt}`);
        if (item!.value === "y" && attempt === 1) throw new Error("caído");
        return "ok";
      },
    }));
    expect(calls.sort()).toEqual(["x1", "y1", "y2"]);
    expect(result.status).toBe("done");
  });

  it("no reintenta un error permanente", async () => {
    const runAgent = vi.fn(async () => { throw new PermanentError("clave inválida"); });
    await runFlow(flowOf([step("a", "agent", { retries: 5 })]), base({ runAgent }));
    expect(runAgent).toHaveBeenCalledTimes(1);
  });

  it("un fallo omite lo que depende de él y deja seguir a las otras ramas", async () => {
    const flow = flowOf([step("a"), step("b"), step("c"), step("d")], "a>b", "c>d");
    const events: RunEvent[] = [];
    const result = await runFlow(flow, base({
      onEvent: (e) => events.push(e),
      runAgent: async ({ node }) => {
        if (node.id === "a") throw new Error("caído");
        await tick();
        return "ok";
      },
    }));
    expect(result.statuses).toEqual({ a: "failed", b: "skipped", c: "done", d: "done" });
    expect(result.status).toBe("incomplete");
    expect(events).toContainEqual(expect.objectContaining({ nodeId: "a", status: "failed", error: "caído" }));
  });

  it("retoma sin repetir lo que ya había terminado", async () => {
    const flow = flowOf([step("a"), step("b")], "a>b");
    const runAgent = vi.fn(async () => "nuevo");
    const result = await runFlow(flow, base({ runAgent, resume: { a: { text: "previo" } } }));
    expect(runAgent).toHaveBeenCalledTimes(1);
    expect(runAgent).toHaveBeenCalledWith(expect.objectContaining({ context: [{ title: "a", text: "previo" }] }));
    expect(result.outputs.a!.text).toBe("previo");
  });

  it("la aprobación muestra el resultado anterior y lo deja pasar", async () => {
    const flow = flowOf([step("a"), step("ok", "approval"), step("fin", "output")], "a>ok", "ok>fin");
    const approve = vi.fn(async () => true);
    const result = await runFlow(flow, base({ approve }));
    expect(approve).toHaveBeenCalledWith(expect.anything(), [{ title: "a", text: "a" }], expect.anything());
    expect(result.outputs.fin!.text).toBe("a");
  });

  it("un rechazo detiene esa rama", async () => {
    const flow = flowOf([step("a"), step("ok", "approval"), step("fin", "output")], "a>ok", "ok>fin");
    const result = await runFlow(flow, base({ approve: async () => false }));
    expect(result.statuses).toEqual({ a: "done", ok: "rejected", fin: "skipped" });
  });

  it("al detenerlo cancela lo que corre y no empieza nada más", async () => {
    const controller = new AbortController();
    const flow = flowOf([step("a"), step("b")], "a>b");
    const started: string[] = [];
    const done = runFlow(flow, base({
      signal: controller.signal,
      runAgent: ({ node, signal }) => {
        started.push(node.id);
        return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
      },
    }));
    await tick();
    controller.abort(new Error("Detenido"));
    expect(await done).toMatchObject({ status: "cancelled", statuses: { a: "skipped", b: "skipped" } });
    expect(started).toEqual(["a"]);
  });

  it("falla con claridad si no hay elementos o hay demasiados", async () => {
    const many = Array.from({ length: 26 }, () => "x").join("\n");
    for (const [text, message] of [["\n", "No recibió"], [many, "máximo es 25"]] as const) {
      const flow = flowOf([step("d", "input", { instructions: text }), step("a", "agent", { forEach: true })], "d>a");
      const errors: string[] = [];
      await runFlow(flow, base({ onEvent: (e) => e.type === "status" && e.error && errors.push(e.error) }));
      expect(errors[0]).toContain(message);
    }
  });

  it("se niega a correr un ciclo", async () => {
    await expect(runFlow(flowOf([step("a"), step("b")], "a>b", "b>a"), base())).rejects.toThrow("ciclo");
  });

  it("lee listas con viñetas o números", () => {
    expect(toItems("- uno\n2. dos\n\n* tres")).toEqual(["uno", "dos", "tres"]);
  });
});
