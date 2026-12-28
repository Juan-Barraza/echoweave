// Run explicitly with Node 24 against the running Amplify local stack.
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

function check(condition, label) {
  if (!condition) throw new Error(label);
}

function local(args, input = "") {
  try {
    const result = execFileSync("aws", ["amplifygen3", "local", ...args, "--output", "json"], {
      encoding: "utf8", input, stdio: "pipe", timeout: 30000, windowsHide: true,
    });
    return result.trim() ? JSON.parse(result) : null;
  } catch {
    // CLI errors can include SQL, identities or connection details.
    throw new Error(`Local CLI failed: ${args.slice(0, 2).join(" ")}`);
  }
}

const { endpoint, publishable_key: apikey, services } = local(["status"]).data;
const url = new URL(endpoint);
check(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  && apikey && services.auth === "healthy" && services.db === "healthy"
  && services.gateway === "healthy", "Expected a healthy local Amplify stack");

const run = randomUUID();
const accounts = [];
let capsule;
const sql = (statement) => local(["db", "query", statement]);
const request = (path, options) => fetch(new URL(path, url), {
  ...options, redirect: "error", signal: AbortSignal.timeout(10000),
});

async function signIn(name) {
  const email = `ew-${run}-${name.toLowerCase()}@example.com`;
  const password = randomBytes(32).toString("base64url");
  local(["backend", "user", "create", "--email", email, "--name", name, "--email-verified"], password);
  accounts.push(email);
  const login = await request("/auth/sign-in/email", {
    method: "POST", headers: { apikey, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  check(login.ok, `${name}: login HTTP ${login.status}`);
  const { user } = await login.json();
  check(user.email === email && /^[a-zA-Z0-9_-]+$/.test(user.id), "Unexpected test identity");
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const session = await request("/auth/token", { headers: { apikey, cookie } });
  check(session.ok, `${name}: token HTTP ${session.status}`);
  const { token } = await session.json();
  check(token, "Missing local session");
  return { name, id: user.id, token };
}

async function api(actor, path, status, method = "GET", body) {
  const headers = { apikey, "Content-Type": "application/json" };
  if (actor.token) headers.Authorization = `Bearer ${actor.token}`;
  const response = await request(`/rest/${path}`, { method, headers, body: JSON.stringify(body) });
  const label = `${actor.name} ${method} ${path.split("?")[0]} HTTP ${response.status}`;
  check(response.status === status, label);
  const data = await response.json();
  if (status === 200) check(Array.isArray(data), label);
  else check(data.code === "42501", `${label} expected permission denial`);
  console.log(label, status === 200 ? `rows=${data.length}` : "42501");
  return data;
}

async function visibility(actor, role) {
  const rows = await api(actor, `capsules?id=eq.${capsule}&select=id,status,version`, 200);
  const members = await api(actor, `memberships?capsule_id=eq.${capsule}&select=user_id,role,has_submitted`, 200);
  if (role) {
    check(rows.length === 1 && rows[0].id === capsule && rows[0].status === "DRAFT"
      && rows[0].version === 1, "Invalid capsule visibility or defaults");
    check(members.length === 1 && members[0].user_id === actor.id
      && members[0].role === role && members[0].has_submitted === false, "Expected own membership only");
  } else {
    check(rows.length === 0 && members.length === 0, "Unexpected access");
  }
}

try {
  const a = await signIn("A");
  const b = await signIn("B");
  const c = await signIn("C");
  check(new Set([a.id, b.id, c.id]).size === 3, "Expected independent users");

  const [{ id }] = sql(`SELECT public.create_capsule_with_organizer(
    '${a.id}', 'A', '${run}', 'Local test?') AS id`);
  check(/^[a-f0-9-]{36}$/.test(id), "Expected generated UUID");
  capsule = id;
  sql(`BEGIN;
    INSERT INTO public.memberships (capsule_id, user_id, role, display_name)
    VALUES ('${id}', '${b.id}', 'MEMBER', 'B');
    INSERT INTO public.invitations (capsule_id, token_hash, expires_at)
    VALUES ('${id}', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), now() + interval '1 day');
    COMMIT;`);

  const integrity = readFileSync(new URL("./capsule-integrity.sql", import.meta.url), "utf8");
  sql(integrity.replaceAll(":capsule_id", id));
  console.log("Integrity checks passed (rolled back)");

  await visibility(a, "ORGANIZER");
  await visibility(b, "MEMBER");
  await visibility(c, null);
  const invite = `invitations?capsule_id=eq.${id}&select=token_hash`;
  for (const actor of [a, b, c]) await api(actor, invite, 403);
  for (const path of [`capsules?id=eq.${id}`, `memberships?capsule_id=eq.${id}`, invite]) {
    await api({ name: "anon" }, path, 401);
  }

  await api(c, "memberships", 403, "POST", {
    capsule_id: id, user_id: c.id, role: "MEMBER", display_name: "C",
  });
  const member = `memberships?capsule_id=eq.${id}&user_id=eq.${b.id}`;
  for (const actor of [b, c]) await api(actor, member, 403, "PATCH", { role: "ORGANIZER" });
  await api(b, member, 403, "PATCH", { has_submitted: true });
  await api(a, `capsules?id=eq.${id}`, 403, "PATCH", { organizer_id: b.id });
  await api(a, `capsules?id=eq.${id}`, 403, "PATCH", { status: "PROCESSING" });
  await api(c, "rpc/create_capsule_with_organizer", 403, "POST", {
    p_organizer_id: c.id, p_title: run, p_prompt: "Test?", p_display_name: "C",
  });
  await visibility(c, null);
  sql(`UPDATE public.memberships SET revoked_at = now()
    WHERE capsule_id = '${id}' AND user_id = '${b.id}'`);
  await visibility(b, null);
  await visibility(a, "ORGANIZER");
  console.log("Data API checks passed");
} finally {
  if (capsule) {
    sql(`BEGIN;
      DELETE FROM public.invitations WHERE capsule_id = '${capsule}';
      DELETE FROM public.memberships WHERE capsule_id = '${capsule}';
      DELETE FROM public.capsules WHERE id = '${capsule}' AND title = '${run}';
      COMMIT;`);
  }
  for (const email of accounts) {
    local(["backend", "user", "delete", "--email", email, "--yes"]);
  }
  console.log(`Removed ${accounts.length} local test accounts`);
}
