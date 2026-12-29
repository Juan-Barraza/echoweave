// Run separately from CI, with Amplify local run serving this checkout.
import { chromium } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { check, loopbackOrigin, openStack } from "./local-stack.mjs";

const { run, cleanup, registrationEmail } = openStack();
const { frontend_server: frontend } = JSON.parse(readFileSync("amplify.local.json", "utf8")).local;
check(Number.isInteger(frontend?.port), "Expected the Amplify local frontend");
const origin = `http://localhost:${frontend.port}`;
loopbackOrigin(origin);
const password = () => randomBytes(32).toString("base64url");
const ids = new Set();
const keys = (item) => Object.keys(item).sort().join(",");
const codes = { 400: "INVALID_INPUT", 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 409: "CONFLICT" };

async function api(path, status, { body, cookie, source = origin } = {}) {
  const response = await fetch(`${origin}/api/auth/${path}`, {
    method: path === "session" ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json", ...(source && { origin: source }), ...(cookie && { cookie }),
    },
    body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(30000),
  });
  const label = `${path} HTTP ${response.status}`;
  check(response.status === status, `${label}, expected ${status}`);
  check(response.headers.get("cache-control") === "private, no-store", "Cache policy");
  const id = response.headers.get("x-request-id");
  check(id && !ids.has(id), "Expected a fresh request id");
  ids.add(id);
  const lines = response.headers.getSetCookie();
  const text = await response.text();
  if (status === 204) {
    check(!text && lines.some((line) => line.startsWith(cookie.split("=")[0] + "=;")
      && /max-age=0/i.test(line)), "Expected logout deletion");
    return;
  }
  check(!/token|password|cookie|session_token|stack|apikey/i.test(text)
    && (!body?.password || !text.includes(body.password)), "Private field in response");
  const json = JSON.parse(text);
  if (status >= 400) {
    check(keys(json) === "error" && keys(json.error) === "code,message,requestId"
      && json.error.requestId === id && json.error.code === codes[status], "Invalid error envelope");
    check(!lines.some((line) => !line.includes("=;")), "Unexpected live session");
    return json.error.message;
  }
  check(keys(json) === "user" && keys(json.user) === "email,emailVerified,id,name", "Identity projection");
  if (path === "session") return json.user;
  const active = lines.filter((line) => !line.includes("=;"));
  check(active.length === 1 && /;\s*HttpOnly/i.test(active[0]) && /;\s*Path=\/(;|$)/i.test(active[0])
    && /;\s*SameSite=Lax/i.test(active[0]) && /;\s*Max-Age=[1-9]\d*/i.test(active[0])
    && !/;\s*(Domain=|Secure)/i.test(active[0]), "Local cookie attributes");
  return { user: json.user, cookie: active[0].split(";")[0] };
}

async function verifyBrowser(credentials) {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  try {
    const page = await browser.newPage();
    await page.goto(origin);
    const ok = await page.evaluate(async (input) => {
      const login = await fetch("/api/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
      });
      const session = await fetch("/api/auth/session");
      const user = (await session.json()).user;
      const hidden = !document.cookie.includes("session_token");
      const logout = await fetch("/api/auth/logout", { method: "POST" });
      const after = await fetch("/api/auth/session");
      return login.status === 200 && session.status === 200 && user?.email === input.email
        && hidden && logout.status === 204 && after.status === 401;
    }, credentials);
    check(ok, "Browser session lifecycle");
    console.log("Playwright login, HttpOnly, session and logout passed");
  } finally {
    await browser.close();
  }
}

try {
  const a = { name: "A", email: registrationEmail("a"), password: password() };
  const b = { name: "B", email: registrationEmail("b"), password: password() };
  const login = { email: a.email, password: a.password };
  await api("session", 401);
  await api("register", 400, { body: { ...a, email: "invalid" } });
  await api("register", 400, { body: { ...a, password: password().slice(0, 7) } });
  await api("register", 400, { body: { ...a, id: run } });
  await api("login", 400, { body: { ...login, role: "admin" } });
  await api("register", 403, { body: a, source: "https://other.invalid" });
  await api("login", 403, { body: login, source: null });
  const first = await api("register", 201, { body: a });
  check(first.user.email === a.email && first.user.name === a.name
    && first.user.emailVerified === false, "Registration identity");
  await api("register", 409, { body: a });
  const wrong = await api("login", 401, { body: { ...login, password: password() } });
  const missing = await api("login", 401, { body: { ...login, email: b.email } });
  check(wrong === missing && !wrong.includes(a.email), "Credential error mismatch");
  const second = await api("register", 201, { body: b });
  const logged = await api("login", 200, { body: login });
  check(first.user.id === logged.user.id && second.user.id !== logged.user.id, "Expected two users");
  const { cookie } = logged;
  const name = cookie.split("=")[0];
  await api("session", 401, { cookie: name + "=" + password() });
  await api("session", 401, { cookie: cookie + "x" });
  await api("session", 401, { cookie: cookie + "; " + second.cookie });
  await api("logout", 403, { cookie, source: "https://other.invalid" });
  await api("logout", 400, { cookie, body: { id: run } });
  await Promise.all([logged, second, first, second].map(async (account) => {
    const user = await api("session", 200, account);
    check(user.id === account.user.id && user.email === account.user.email
      && user.name === account.user.name, "Session isolation");
  }));
  await api("logout", 204, { cookie });
  await api("session", 401, { cookie });
  check((await api("session", 200, second)).email === b.email, "Logout affected another user");
  await api("logout", 204, second);
  await api("logout", 204, first);
  console.log(`Passed ${ids.size} Next.js Auth requests`);
  await verifyBrowser(login);
} finally {
  cleanup();
}
