"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { NodeStatus } from "@/lib/engine/run";
import { KIND_LABEL, type FlowNode } from "@/lib/graph/schema";

export const STATUS_LABEL: Record<NodeStatus, string> = {
  pending: "En espera",
  running: "En curso",
  waiting: "Por aprobar",
  done: "Listo",
  failed: "Falló",
  rejected: "Rechazado",
  skipped: "Omitido",
};

export type StepNode = Node<{ step: FlowNode; status?: NodeStatus; progress?: string; vertical: boolean; invalid: boolean }, "step">;

export function FlowNodeCard({ data, selected }: NodeProps<StepNode>) {
  const { step, status, progress, vertical, invalid } = data;
  const traits = [step.forEach && "uno por elemento", step.webSearch && "busca en internet"].filter(Boolean).join(" · ");
  return (
    <div className="step" data-kind={step.kind} data-status={status} data-selected={selected} data-invalid={invalid}>
      {step.kind !== "trigger" && <Handle type="target" position={vertical ? Position.Top : Position.Left} />}
      <div className="step-top">
        <span>{KIND_LABEL[step.kind]}</span>
        {status && status !== "pending" && <span className="step-status">{progress ?? STATUS_LABEL[status]}</span>}
        {invalid && !status && <span className="step-status">Incompleto</span>}
      </div>
      <strong>{step.title}</strong>
      {traits && <small>{traits}</small>}
      <Handle type="source" position={vertical ? Position.Bottom : Position.Right} />
    </div>
  );
}
