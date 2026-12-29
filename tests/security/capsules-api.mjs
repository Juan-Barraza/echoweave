// Run separately against Next.js from Amplify local run, with migration 004.
import { randomUUID } from "node:crypto";
import { check, frontendOrigin, openStack } from "./local-stack.mjs";

const { run, signIn, api, signedClient, cleanup } = openStack();
const origin = frontendOrigin();
const db = signedClient();
const input = { title: run, prompt: "Pregunta de prueba" };
const ids = new Set();
const users = [];
const codes = {
  400: "INVALID_INPUT", 401: "UNAUTHENTICATED", 403: "FORBIDDEN",
  404: "NOT_FOUND", 409: "CONFLICT", 429: "QUOTA",
};
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const keys = (value) => Object.keys(value).sort().join(",");

async function http(actor, expected, { body, id, key = randomUUID(), source = origin } = {}) {
  const method = body ? "POST" : "GET";
  const path = id ? "/api/capsules/" + id + "/progress" : "/api/capsules";
  const response = await fetch(origin + path, {
    method, redirect: "error", signal: AbortSignal.timeout(30000),
    headers: {
      ...(actor && { cookie: actor.cookie }),
      ...(body && { "Content-Type": "application/json" }),
      ...(body && key && { "Idempotency-Key": key }),
      ...(body && source && { origin: source }),
    },
    body: JSON.stringify(body),
  });
  const { status, headers } = response;
  const label = method + (id ? " progress" : " capsules") + " HTTP " + status;
  check([expected].flat().includes(status), label + " expected " + expected);
  const requestId = headers.get("x-request-id");
  check(uuid.test(requestId) && !ids.has(requestId), "Fresh request id");
  ids.add(requestId);
  check(headers.get("cache-control") === "private, no-store", "Private cache policy");
  const text = await response.text();
  check(!/private-story|@|analysisInput|display_name|storage|token|stack|sql/i.test(text)
    && users.every((u) => !text.includes(u.id) && !text.includes(u.token)), "Private information");
  const json = JSON.parse(text);
  if (status >= 400) {
    check(keys(json) === "error" && keys(json.error) === "code,message,requestId"
      && json.error.requestId === requestId && json.error.code === codes[status], "Error contract");
    return json.error.message;
  }
  if (body) {
    check(keys(json) === "id,status,version" && uuid.test(json.id)
      && json.status === "DRAFT" && json.version === 1, "Creation contract");
    return json.id;
  }
  if (id) {
    check(keys(json) === "canOpen,id,memberCount,prompt,status,submittedCount,title,version"
      && json.id === id && json.title === run && json.prompt === input.prompt, "Progress contract");
    return json;
  }
  check(keys(json) === "items" && Array.isArray(json.items) && json.items.every((row) =>
    keys(row) === "id,status,title,version" && row.title === run && uuid.test(row.id)), "List contract");
  return json.items;
}

async function fixture(query) {
  const { data, error } = await query;
  check(!error, "Local fixture failure");
  return data;
}

