"use client";

import {
  Background, Controls, MarkerType, ReactFlow, ReactFlowProvider, useNodesInitialized, useReactFlow, type Edge,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createDemoAgent } from "@/lib/engine/demo-agent";
import { createLiveAgent, requestPlan } from "@/lib/engine/live-agent";
import { runFlow, type NodeOutput } from "@/lib/engine/run";
import { EXAMPLES } from "@/lib/examples";
import { layoutFlow, validateFlow, wouldCreateCycle } from "@/lib/graph/dag";
import { flowSchema, KIND_LABEL, LIMITS, NODE_KINDS, type Flow, type FlowNode, type NodeKind } from "@/lib/graph/schema";
import { planWithRules } from "@/lib/planner/heuristic";
import { applyEvent, IDLE, type RunState } from "@/lib/run-state";
import { FlowNodeCard, type StepNode } from "./flow-node";
import { Inspector } from "./inspector";
import { Timeline } from "./timeline";

const STORAGE_KEY = "flujos-dag:v1";
const nodeTypes = { step: FlowNodeCard };

/** En pantallas angostas el grafo se dibuja de arriba abajo; las posiciones guardadas no cambian. */
const toScreen = ({ x, y }: Point, vertical: boolean) => (vertical ? { x: y * 1.75, y: x * 0.45 } : { x, y });
const fromScreen = ({ x, y }: Point, vertical: boolean) => (vertical ? { x: y / 0.45, y: x / 1.75 } : { x, y });

type Point = { x: number; y: number };
type Approval = { node: FlowNode; context: { title: string; text: string }[]; decide: (ok: boolean) => void };

const PHASE_LABEL: Record<RunState["phase"], string> = {
  idle: "",
  running: "En curso",
  done: "Terminado",
  incomplete: "Terminó con pasos sin completar",
  cancelled: "Detenido",
};

const NEW_STEP: Record<NodeKind, Partial<FlowNode>> = {
  trigger: { title: "Inicio manual" },
  input: { title: "Nuevos datos" },
  agent: { title: "Nuevo agente", retries: 2 },
  approval: { title: "Revisar y aprobar" },
  output: { title: "Entregar resultado" },
};

export function Studio() {
  return (
    <ReactFlowProvider>
      <StudioInner />
    </ReactFlowProvider>
  );
}

