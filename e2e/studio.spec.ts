import { expect, test } from "@playwright/test";

const REPORT = "Busca noticias del sector y busca precios de la competencia. Luego redacta un informe, pídeme aprobación y publícalo en el blog";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".step").first()).toBeVisible();
});

test("crea, ejecuta, aprueba y entrega", async ({ page }) => {
  await page.getByLabel("Describe el proceso").fill(REPORT);
  await page.getByRole("button", { name: "Crear grafo" }).click();
  await expect(page.locator(".step")).toHaveCount(6);

  await page.getByRole("button", { name: "Ejecutar", exact: true }).click();
  const approval = page.getByRole("region", { name: "Aprobación pendiente" });
  await expect(approval).toBeVisible({ timeout: 20_000 });
  await expect(approval).toContainText("[Simulado]");
  await expect(page.locator('.step[data-kind="output"][data-status="done"]')).toHaveCount(0);

  await approval.getByRole("button", { name: "Aprobar y seguir" }).click();
  await expect(page.locator("output")).toContainText("Terminado");
  await expect(page.locator("output")).toContainText("2 reintentos");
  await expect(page.locator(".panel")).toContainText("[Simulado]");
});

test("rechazar omite la entrega y permite retomar", async ({ page }) => {
  await page.getByLabel("Describe el proceso").fill("Redacta un correo, pídeme aprobación y envíalo");
  await page.getByRole("button", { name: "Crear grafo" }).click();
  await page.getByRole("button", { name: "Ejecutar", exact: true }).click();
  await page.getByRole("button", { name: "Rechazar" }).click({ timeout: 20_000 });
  await expect(page.locator('.step[data-kind="output"]')).toHaveAttribute("data-status", "skipped");

  await page.getByRole("button", { name: "Reintentar lo que faltó" }).click();
  await expect(page.locator('.step[data-kind="agent"]')).toHaveAttribute("data-status", "done");
  await page.getByRole("button", { name: "Aprobar y seguir" }).click();
  await expect(page.locator("output")).toContainText("Terminado");
});

test("edita a mano, impide ciclos, deshace y conserva al recargar", async ({ page }) => {
  await page.locator('.step[data-kind="input"]').click();
  await page.getByLabel("Nombre").fill("Mis tareas");
  await expect(page.locator('.step[data-kind="input"]')).toContainText("Mis tareas");
  // El siguiente paso depende de este, así que marcarlo como dependencia formaría un ciclo.
  await expect(page.getByRole("checkbox", { name: "Investiga cada uno" })).toBeDisabled();

  await page.getByLabel("Añadir paso").selectOption("agent");
  await expect(page.locator(".step")).toHaveCount(6);
  await page.getByRole("button", { name: "Ejecutar", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "faltan instrucciones" })).toBeVisible();

  await page.getByRole("button", { name: "Deshacer" }).click();
  await expect(page.locator(".step")).toHaveCount(5);
  await page.reload();
  await expect(page.locator('.step[data-kind="input"]')).toContainText("Mis tareas");
});

test("borra una flecha con el teclado y un paso con su botón", async ({ page, isMobile }) => {
  test.skip(isMobile, "Usa teclado");
  await page.locator(".react-flow__edge").first().focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Delete");
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);
  await page.locator('.step[data-kind="output"]').click();
  await page.getByRole("button", { name: "Eliminar paso" }).click();
  await expect(page.locator(".step")).toHaveCount(4);
});

test("conecta dos pasos arrastrando", async ({ page, isMobile }) => {
  test.skip(isMobile, "En móvil se conecta desde el panel");
  await page.locator('.react-flow__node:has([data-kind="input"]) .source').hover();
  await page.mouse.down();
  await page.locator('.react-flow__node:has([data-kind="output"]) .target').hover();
  await page.mouse.up();
  await expect(page.locator(".react-flow__edge")).toHaveCount(5);
});

test("detener cancela la ejecución", async ({ page }) => {
  await page.getByRole("button", { name: "Ejecutar", exact: true }).click();
  await page.getByRole("button", { name: "Detener" }).click();
  await expect(page.locator("output")).toContainText("Detenido");
});

test("importa lo que exporta y rechaza archivos ajenos", async ({ page }) => {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Exportar" }).click(),
  ]);
  const path = await download.path();
  await page.locator('input[type="file"]').setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(page.getByRole("alert").filter({ hasText: "no contiene un flujo válido" })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles(path);
  await expect(page.locator(".step")).toHaveCount(5);
});

test("la página no se desborda a lo ancho", async ({ page }) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("el modo real está cerrado sin configuración", async ({ request }) => {
  expect(await (await request.get("/api/status")).json()).toEqual({ live: false });
  expect((await request.post("/api/plan", { data: { description: "junta algo" } })).status()).toBe(503);
  expect((await request.post("/api/node", { data: {} })).status()).toBe(503);
});

for (const width of [390, 900, 1211]) {
  test(`el grafo cabe completo si la ventana pasa a ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 908 });
    await page.reload();
    await expect(page.locator(".step")).toHaveCount(5);
    await page.waitForTimeout(500);
    await page.setViewportSize({ width, height: 908 });
    await expect(async () => {
      const graph = (await page.locator(".graph").boundingBox())!;
      const steps = await page.locator(".step").all();
      expect(steps).toHaveLength(5);
      for (const step of steps) {
        const box = (await step.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(graph.x);
        expect(box.x + box.width).toBeLessThanOrEqual(graph.x + graph.width);
        expect(box.y + box.height).toBeLessThanOrEqual(graph.y + graph.height);
      }
    }).toPass({ timeout: 4000 });
  });
}

test("la línea de tiempo no se encima con el grafo", async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1024, height: 768 });
  await page.getByRole("button", { name: "Ejecutar", exact: true }).click();
  const timeline = (await page.locator(".timeline").boundingBox())!;
  const graph = (await page.locator(".graph").boundingBox())!;
  expect(graph.y + graph.height).toBeLessThanOrEqual(timeline.y + 1);
});
