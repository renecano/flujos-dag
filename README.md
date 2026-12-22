# Flujos: de una frase a un grafo de agentes

Describes un proceso en español, por ejemplo «cada lunes junta mis pendientes, investiga cada uno y mándame un resumen», y la aplicación lo convierte en un DAG (grafo dirigido acíclico). Cada nodo es un paso y las flechas marcan qué depende de qué. Puedes corregir el grafo a mano y ejecutarlo.

Demo: <https://flujos-dag-renecanof-gmailcoms-projects.vercel.app>

![Un flujo en ejecución, en espera de una aprobación](docs/captura.png)

## Qué hace

- Crea el grafo a partir del texto, con su horario si lo mencionas.
- Permite añadir, borrar, mover y conectar pasos. No deja formar ciclos.
- Corre a la vez los pasos que no dependen entre sí, con un máximo de cuatro agentes simultáneos.
- Reintenta los pasos que fallan, con esperas cada vez más largas. Si un agente trabaja sobre una lista, repite solo el elemento que falló.
- Se detiene en los nodos de aprobación hasta que una persona decide. Un rechazo detiene esa rama; las demás siguen.
- Permite retomar una ejecución incompleta sin repetir lo que ya terminó.
- Dibuja una línea de tiempo con cada intento.

## Modo demo y modo real

| | Demo (por defecto) | Real |
|---|---|---|
| Crear el grafo | Reglas escritas para español | Claude |
| Agentes | Simulados: tardan un poco y devuelven un texto marcado `[Simulado]` | Claude, con búsqueda web si el paso la pide |
| Costo | Ninguno | Consume saldo de tu cuenta de Anthropic |

El motor es el mismo en los dos modos: el orden, el paralelismo, los reintentos y las aprobaciones son reales también en la demo.

El modo real se activa con dos variables de entorno en el servidor:

| Variable | Para qué sirve |
|---|---|
| `ANTHROPIC_API_KEY` | Clave de la API. Solo la usa el servidor, nunca llega al navegador. |
| `APP_ACCESS_CODE` | Código que pide la página para usar Claude. Sin él, el modo real no se activa, para que un visitante no gaste tu saldo. |

> El modo real tiene pruebas con respuestas falsas de la API. Todavía no se ha probado con una clave verdadera.

El modelo es `claude-opus-5-6` y se cambia en `lib/server/claude.ts`. Este modelo requiere que la organización acepte 30 días de retención de datos. Si rechaza una petición, la API la repite con otro modelo permitido (`fallbacks: "default"`).

## Usarlo en tu computadora

Necesitas Node 22 o posterior.

```bash
npm install
npm run dev
```

Abre <http://localhost:3000>. Para el modo real, copia `.env.example` a `.env.local` y llena las dos variables.

## Ejecutarlo según un horario

La página ejecuta un flujo cuando pulsas Ejecutar; no lo programa. Para que corra solo, expórtalo desde la página y usa el comando:

```bash
npm run flow -- examples/pendientes-del-lunes.json --demo              # agentes simulados
npm run flow -- examples/pendientes-del-lunes.json --out resumen.md    # con Claude
```

Con Claude hace falta `ANTHROPIC_API_KEY`. En una terminal, el comando pregunta en cada aprobación. Sin terminal la rechaza, salvo que uses `--yes`. Termina con código 1 si algún paso no se completó.

El campo `schedule.cron` del archivo trae la expresión para tu programador. En GitHub Actions, por ejemplo, el cron usa UTC de forma predeterminada:

```yaml
on:
  schedule:
    - cron: "0 15 * * 1" # lunes a las 9:00 en Ciudad de México
```

## Límites

- Los pasos de entrega muestran el resultado. No envían correos ni publican en otros servicios.
- Los pasos de datos contienen el texto que tú pegas, un elemento por línea. No leen tu correo ni tus tareas. Al crear el grafo llevan datos de ejemplo.
- La ejecución vive en la pestaña: si la cierras, se detiene. El grafo sí se guarda en el navegador.
- Las reglas de la demo entienden verbos comunes en imperativo. Con frases complejas pueden equivocarse, y el grafo se corrige a mano.
- Hasta 40 pasos por flujo y 25 elementos por lista.

## Cómo está hecho

```
lib/graph      esquema del flujo, validación, ciclos y acomodo
lib/engine     motor de ejecución, agente simulado y agente real
lib/planner    texto a grafo con reglas, y horarios
lib/server     llamadas a Claude y control de acceso
components     interfaz (React Flow)
app/api        rutas del servidor
cli            ejecución desde la terminal
```

El motor (`lib/engine/run.ts`) no depende de la interfaz ni de un modelo: recibe una función que ejecuta un agente y otra que pide aprobación. Por eso lo comparten la página, el comando y las pruebas.

## Pruebas

```bash
npm run typecheck
npm test                                # motor, grafo, reglas y servidor
npx playwright install chromium         # solo la primera vez
npm run test:e2e                        # navegador, en escritorio y móvil
```

## Desplegar en Vercel

Importa el repositorio en Vercel. Detecta Next.js y no necesita configuración. Sin variables de entorno queda en modo demo. Cada cambio en `main` se despliega solo.

Vercel protege los proyectos nuevos y pide iniciar sesión para verlos. Para que la demo sea pública, desactiva Vercel Authentication en Settings → Deployment Protection.
