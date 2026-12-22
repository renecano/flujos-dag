import type { NodeOutput, NodeStatus, RunEvent } from "./engine/run";

export type Bar = { item?: number; attempt: number; start: number; end?: number; ok?: boolean; error?: string };

export type RunState = {
  phase: "idle" | "running" | "done" | "incomplete" | "cancelled";
  startedAt: number;
  endedAt?: number;
  statuses: Record<string, NodeStatus>;
  outputs: Record<string, NodeOutput>;
  errors: Record<string, string>;
  /** Intentos de cada paso, para dibujar la línea de tiempo. */
  bars: Record<string, Bar[]>;
  retries: number;
};

export const IDLE: RunState = { phase: "idle", startedAt: 0, statuses: {}, outputs: {}, errors: {}, bars: {}, retries: 0 };

export function applyEvent(state: RunState, event: RunEvent): RunState {
  const { nodeId } = event;
  const bars = state.bars[nodeId] ?? [];
  const setBars = (next: Bar[]): RunState => ({ ...state, bars: { ...state.bars, [nodeId]: next } });

  switch (event.type) {
    case "status": {
      const next = { ...state, statuses: { ...state.statuses, [nodeId]: event.status } };
      if (event.error) next.errors = { ...state.errors, [nodeId]: event.error };
      if (event.status === "waiting") next.bars = { ...state.bars, [nodeId]: [{ attempt: 1, start: event.at }] };
      else if (bars.some((b) => b.end === undefined)) {
        next.bars = {
          ...state.bars,
          [nodeId]: bars.map((b) => (b.end === undefined ? { ...b, end: event.at, ok: event.status === "done" } : b)),
        };
      }
      return next;
    }
    case "output":
      return { ...state, outputs: { ...state.outputs, [nodeId]: event.output } };
    case "retry":
      return { ...state, retries: state.retries + 1 };
    case "attempt":
      if (event.phase === "start") return setBars([...bars, { item: event.item, attempt: event.attempt, start: event.at }]);
      return setBars(
        bars.map((b) =>
          b.item === event.item && b.attempt === event.attempt && b.end === undefined
            ? { ...b, end: event.at, ok: event.phase === "ok", error: event.error }
            : b,
        ),
      );
  }
}
