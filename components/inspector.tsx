"use client";

import { parentsOf, wouldCreateCycle } from "@/lib/graph/dag";
import { KIND_LABEL, LIMITS, type Flow, type FlowNode, type NodeKind } from "@/lib/graph/schema";
import type { RunState } from "@/lib/run-state";
import { STATUS_LABEL } from "./flow-node";

const INSTRUCTIONS: Partial<Record<NodeKind, { label: string; hint: string }>> = {
  input: { label: "Datos", hint: "Un elemento por línea." },
  agent: { label: "Instrucciones", hint: "El agente solo ve esto y lo que producen los pasos de los que depende." },
  approval: { label: "Qué revisar", hint: "Lo verás junto al resultado que debes aprobar." },
};

export function Inspector({
  flow, node, run, locked, onChange, onConnect, onDisconnect, onDelete,
}: {
  flow: Flow;
  node: FlowNode;
  run: RunState;
  locked: boolean;
  onChange: (patch: Partial<FlowNode>) => void;
  onConnect: (from: string, to: string) => void;
  onDisconnect: (from: string, to: string) => void;
  onDelete: () => void;
}) {
  const parents = parentsOf(flow.edges, node.id);
  const others = flow.nodes.filter((n) => n.id !== node.id);
  const field = INSTRUCTIONS[node.kind];
  const status = run.statuses[node.id];
  const output = run.outputs[node.id];

  return (
    <div className="inspector">
      <h2>{KIND_LABEL[node.kind]}</h2>
      {status && (
        <div className="result">
          <p className="status-line" data-status={status}>{STATUS_LABEL[status]}</p>
          {run.errors[node.id] && <p className="error">{run.errors[node.id]}</p>}
          {output?.text && <pre>{output.text}</pre>}
        </div>
      )}
      <fieldset disabled={locked}>
        <label>
          Nombre
          <input value={node.title} maxLength={120} onChange={(e) => onChange({ title: e.target.value })} />
        </label>
        {field && (
          <label>
            {field.label}
            <textarea
              rows={6}
              maxLength={LIMITS.instructions}
              value={node.instructions}
              onChange={(e) => onChange({ instructions: e.target.value })}
            />
            <small>{field.hint}</small>
          </label>
        )}
        {node.kind === "output" && <p className="hint">La entrega muestra el resultado aquí. No envía correos ni publica en otros servicios.</p>}
        {node.kind === "agent" && (
          <>
            <label className="check">
              <input type="checkbox" checked={node.forEach} onChange={(e) => onChange({ forEach: e.target.checked })} />
              Trabajar cada elemento por separado
            </label>
            <label className="check">
              <input type="checkbox" checked={node.webSearch} onChange={(e) => onChange({ webSearch: e.target.checked })} />
              Buscar en internet
            </label>
            <label>
              Reintentos si falla
              <select value={node.retries} onChange={(e) => onChange({ retries: Number(e.target.value) })}>
                {[0, 1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}
              </select>
            </label>
          </>
        )}
        {node.kind !== "trigger" && others.length > 0 && (
          <div role="group" aria-labelledby="depends">
            <h3 id="depends">Depende de</h3>
            {others.map((other) => {
              const checked = parents.includes(other.id);
              const cycle = !checked && wouldCreateCycle(flow.edges, other.id, node.id);
              return (
                <label className="check" key={other.id} title={cycle ? "Formaría un ciclo" : undefined}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={cycle}
                    onChange={() => (checked ? onDisconnect : onConnect)(other.id, node.id)}
                  />
                  {other.title}
                </label>
              );
            })}
          </div>
        )}
        <button type="button" className="danger" onClick={onDelete}>Eliminar paso</button>
      </fieldset>
    </div>
  );
}