function StudioInner() {
  const [description, setDescription] = useState(EXAMPLES[0]!.text);
  const [flow, setFlow] = useState<Flow>(() => planWithRules(EXAMPLES[0]!.text));
  const [history, setHistory] = useState<Flow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [run, setRun] = useState<RunState>(IDLE);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [liveAvailable, setLiveAvailable] = useState(false);
  const [live, setLive] = useState(false);
  const [code, setCode] = useState("");
  const [flaky, setFlaky] = useState(true);
  const [nodes, setNodes] = useState<StepNode[]>([]);
  const [vertical, setVertical] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const graph = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { fitView } = useReactFlow();
  const measured = useNodesInitialized();

  const running = run.phase === "running";
  const problems = useMemo(() => validateFlow(flow), [flow]);
  const invalid = useMemo(() => new Set(problems.flatMap((p) => p.nodeIds)), [problems]);
  const refit = useCallback(() => setTimeout(() => void fitView({ padding: 32, maxZoom: 1, duration: 250 }), 60), [fitView]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
      const parsed = flowSchema.safeParse(saved?.flow);
      if (parsed.success) {
        setFlow(parsed.data);
        setDescription(String(saved.description ?? ""));
      }
    } catch {
      // Un guardado dañado no debe impedir que la página abra.
    }
    setLoaded(true);
    fetch("/api/status")
      .then((r) => r.json())
      .then((s) => setLiveAvailable(Boolean(s.live)))
      .catch(() => {});
    return () => abort.current?.abort();
  }, []);

  useEffect(() => {
    const narrow = matchMedia("(max-width: 860px)");
    const update = () => {
      setVertical(narrow.matches);
      refit();
    };
    update();
    narrow.addEventListener("change", update);
    return () => narrow.removeEventListener("change", update);
  }, [refit]);

  // El primer ajuste tiene que esperar a que los pasos tengan tamaño.
  useEffect(() => {
    if (measured) refit();
  }, [measured, refit]);

  useEffect(() => {
    let width = 0;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry!.contentRect.width);
      if (next !== width) refit();
      width = next;
    });
    observer.observe(graph.current!);
    return () => observer.disconnect();
  }, [refit]);

  useEffect(() => {
    if (loaded) localStorage.setItem(STORAGE_KEY, JSON.stringify({ flow, description }));
  }, [flow, description, loaded]);

  useEffect(() => {
    setNodes((current) => {
      const before = new Map(current.map((n) => [n.id, n]));
      return flow.nodes.map((step) => {
        const bars = run.bars[step.id] ?? [];
        const items = new Set(bars.map((b) => b.item)).size;
        const progress =
          step.forEach && run.statuses[step.id] === "running" ? `${bars.filter((b) => b.ok).length} listos de ${items}` : undefined;
        return {
          ...before.get(step.id),
          id: step.id,
          type: "step" as const,
          position: toScreen(step.position, vertical),
          selected: step.id === selected,
          data: { step, status: run.statuses[step.id], progress, vertical, invalid: invalid.has(step.id) },
        };
      });
    });
  }, [flow, run.statuses, run.bars, selected, invalid, vertical]);

  const edges = useMemo<Edge[]>(
    () =>
      flow.edges.map(({ from, to }) => ({
        id: `${from}>${to}`,
        source: from,
        target: to,
        selected: `${from}>${to}` === selectedEdge,
        animated: run.statuses[to] === "running",
        className: run.statuses[from] === "done" ? "edge-done" : undefined,
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
      })),
    [flow.edges, run.statuses, selectedEdge],
  );

  /** Todo cambio al grafo pasa por aquí: guarda el anterior y descarta la ejecución vieja. */
  const edit = useCallback(
    (next: Flow) => {
      setHistory((h) => [...h.slice(-49), flow]);
      setFlow(next);
      setRun(IDLE);
      setNotice(null);
    },
    [flow],
  );

  const removeSteps = (ids: string[]) => {
    edit({
      ...flow,
      nodes: flow.nodes.filter((n) => !ids.includes(n.id)),
      edges: flow.edges.filter((e) => !ids.includes(e.from) && !ids.includes(e.to)),
    });
    setSelected(null);
  };

  const connect = (from: string, to: string) => {
    if (flow.edges.some((e) => e.from === from && e.to === to)) return;
    if (wouldCreateCycle(flow.edges, from, to)) {
      setNotice("Esa flecha formaría un ciclo: un paso acabaría esperándose a sí mismo.");
      return;
    }
    edit({ ...flow, edges: [...flow.edges, { from, to }] });
  };

  const disconnect = (pairs: { from: string; to: string }[]) =>
    edit({ ...flow, edges: flow.edges.filter((e) => !pairs.some((p) => p.from === e.from && p.to === e.to)) });

  const addStep = (kind: NodeKind) => {
    const anchor = flow.nodes.find((n) => n.id === selected);
    const id = `${kind}-${crypto.randomUUID().slice(0, 8)}`;
    const lowest = Math.max(0, ...flow.nodes.map((n) => n.position.y));
    const step: FlowNode = {
      id, kind, title: "", instructions: "", forEach: false, webSearch: false, retries: 0,
      position: anchor ? { x: anchor.position.x + 290, y: anchor.position.y + 70 } : { x: 0, y: lowest + 140 },
      ...NEW_STEP[kind],
    };
    // Si hay un paso seleccionado, el nuevo va después de él.
    const link = anchor && kind !== "trigger" ? [{ from: anchor.id, to: id }] : [];
    edit({ ...flow, nodes: [...flow.nodes, step], edges: [...flow.edges, ...link] });
    setSelected(id);
    refit();
  };

  const plan = async () => {
    setNotice(null);
    setPlanning(true);
    try {
      edit(live ? await requestPlan(description, code) : planWithRules(description));
      setSelected(null);
      refit();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo crear el grafo.");
    } finally {
      setPlanning(false);
    }
  };

  const start = async (resume?: Record<string, NodeOutput>) => {
    if (problems.length) {
      setNotice(problems.map((p) => p.message).join(" "));
      setSelected(problems[0]!.nodeIds[0] ?? null);
      return;
    }
    setNotice(null);
    setSelected(null);
    const controller = new AbortController();
    abort.current = controller;
    setRun({ ...IDLE, phase: "running", startedAt: Date.now() });
    refit();
    const result = await runFlow(flow, {
      runAgent: live ? createLiveAgent(code) : createDemoAgent({ flaky }),
      signal: controller.signal,
      resume,
      onEvent: (event) => setRun((r) => applyEvent(r, event)),
      approve: (node, context, signal) =>
        new Promise<boolean>((resolve) => {
          const decide = (ok: boolean) => {
            setApprovals((list) => list.filter((a) => a.node.id !== node.id));
            resolve(ok);
          };
          signal.addEventListener("abort", () => decide(false), { once: true });
          setApprovals((list) => [...list, { node, context, decide }]);
        }),
    });
    setRun((r) => ({ ...r, phase: result.status, endedAt: Date.now() }));
  };

  const exportFlow = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(flow, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "flujo.json";
    link.click();
    URL.revokeObjectURL(url);
  };

  const importFlow = async (file: File) => {
    try {
      const next = flowSchema.parse(JSON.parse(await file.text()));
      const blocking = validateFlow(next).find((p) => p.nodeIds.length === 0 || /círculo|repetida|dos pasos/.test(p.message));
      if (blocking) throw new Error(blocking.message);
      edit(next);
      refit();
    } catch (error) {
      const detail = error instanceof Error && error.name !== "ZodError" && !(error instanceof SyntaxError) ? ` ${error.message}` : "";
      setNotice(`Ese archivo no contiene un flujo válido.${detail}`);
    }
  };

  const undo = () => {
    const previous = history.at(-1);
    if (!previous) return;
    setHistory(history.slice(0, -1));
    setFlow(previous);
    setRun(IDLE);
    setSelected(null);
  };

  const step = flow.nodes.find((n) => n.id === selected);
  const deliveries = flow.nodes.filter((n) => n.kind === "output" && run.outputs[n.id]);

  return (
    <main className="studio" data-ran={run.phase !== "idle"}>
      <header className="masthead">
        <h1>Flujos</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void plan();
          }}
        >
          <label htmlFor="description">Describe el proceso</label>
          <textarea
            id="description"
            rows={2}
            maxLength={4000}
            value={description}
            disabled={running}
            onChange={(e) => setDescription(e.target.value)}
          />
          <button className="primary" disabled={running || planning || !description.trim()}>
            {planning ? "Creando…" : "Crear grafo"}
          </button>
        </form>
        <div className="examples">
          <span>Ejemplos:</span>
          {EXAMPLES.map((example) => (
            <button key={example.label} type="button" disabled={running} onClick={() => setDescription(example.text)}>
              {example.label}
            </button>
          ))}
        </div>
      </header>

      <div className="mode">
        {live ? (
          <p>
            <strong>Modo real.</strong> Los agentes usan Claude y cada ejecución consume saldo.
          </p>
        ) : (
          <p>
            <strong>Modo demo.</strong> El grafo se crea con reglas y los agentes son simulados: no se llama a ningún modelo.
          </p>
        )}
        {!live && (
          <label className="check">
            <input type="checkbox" checked={flaky} disabled={running} onChange={(e) => setFlaky(e.target.checked)} />
            Simular fallos
          </label>
        )}
        {liveAvailable && (
          <>
            <label className="check">
              <input type="checkbox" checked={live} disabled={running} onChange={(e) => setLive(e.target.checked)} />
              Usar Claude
            </label>
            {live && (
              <input
                type="password"
                aria-label="Código de acceso"
                placeholder="Código de acceso"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            )}
          </>
        )}
      </div>

      {notice && (
        <p className="notice" role="alert">
          {notice}
          <button type="button" onClick={() => setNotice(null)}>Cerrar</button>
        </p>
      )}

      <section className="canvas" aria-label="Grafo del flujo">
        <div className="toolbar">
          {running ? (
            <button type="button" className="danger" onClick={() => abort.current?.abort(new Error("Detenido"))}>Detener</button>
          ) : (
            <button type="button" className="primary" onClick={() => void start()}>Ejecutar</button>
          )}
          {run.phase === "incomplete" && (
            <button type="button" onClick={() => void start(run.outputs)}>Reintentar lo que faltó</button>
          )}
          <select
            aria-label="Añadir paso"
            value=""
            disabled={running || flow.nodes.length >= LIMITS.nodes}
            onChange={(e) => addStep(e.target.value as NodeKind)}
          >
            <option value="" disabled>Añadir paso</option>
            {NODE_KINDS.map((kind) => <option key={kind} value={kind}>{KIND_LABEL[kind]}</option>)}
          </select>
          <button type="button" disabled={running} onClick={() => { edit(layoutFlow(flow)); refit(); }}>Ordenar</button>
          <button type="button" disabled={running || !history.length} onClick={undo}>Deshacer</button>
          <button type="button" onClick={exportFlow}>Exportar</button>
          <button type="button" disabled={running} onClick={() => fileInput.current?.click()}>Importar</button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importFlow(file);
            }}
          />
          <output data-phase={run.phase}>
            {PHASE_LABEL[run.phase]}
            {run.retries > 0 && ` · ${run.retries} ${run.retries === 1 ? "reintento" : "reintentos"}`}
          </output>
        </div>
        <div className="graph" ref={graph}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            fitViewOptions={{ padding: 32, maxZoom: 1 }}
            minZoom={0.2}
            nodesDraggable={!running}
            nodesConnectable={!running}
            deleteKeyCode={running ? null : ["Backspace", "Delete"]}
            onNodesChange={(changes) => {
              setNodes((current) => changes.applyTo(current));
              const chosen = changes.getByType("select").find((c) => c.selected);
              if (chosen) setSelected(chosen.id);
            }}
            onEdgesChange={(changes) => {
              for (const c of changes.getByType("select")) setSelectedEdge((id) => (c.selected ? c.id : id === c.id ? null : id));
            }}
            onNodeClick={(_, node) => setSelected(node.id)}
            onPaneClick={() => setSelected(null)}
            onNodeDragStop={(_, __, moved) => {
              const shown = new Map(flow.nodes.map((n) => [n.id, toScreen(n.position, vertical)]));
              const changed = moved.filter((n) => shown.get(n.id)?.x !== n.position.x || shown.get(n.id)?.y !== n.position.y);
              if (!changed.length) return;
              const at = new Map(changed.map((n) => [n.id, fromScreen(n.position, vertical)]));
              // Mover un paso no cambia el flujo, así que conserva la ejecución.
              setHistory((h) => [...h.slice(-49), flow]);
              setFlow({ ...flow, nodes: flow.nodes.map((n) => ({ ...n, position: at.get(n.id) ?? n.position })) });
            }}
            onBeforeDelete={async ({ nodes: gone, edges: cut }) => {
              if (gone.length) removeSteps(gone.map((n) => n.id));
              else if (cut.length) disconnect(cut.map((e) => ({ from: e.source, to: e.target })));
              return false;
            }}
            onConnect={({ source, target }) => connect(source, target)}
          >
            <Background gap={24} size={1.2} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </section>

      <aside className="panel">
        {approvals.map(({ node, context, decide }) => (
          <section className="approval" key={node.id} aria-label="Aprobación pendiente">
            <h2>{node.title}</h2>
            {node.instructions && <p>{node.instructions}</p>}
            {context.map((c) => (
              <div key={c.title}>
                <h3>{c.title}</h3>
                <pre>{c.text}</pre>
              </div>
            ))}
            <div className="actions">
              <button type="button" className="primary" onClick={() => decide(true)}>Aprobar y seguir</button>
              <button type="button" className="danger" onClick={() => decide(false)}>Rechazar</button>
            </div>
          </section>
        ))}
        {step ? (
          <Inspector
            key={step.id}
            flow={flow}
            node={step}
            run={run}
            locked={running}
            onChange={(patch) => edit({ ...flow, nodes: flow.nodes.map((n) => (n.id === step.id ? { ...n, ...patch } : n)) })}
            onConnect={connect}
            onDisconnect={(from, to) => disconnect([{ from, to }])}
            onDelete={() => removeSteps([step.id])}
          />
        ) : deliveries.length ? (
          deliveries.map((n) => (
            <section key={n.id} className="result">
              <h2>{n.title}</h2>
              <pre>{run.outputs[n.id]!.text}</pre>
            </section>
          ))
        ) : (
          approvals.length === 0 && (
            <section>
              <h2>{flow.name}</h2>
              {flow.schedule && (
                <p>
                  {flow.schedule.label} <code>{flow.schedule.cron}</code>
                </p>
              )}
              <p className="hint">
                Elige un paso para editarlo. Arrastra de un borde a otro para conectar dos pasos, y usa Supr para borrar.
              </p>
              {flow.schedule && (
                <p className="hint">
                  Esta página ejecuta el flujo cuando pulsas Ejecutar. Para que corra según su horario, expórtalo y prográmalo con el comando que explica el README.
                </p>
              )}
            </section>
          )
        )}
      </aside>

      {run.phase !== "idle" && <Timeline flow={flow} run={run} onSelect={setSelected} />}
    </main>
  );
}
