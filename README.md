# Flujos: from a sentence to a graph of agents

You describe a process in Spanish, for example "cada lunes junta mis pendientes, investiga cada uno y mándame un resumen" (every Monday gather my to-dos, research each one and send me a summary), and the app turns it into a DAG (directed acyclic graph). Each node is a step and the arrows mark what depends on what. You can correct the graph by hand and run it.

Demo: <https://flujos-dag.vercel.app>

![A running flow, waiting for an approval](docs/captura.png)

## What it does

- Creates the graph from the text, with its schedule if you mention one.
- Lets you add, delete, move and connect steps. It does not allow cycles.
- Runs steps that don't depend on each other at the same time, with a maximum of four simultaneous agents.
- Retries failed steps, waiting longer each time. If an agent is working through a list, it repeats only the item that failed.
- Stops at approval nodes until a person decides. A rejection stops that branch; the others continue.
- Lets you resume an incomplete run without repeating what already finished.
- Draws a timeline with every attempt.

## Demo mode and real mode

| | Demo (default) | Real |
|---|---|---|
| Creating the graph | Rules written for Spanish | Claude |
| Agents | Simulated: they take a moment and return a text marked `[Simulado]` | Claude, with web search if the step asks for it |
| Cost | None | Uses credit from your Anthropic account |

The engine is the same in both modes: the ordering, parallelism, retries and approvals are real in the demo too.

Real mode is turned on with two environment variables on the server:

| Variable | What it is for |
|---|---|
| `ANTHROPIC_API_KEY` | API key. Only the server uses it; it never reaches the browser. |
| `APP_ACCESS_CODE` | Code the page asks for in order to use Claude. Without it, real mode stays off, so a visitor can't spend your credit. |

> Real mode is tested with fake API responses. It has not yet been tested with a real key.

The model is `claude-opus-5-6` and can be changed in `lib/server/claude.ts`. This model requires the organization to accept 30-day data retention. If it refuses a request, the API repeats it with another allowed model (`fallbacks: "default"`).

## Use it on your computer

You need Node 22 or later.

```bash
npm install
npm run dev
```

Open <http://localhost:3000>. For real mode, copy `.env.example` to `.env.local` and fill in both variables.

## Run it on a schedule

The page runs a flow when you press Ejecutar (run); it does not schedule it. To have it run on its own, export it from the page and use the command:

```bash
npm run flow -- examples/pendientes-del-lunes.json --demo              # simulated agents
npm run flow -- examples/pendientes-del-lunes.json --out resumen.md    # with Claude
```

With Claude you need `ANTHROPIC_API_KEY`. In a terminal, the command asks at each approval. Without a terminal it rejects it, unless you use `--yes`. It exits with code 1 if any step was not completed.

The file's `schedule.cron` field has the expression for your scheduler. In GitHub Actions, for example, cron uses UTC by default:

```yaml
on:
  schedule:
    - cron: "0 15 * * 1" # Mondays at 9:00 in Mexico City
```

## Limits

- Delivery steps show the result. They do not send emails or post to other services.
- Data steps contain the text you paste, one item per line. They do not read your email or your tasks. When the graph is created they hold sample data.
- The run lives in the tab: if you close it, it stops. The graph itself is saved in the browser.
- The demo's rules understand common verbs in the imperative. They can get complex sentences wrong, and the graph is corrected by hand.
- Up to 40 steps per flow and 25 items per list.

## How it is built

```
lib/graph      flow schema, validation, cycles and layout
lib/engine     execution engine, simulated agent and real agent
lib/planner    text to graph with rules, and schedules
lib/server     calls to Claude and access control
components     interface (React Flow)
app/api        server routes
cli            running from the terminal
```

The engine (`lib/engine/run.ts`) does not depend on the interface or on a model: it receives one function that runs an agent and another that asks for approval. That is why the page, the command and the tests share it.

## Tests

```bash
npm run typecheck
npm test                                # engine, graph, rules and server
npx playwright install chromium         # first time only
npm run test:e2e                        # browser, on desktop and mobile
```

## Deploy to Vercel

Import the repository into Vercel. It detects Next.js and needs no configuration. Without environment variables it stays in demo mode. Every change to `main` deploys automatically.
