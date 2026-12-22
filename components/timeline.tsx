"use client";

import { useEffect, useState } from "react";
import type { Flow } from "@/lib/graph/schema";
import type { Bar, RunState } from "@/lib/run-state";

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function Timeline({ flow, run, onSelect }: { flow: Flow; run: RunState; onSelect: (id: string) => void }) {
  const [now, setNow] = useState(run.startedAt);
  const running = run.phase === "running";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [running]);

  const end = run.endedAt ?? Math.max(now, run.startedAt);
  const total = Math.max(end - run.startedAt, 1000);
  const rows = flow.nodes.flatMap((node) => {
    const bars = run.bars[node.id] ?? [];
    const groups = new Map<number | undefined, Bar[]>();
    for (const bar of bars) groups.set(bar.item, [...(groups.get(bar.item) ?? []), bar]);
    return [...groups]
      .sort(([a], [b]) => (a ?? 0) - (b ?? 0))
      .map(([item, list]) => ({ node, item, bars: list }));
  });

  return (
    <section className="timeline" aria-label="Línea de tiempo de la ejecución">
      <header>
        <h2>Línea de tiempo</h2>
        <span className="mono">{seconds(end - run.startedAt)}</span>
      </header>
      {rows.length === 0 && <p className="hint">Los pasos aparecen aquí cuando empiezan.</p>}
      <ol>
        {rows.map(({ node, item, bars }) => (
          <li key={`${node.id}-${item}`}>
            <button type="button" onClick={() => onSelect(node.id)}>
              {node.title}
              {item !== undefined && <span className="mono"> {item + 1}</span>}
            </button>
            <div className="track">
              {bars.map((bar) => {
                const stop = bar.end ?? end;
                const state = bar.end === undefined ? (node.kind === "approval" ? "waiting" : "running") : bar.ok ? "done" : "failed";
                const label = `Intento ${bar.attempt}: ${seconds(stop - bar.start)}${bar.error ? `. ${bar.error}` : ""}`;
                return (
                  <span
                    key={bar.attempt}
                    className="bar"
                    data-status={state}
                    title={label}
                    style={{
                      left: `${((bar.start - run.startedAt) / total) * 100}%`,
                      width: `${(Math.max(stop - bar.start, 0) / total) * 100}%`,
                    }}
                  />
                );
              })}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