try {
  for (const name of ["A", "B", "C"]) users.push(await signIn(name));
  const [a, b, c] = users;
  check(new Set(users.map((u) => u.id)).size === 3, "Independent identities");
  await http(null, 401, { body: input });
  await http(null, 401);
  await http(null, 401, { id: randomUUID() });
  await http(a, 403, { body: input, source: null });
  await http(a, 403, { body: input, source: "null" });
  await http(a, 400, { body: input, key: null });
  for (const extra of [
    { title: " " }, { prompt: "" }, { organizer_id: b.id }, { owner_id: b.id }, { user_id: b.id },
    { version: 2 }, { status: "OPENED" }, { role: "MEMBER" }, { created_at: "now" },
    { snapshot_version: 1 }, { other: true },
  ]) await http(a, 400, { body: { ...input, ...extra } });
  check(!(await http(a, 200)).length, "Invalid creation persisted");

  const key = randomUUID();
  const replay = () => http(a, 201, { body: input, key });
  const [id, same] = await Promise.all([replay(), replay()]);
  check(id === same, "Concurrent replay duplicated creation");
  await http(a, 409, { body: { ...input, prompt: "Changed" }, key });
  const members = await fixture(db.from("memberships").select("user_id,role,revoked_at,display_name")
    .eq("capsule_id", id));
  check(members.length === 1 && members[0].user_id === a.id && members[0].role === "ORGANIZER"
    && members[0].revoked_at === null && members[0].display_name === a.name, "Organizer mismatch");
  await api(a, "capsules?select=creation_key_hash", 403);
  await api(b, "rpc/capsule_progress", 403, "POST", { p_capsule_id: id, p_user_id: a.id });
  await api(b, "rpc/create_capsule_once", 403, "POST", {
    p_organizer_id: a.id, p_display_name: "B", p_title: run, p_prompt: "?", p_key: randomUUID(),
  });

  const second = await http(a, 201, { body: input });
  const race = await Promise.all([1, 2].map(() => http(a, [201, 429], { body: input })));
  const winners = race.filter((value) => uuid.test(value));
  check(winners.length === 1, "Expected a 201 and a 429");
  await http(a, 429, { body: input });
  check(await replay() === id, "Replay at quota");
  const owned = await http(a, 200);
  check(owned.map((row) => row.id).join() === [winners[0], second, id].join(), "Order or quota");
  const rows = await fixture(db.from("capsules").select("id,creation_slot").eq("organizer_id", a.id));
  check(rows.length === 3 && new Set(rows.map((row) => row.creation_slot)).size === 3, "Partial capsule");
  const organizers = await fixture(db.from("memberships").select("capsule_id,role")
    .eq("user_id", a.id).is("revoked_at", null));
  check(organizers.length === 3 && organizers.every((m) => m.role === "ORGANIZER"), "Partial membership");
  const direct = await db.from("capsules").insert({ organizer_id: a.id, ...input });
  const legacy = await db.rpc("create_capsule_with_organizer", {
    p_organizer_id: a.id, p_display_name: a.name, p_title: run, p_prompt: input.prompt,
  });
  check(direct.error?.code === "EW001" && legacy.error?.code === "EW001", "Quota bypass");
  console.log("Concurrent replay 201/201, last slot 201/429, direct and legacy quota passed");

  const unavailable = await http(c, 404, { id });
  check(await http(c, 404, { id: randomUUID() }) === unavailable, "Existence leak");
  await http(a, 400, { id: "invalid" });
  async function progress(actor, status, version, memberCount, submittedCount, canOpen) {
    const row = await http(actor, 200, { id });
    check(row.status === status && row.version === version && row.memberCount === memberCount
      && row.submittedCount === submittedCount && row.canOpen === canOpen, "Incorrect " + status + " progress");
  }
  const contribute = async (actor, consent = false) => (await fixture(db.rpc("create_contribution", {
    p_capsule_id: id, p_owner_id: actor.id, p_kind: "TEXT", p_text: "private-story", p_share_on_open: consent,
  })))[0].id;
  const consent = (item, expected, share) => fixture(db.rpc("edit_contribution", {
    p_capsule_id: id, p_owner_id: a.id, p_id: item, p_expected_version: expected,
    p_text: "private-story", p_share_on_open: share,
  }));
  await progress(a, "DRAFT", 1, 1, 0, false);
  const own = await contribute(a);
  await progress(a, "DRAFT", 2, 1, 1, true);
  // Direct fixtures isolate progress. invitations-api.mjs covers the actual join flow.
  const transition = (status, dates = {}) => fixture(db.from("capsules").update({ status, ...dates }).eq("id", id));
  const join = (actor) => fixture(db.from("memberships").insert({
    capsule_id: id, user_id: actor.id, role: "MEMBER", display_name: actor.name,
  }));
  await transition("COLLECTING");
  await join(b);
  const [asA, asB, asC] = await Promise.all(users.map((actor) => http(actor, 200)));
  check(asA.length === 3 && asB.length === 1 && asB[0].id === id && asB[0].version === 2
    && asB[0].status === "COLLECTING" && !asC.length, "List isolation");
  await progress(a, "COLLECTING", 2, 2, 1, false);
  const contributions = [];
  for (let i = 0; i < 3; i++) contributions.push(await contribute(b, true));
  // Three consenting contributions from B still give only one consenting author.
  await progress(a, "COLLECTING", 5, 2, 2, false);
  await progress(b, "COLLECTING", 5, 2, 2, false);
  await consent(own, 1, true);
  await progress(a, "COLLECTING", 6, 2, 2, true);
  await progress(b, "COLLECTING", 6, 2, 2, false);
  await consent(own, 2, false);
  await progress(a, "COLLECTING", 7, 2, 2, false);
  await consent(own, 3, true);
  await progress(a, "COLLECTING", 8, 2, 2, true);
  for (const item of contributions) await fixture(db.rpc("withdraw_contribution", {
    p_capsule_id: id, p_owner_id: b.id, p_id: item,
  }));
  await progress(a, "COLLECTING", 11, 2, 1, false);
  await contribute(b, true);
  await join(c);
  await progress(a, "COLLECTING", 12, 3, 2, true);
  for (const attempt of [key, randomUUID(), randomUUID()]) {
    await http(b, 201, { body: input, key: attempt });
  }
  check((await http(b, 200)).length === 4, "Membership consumed creator quota");
  await fixture(db.from("memberships").update({ revoked_at: new Date().toISOString() })
    .eq("capsule_id", id).eq("user_id", b.id));
  check(await http(b, 404, { id }) === unavailable, "Revoked access");
  const remaining = await http(b, 200);
  check(remaining.length === 3 && !remaining.some((row) => row.id === id), "Revoked list");
  await progress(a, "COLLECTING", 12, 2, 1, false);
  await contribute(c, true);
  await progress(a, "COLLECTING", 13, 2, 2, true);
  for (const status of ["PROCESSING", "OPENED", "ARCHIVED"]) {
    const dates = status === "OPENED" ? { opened_at: new Date().toISOString() }
      : status === "ARCHIVED" ? { archived_at: new Date().toISOString() } : {};
    await transition(status, dates);
    await progress(a, status, 13, 2, 2, false);
  }
  await http(a, 429, { body: input });
  check(await replay() === id, "Receipt after archiving");
  console.log("Capsules API passed:", ids.size, "Next.js requests, three sessions");
} finally {
  cleanup({ contributions: true });
}
