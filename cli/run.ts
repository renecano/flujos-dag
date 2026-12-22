/** Ejecuta un flujo exportado desde la terminal, un cron o GitHub Actions. */
import { readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { createDemoAgent } from "../lib/engine/demo-agent";
import { runFlow } from "../lib/engine/run";
import { validateFlow } from "../lib/graph/dag";
import { flowSchema } from "../lib/graph/schema";
import { runAgentWithClaude } from "../lib/server/claude";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    demo: { type: "boolean", default: false },
    yes: { type: "boolean", default: false },
    out: { type: "string" },
  },
});

const file = positionals[0];
if (!file) {
  console.error("Uso: npm run flow -- flujo.json [--demo] [--yes] [--out resultado.md]");
  process.exit(2);
}

const flow = flowSchema.parse(JSON.parse(await readFile(file, "utf8")));
const problems = validateFlow(flow);
if (problems.length) {
  for (const p of problems) console.error(`✗ ${p.message}`);
  process.exit(2);
}

const title = new Map(flow.nodes.map((n) => [n.id, n.title]));
const demoAgent = createDemoAgent({ speed: 0.3 });
const client = values.demo ? null : new Anthropic({ maxRetries: 0 });

const result = await runFlow(flow, {
  runAgent: client
    ? ({ node, context, item }) =>
        runAgentWithClaude({ title: node.title, instructions: node.instructions, webSearch: node.webSearch, context, item }, client)
    : demoAgent,
  async approve(node, context) {
    if (values.yes) return true;
    if (!process.stdin.isTTY) {
      console.error(`«${node.title}» necesita aprobación. Usa --yes para aprobar sin preguntar.`);
      return false;
    }
    console.log(`\n${context.map((c) => c.text).join("\n\n")}\n`);
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await prompt.question(`${node.title}: ${node.instructions}\n¿Apruebas? (s/n) `);
    prompt.close();
    return /^s/i.test(answer.trim());
  },
  onEvent(event) {
    if (event.type === "status") console.error(`${event.status.padEnd(8)} ${title.get(event.nodeId)}${event.error ? `: ${event.error}` : ""}`);
    if (event.type === "retry") console.error(`reintento ${title.get(event.nodeId)}: ${event.error}`);
  },
});

const text = flow.nodes
  .filter((n) => n.kind === "output" && result.outputs[n.id])
  .map((n) => `# ${n.title}\n\n${result.outputs[n.id]!.text}`)
  .join("\n\n");
if (values.out) await writeFile(values.out, `${text}\n`);
else console.log(text);
process.exitCode = result.status === "done" ? 0 : 1;
