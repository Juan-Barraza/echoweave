import { test, expect, type Page } from "@playwright/test";
const id = "79b66a33-dc88-4655-80d3-657440acd041";
const capsule = "/capsules/" + id;

test.use({ viewport: { width: 360, height: 780 } });
async function setup(page: Page, signed = true, user = { id: "me", name: "Ana" }) {
  const state = {
    signed,
    posts: 0,
    submitted: 2,
    closed: false,
    polls: 0,
    failed: false,
    revoked: false,
    items: [] as Record<string, unknown>[],
  };
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.split("/").pop();
    const data = req.postDataJSON();
    const ok = (json: unknown) => route.fulfill({ json });
    switch (path) {
      case "session":
        return state.signed ? ok({ user }) : route.fulfill({ status: 401 });
      case "register":
      case "login":
        state.signed = true;
        return ok({ user });
      case "logout":
        state.signed = false;
        return route.fulfill({ status: 204 });
      case "capsules":
        return req.method() === "GET" ? ok({ items: [] }) : ok({ id, version: 1, status: "DRAFT" });
      case "mine":
        return ok({ items: state.items });
      case "questions":
        expect(Object.keys(data)).toEqual(["text"]);
        return ok({ question: "¿Qué sonido había?" });
      case "contributions": {
        state.posts++;
        if (state.failed) {
          state.failed = false;
          return route.abort();
        }
        const receipt = { id: "one", version: 1 };
        state.items.push({
          ...receipt,
          text: data.text,
          kind: data.kind,
          shareOnOpen: data.shareOnOpen,
        });
        return ok(receipt);
      }
      case "one":
        if (req.method() === "DELETE") {
          state.items = [];
          return route.fulfill({ status: 204 });
        }
        Object.assign(state.items[0], data, { version: 2 });
        return ok({ id: "one", version: 2 });
      case "invites":
        return ok({
          inviteUrl: "https://example.org/invite#token=test",
          expiresAt: "2027-01-01T00:00:00Z",
        });
      case "accept":
        return state.revoked || (data.token !== "test" && data.token !== "second")
          ? route.fulfill({ status: 410 })
          : ok({ capsuleId: id, role: "MEMBER" });
      case "progress":
        state.polls++;
        return ok({
          id,
          version: 2,
          title: "Viaje",
          prompt: "¿Dónde?",
          memberCount: 2,
          submittedCount: state.submitted,
          status: state.closed ? "OPENED" : "COLLECTING",
          canOpen: !state.closed,
        });
      case "open":
        state.closed = true;
        return ok({ status: "PROCESSING", version: 3 });
      case "uploads":
        return ok({
          uploadId: "file",
          putUrl: "https://files.example.org/object",
          contentType: data.mime,
          expiresAt: "2027-01-01T00:00:00Z",
        });
      case "complete":
        return ok({ jobId: "job" });
      case "job":
        return ok({ state: state.failed ? "FAILED" : "READY" });
      default:
        return route.fulfill({ status: 404 });
    }
  });
  page.on("dialog", (dialog) => dialog.accept());
  return state;
}
test("draft, login, double click, reload, edit, withdraw and logout", async ({ page }) => {
  const state = await setup(page, false);
  // Compile both routes before Webpack can reload the draft during navigation.
  await page.request.get("/capsules/new");
  await page.request.get(capsule + "/contribute");
  const ready = page.waitForResponse("**/api/auth/session");
  await page.goto("/");
  await ready;
  await page.getByText("Crear un recuerdo").click();
  await page.getByLabel("Título").fill("Viaje");
  await page.getByLabel("Pregunta para").fill("¿Dónde?");
  await page.getByLabel("Tu borrador").fill("En el mar");
  await page.getByText("Guardar en la nube").click();
  await page.getByLabel("Correo").fill("ana@example.org");
  await page.getByLabel("Contraseña").fill("password");
  await page.getByText("Entrar").click();
  await expect(page.getByText("Cerrar sesión")).toBeVisible();
  await page.getByText("Guardar en la nube").click();
  await expect(page).toHaveURL(capsule + "/contribute", { timeout: 15000 });
  await expect(page.getByLabel("Tu relato")).toHaveValue("En el mar");
  await page.getByText("Enviar aporte").dblclick();
  await expect(page.getByText("Aporte guardado.")).toBeVisible();
  expect(state.posts).toBe(1);
  await page.reload();
  await expect(page.getByText("En el mar")).toBeVisible();
  await page.getByText("Editar").click();
  await page.getByRole("checkbox").check();
  await page.getByText("Guardar cambios").click();
  await expect(page.getByText("Compartido al abrir")).toBeVisible();
  await page.getByText("Retirar").click();
  await expect(page.locator("article")).toHaveCount(0);
  await page.getByText("Cerrar sesión").click();
  await expect(page.getByText("Iniciar sesión")).toBeVisible();
});
test("revoked invitation, explicit acceptance, question and network retry", async ({ page }) => {
  const state = await setup(page);
  state.revoked = true;
  await page.goto("/invite#token=test");
  await page.getByText("Aceptar invitación").click();
  await expect(page.locator("main").getByRole("alert")).toContainText("ya no está disponible");
  expect(page.url()).not.toContain("#");
  state.revoked = false;
  await page.goto("/invite?second#token=second");
  await page.getByText("Aceptar invitación").click();
  await page.getByLabel("Tu relato").fill("El mar");
  await page.getByText("Sugerir una pregunta").click();
  await page.getByText("Omitir").click();
  state.failed = true;
  await page.getByText("Enviar aporte").click();
  await expect(page.locator("main").getByRole("alert")).toContainText("conexión");
  await expect(page.getByLabel("Tu relato")).toHaveValue("El mar");
  await page.getByText("Enviar aporte").click();
  await expect(page.getByText("Aporte guardado.")).toBeVisible();
});
test("blocked microphone, huge file and PUT retry preserve caption", async ({ page }) => {
  await setup(page);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("Blocked", "NotAllowedError");
    };
  });
  await page.goto(capsule + "/contribute");
  await page.getByLabel("Tu relato").fill("Mi playa");
  await page.getByText("Grabar voz").click();
  await expect(page.getByRole("status")).toContainText("Micrófono");
  const photo = page.locator("input[type=file]");
  await photo.setInputFiles({
    name: "x.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(5000001),
  });
  await expect(page.getByRole("status")).toContainText("5 MB");
  let count = 0;
  await page.route("https://files.example.org/object", (route) =>
    route.fulfill({ status: ++count === 1 ? 500 : 200 }),
  );
  await photo.setInputFiles({
    name: "x.png",
    mimeType: "image/png",
    buffer: await page.screenshot(),
  });
  await page.getByText("Subir o reintentar").click();
  await expect(page.getByRole("status")).toContainText("Subida fallida");
  await page.getByText("Subir o reintentar").click();
  await expect(page.getByLabel("Pie de foto")).toHaveValue("Mi playa");
  await page.getByText("Enviar aporte").click();
  await expect(page.getByText("Aporte guardado.")).toBeVisible();
});
test("record WAV, failed processing, manual review", async ({ page }) => {
  const state = await setup(page);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const oscillator = audio.createOscillator();
      const target = audio.createMediaStreamDestination();
      oscillator.connect(target);
      oscillator.start();
      return target.stream;
    };
  });
  await page.route("https://files.example.org/object", (route) => {
    expect(route.request().postDataBuffer()?.toString("ascii", 0, 4)).toBe("RIFF");
    return route.fulfill({ status: 200 });
  });
  await page.goto(capsule + "/contribute");
  await page.getByLabel("Tu relato").fill("Olas");
  await page.getByText("Grabar voz").click();
  await page.waitForTimeout(600);
  await page.getByText("Detener").click();
  await expect(page.locator("audio")).toBeVisible();
  state.failed = true;
  await page.getByText("Subir o reintentar").click();
  await expect(page.getByRole("status")).toContainText("Procesamiento fallido");
  state.failed = false;
  await page.getByText("Subir o reintentar").click();
  await expect(page.getByRole("status")).toContainText("Sin transcripción");
  await expect(page.getByLabel("Transcripción revisada")).toHaveValue("Olas");
  await page.getByText("Descartar archivo").click();
  await expect(page.getByLabel("Tu relato")).toHaveValue("Olas");
});
test("invite, confirm opening, redirect and stop polling", async ({ page }) => {
  const state = await setup(page);
  await page.goto(capsule + "/waiting");
  await expect(page.getByText("2 de 2 personas han aportado")).toBeVisible();
  await page.getByText("Invitar").click();
  await expect(page.getByLabel("Enlace")).toHaveValue(/invite#token/);
  await page.getByText("Abrir cápsula").click();
  await expect(page).toHaveURL(capsule + "/reveal", { timeout: 12000 });
  const count = state.polls;
  await page.waitForTimeout(5200);
  expect(state.polls).toBe(count);
});
test("register by keyboard and pause progress while hidden", async ({ page }) => {
  const state = await setup(page, false);
  await page.goto(capsule + "/waiting");
  await page.getByText("Crear cuenta").click();
  await page.getByLabel("Nombre").fill("Ana");
  await page.getByLabel("Correo").fill("ana@example.org");
  await page.getByLabel("Contraseña").fill("password");
  await page.getByLabel("Contraseña").press("Enter");
  await expect(page.getByText("Viaje")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const hidden = (value: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);
  await hidden(true);
  const count = state.polls;
  await page.waitForTimeout(5200);
  expect(state.polls).toBe(count);
  await hidden(false);
  await expect.poll(() => state.polls).toBe(count + 1);
});
test("two isolated sessions exchange an invite and only progress is shared", async ({
  page,
  browser,
  baseURL,
}) => {
  const host = await setup(page);
  host.submitted = 1;
  const guest = await browser.newPage({ baseURL, viewport: { width: 360, height: 780 } });
  try {
    const member = await setup(guest, true, { id: "guest", name: "Leo" });
    await page.goto(capsule + "/waiting");
    await expect(page.getByText("1 de 2 personas han aportado")).toBeVisible();
    await page.getByText("Invitar").click();
    const invite = new URL(await page.getByLabel("Enlace").inputValue());
    await guest.goto(invite.pathname + invite.hash);
    await guest.getByText("Aceptar invitación").click();
    await guest.getByLabel("Tu relato").fill("Relato privado de prueba");
    await guest.getByText("Enviar aporte").click();
    await expect(guest.getByText("Aporte guardado.")).toBeVisible();
    host.submitted += member.items.length;
    await expect(page.getByText("2 de 2 personas han aportado")).toBeVisible({ timeout: 9000 });
    expect(await page.content()).not.toContain("Relato privado de prueba");
  } finally {
    await guest.close();
  }
});
