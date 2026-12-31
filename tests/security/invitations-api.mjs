// Node 24 against Amplify local run, never against a deployed frontend.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { ErrorSchema, Responses } from "../../src/contracts/v1.ts";
import { check, frontendOrigin, openStack } from "./local-stack.mjs";

const { run, signIn, signedClient, cleanup, sql, api } = openStack();
const origin = frontendOrigin();
const linkOrigin = new URL(origin);
linkOrigin.hostname = "invite." + linkOrigin.hostname;
const db = signedClient();
const users = [];
const secrets = new Set();
const requests = new Set();
const codes = {
  400: "INVALID_INPUT", 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND",
  409: "CONFLICT", 410: "INVITE_GONE", 429: "QUOTA", 503: "UNAVAILABLE",
};
const hash = (value) => createHash("sha256").update(value).digest("hex");
const guid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const clean = (s) => [...secrets].every((v) => !s.includes(v));
const body = { expiresInHours: 24 };
const path = (id) => "/api/capsules/" + id + "/invites";

async function call(actor, route, expected, payload, options = {}) {
  const { source = origin, method = "POST", key } = options;
  const response = await fetch(origin + route, {
    method, body: JSON.stringify(payload), redirect: "error", signal: AbortSignal.timeout(30000),
    headers: {
      // Synchronous CLI fixtures can outlast Next.js's idle socket timeout.
      connection: "close",
      ...(actor && { cookie: actor.cookie }), ...(source && { origin: source }),
      ...(key && { "Idempotency-Key": key }), ...(payload && { "Content-Type": "application/json" }),
    },
  });
  const { status, headers } = response;
  const requestId = headers.get("x-request-id");
  check([expected].flat().includes(status), method + " HTTP " + status + " expected " + expected);
  check(headers.get("cache-control") === "private, no-store" && guid.test(requestId)
    && !requests.has(requestId), "Invalid private response headers");
  requests.add(requestId);
  const text = await response.text();
  const location = headers.get("location");
  const emitted = status === 201 && route.endsWith("/invites");
  check(!/token_hash|request_hash|@|analysisInput|share_on_open|stack|sql|apikey/i.test(text)
    && users.every((u) => !text.includes(u.id) && !text.includes(u.token)), "Private data in response");
  if (!emitted) check(clean(text) && !location, "Unexpected token or Location");
  if (status === 204) {
    check(!text, "Unexpected DELETE body");
    return { status };
  }
  const json = JSON.parse(text);
  if (status >= 400) {
    check(ErrorSchema.safeParse(json).success && json.error.requestId === requestId
      && json.error.code === codes[status], "Error contract mismatch");
    return { status, message: json.error.message };
  }
  const schema = emitted ? Responses.createInvite : route === "/api/invites/accept" ? Responses.acceptInvite
    : method === "GET" ? Responses.progress : Responses.createCapsule;
  check(schema.safeParse(json).success, "Unexpected v1 response");
  if (!emitted) return { status, ...json };
  const url = new URL(json.inviteUrl);
  const token = url.hash.slice("#token=".length);
  check(url.origin === linkOrigin.origin && url.pathname === "/invite" && !url.search && !url.username && !url.password
    && /^#token=[a-zA-Z0-9_-]{43}$/.test(url.hash), "Invalid invitation fragment");
  const id = location?.split("/").at(-1);
  check(guid.test(id) && location === route + "/" + id, "Invalid Location");
  secrets.add(token);
  secrets.add(hash(token));
  return { id, location, token, expiresAt: json.expiresAt, status };
}

async function fixture(query) {
  const { error, data } = await query;
  check(!error, "Local fixture failed");
  return data;
}
const capsule = async (a) => (await call(a, "/api/capsules", 201,
  { title: run, prompt: "Test?" }, { key: randomUUID() })).id;
const issue = (a, id, expected = 201, key = randomUUID()) => call(a, path(id), expected, body, { key });
const accept = (u, link, expected = 200) => call(u, "/api/invites/accept", expected, { token: link.token });
const revoke = (u, link, expected = 204) => call(u, link.location, expected, undefined, { method: "DELETE" });
const progress = (u, id) => call(u, "/api/capsules/" + id + "/progress", 200, undefined, { method: "GET" });
async function stored(link) {
  const rows = await fixture(db.from("invitations").select("*").eq("id", link.id));
  check(rows.length === 1 && rows[0].token_hash === hash(link.token)
    && !JSON.stringify(rows).includes(link.token), "Invalid invitation storage");
  return rows[0];
}
async function race(...calls) {
  const results = await Promise.allSettled(calls);
  for (const result of results) if (result.status === "rejected") throw result.reason;
  return results.map((r) => r.value);
}

try {
  for (const name of ["A","B","C","D","E","F","G"]) users.push(await signIn(name));
  check(new Set(users.map((u) => u.id)).size === 7, "Independent accounts required");
  const [a,b,c,d,e,f,g] = users;
  const x = await capsule(a);
  const y = await capsule(a);
  const z = await capsule(a);
  check([x,y,z].every((id) => guid.test(id)), "Invalid fixture UUID");
  await issue(null, x, 401);
  await issue(c, x, 404);
  await issue(a, randomUUID(), 404);
  await issue(a, "invalid", 400);
  await call(a, path(x), 403, body, { source: null, key: randomUUID() });
  await call(a, path(x), 400, { expiresInHours: 23 }, { key: randomUUID() });
  await call(a, path(x), 400, { ...body, role: "ORGANIZER" }, { key: randomUUID() });
  await call(a, path(x), 400, body);
  check((await progress(a,x)).status === "DRAFT", "Invalid request changed draft");

  const key = randomUUID();
  const [first, replay] = await race(issue(a,x,201,key), issue(a,x,201,key));
  check(first.token === replay.token && first.location === replay.location
    && first.expiresAt === replay.expiresAt, "Non-idempotent issuance");
  const record = await stored(first);
  check(Date.parse(first.expiresAt) === Date.parse(record.expires_at) && !JSON.stringify(record).includes(key)
    && record.request_hash && !record.used_at && !record.revoked_at, "Receipt mismatch");
  const [duration] = sql(`SELECT count(*) AS total, bool_and(expires_at-created_at=interval '24 hours') AS exact
    FROM public.invitations WHERE capsule_id='${x}'`);
  check(Number(duration.total) === 1 && duration.exact === "t", "Expected one 24 hour invitation");
  const collecting = await progress(a,x);
  check(collecting.status === "COLLECTING" && collecting.version === 2 && collecting.memberCount === 1,
    "Invalid first transition");
  await api({ name: "anon" }, "invitations?select=id", 401);
  for (const actor of [a,b,c]) await api(actor, "invitations?select=token_hash,request_hash", 403);
  await api(b, "rpc/capsule_progress_v2", 403, "POST", { p_capsule_id: x, p_user_id: a.id });
  await api(b, "rpc/accept_capsule_invitation", 403, "POST", {
    p_token_hash: hash(first.token), p_user_id: b.id, p_display_name: b.name,
  });
  await api(b, "rpc/create_capsule_invitation", 403, "POST", {
    p_capsule_id: x, p_user_id: a.id, p_token_hash: hash(first.token), p_request_hash: hash(key),
  });
  await api(a, "rpc/revoke_capsule_invitation", 403, "POST", {
    p_capsule_id: x, p_invite_id: first.id, p_user_id: a.id,
  });
  await accept(null,first,401);
  await accept(a,first,409);
  await accept(c,{ token: "malformed" },400);
  const missing = await accept(c,{ token: randomBytes(32).toString("base64url") },410);
  for (const field of ["user_id","owner_id","role","capsule_id"]) {
    await call(b, "/api/invites/accept", 400, { token: first.token, [field]: x });
  }
  await call(b, "/api/invites/accept", 403, { token: first.token }, { source: null });
  const failed = await db.rpc("accept_capsule_invitation", {
    p_token_hash: hash(first.token), p_user_id: b.id, p_display_name: " ",
  });
  check(failed.error?.code === "23514" && !(await stored(first)).used_at, "Failed membership consumed token");
  const joined = await accept(b,first);
  check(joined.role === "MEMBER" && joined.capsuleId === x, "Incorrect join");
  check((await accept(c,first,410)).message === missing.message, "Consumed token leak");
  await revoke(a,first,410);
  await issue(a,x,410,key);
  await issue(b,x,403);
  const next = await issue(a,x);
  await accept(b,next,409);
  await revoke(b,next,403);
  await revoke(c,next,404);
  await revoke(null,next,401);
  await call(a,next.location,403,undefined,{method:"DELETE",source:null});
  await call(a,path(y)+"/"+next.id,404,undefined,{method:"DELETE"});
  await fixture(db.from("memberships").update({ revoked_at: new Date().toISOString() })
    .eq("capsule_id",x).eq("user_id",b.id));
  await accept(b,next,409);
  await revoke(a,next);
  await revoke(a,next);
  check((await stored(next)).revoked_at && (await accept(c,next,410)).message === missing.message,
    "Revocation failed");
  const expired = await issue(a,x);
  sql(`UPDATE public.invitations SET created_at=now()-interval '25 hours', expires_at=now()-interval '1 hour'
    WHERE id='${expired.id}' AND capsule_id='${x}'`);
  check((await accept(c,expired,410)).message === missing.message && !(await stored(expired)).used_at,
    "Expired invitation mismatch");
  const after = await progress(a,x);
  check(after.memberCount === 1 && after.version === 3, "Unexpected version or partial join");

  const shared = await issue(a,y);
  const competitors = await race(accept(b,shared,[200,410]),accept(c,shared,[200,410]));
  check(competitors.map((r)=>r.status).sort().join() === "200,410", "Single use race");
  const other = competitors[0].status === 200 ? c : b;
  for (const actor of [other,d,e]) await accept(actor,await issue(a,y));
  const before = await progress(a,y);
  check(before.memberCount === 5 && before.version === 6, "Unexpected version before quota race");
  const left = await issue(a,y);
  const right = await issue(a,y);
  const full = await race(accept(f,left,[200,429]),accept(g,right,[200,429]));
  check(full.map((r)=>r.status).sort().join() === "200,429", "Last slot race");
  const loser = full[0].status === 200 ? g : f;
  const unused = loser === g ? right : left;
  await accept(loser,unused,429);
  await issue(a,y,429);
  const direct = await db.from("memberships").insert({
    capsule_id:y, user_id:loser.id, role:"MEMBER", display_name:loser.name,
  });
  check(direct.error?.code === "EW429" && !(await stored(unused)).used_at, "Direct quota bypass");
  const final = await progress(a,y);
  check(final.memberCount === 6 && final.version === 7 && !(await progress(b,y)).canOpen,
    "Partial last slot join");
  console.log("Issuance replay 201/201, single use 200/410, last slot 200/429, direct insert denied");

  const contested = await issue(a,z);
  const [join, removal] = await race(accept(c,contested,[200,410]),revoke(a,contested,[204,410]));
  const outcome = await stored(contested);
  const state = await progress(a,z);
  check(join.status === 200
    ? removal.status === 410 && outcome.used_at && !outcome.revoked_at && state.memberCount === 2 && state.version === 3
    : removal.status === 204 && outcome.revoked_at && !outcome.used_at && state.memberCount === 1 && state.version === 2,
  "Acceptance and revocation conflict");
  console.log("Concurrent accept/delete",join.status,removal.status);
  const pending = await issue(a,z);
  await fixture(db.from("capsules").update({status:"PROCESSING"}).eq("id",z));
  await issue(a,z,409);
  await accept(g,pending,410);
  check(!(await stored(pending)).used_at, "Closed capsule consumed token");
  const logs = readFileSync(".next/dev/logs/next-development.log","utf8");
  check(clean(logs), "Secret in local Next.js log");
  console.log("Invitations passed:", requests.size, "Next.js requests, seven users, log checked");
} finally {
  cleanup({invitations:true});
}
