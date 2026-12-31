// Explicit integration test. Requires the local stack with migrations 001 and 002.
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { check, openStack } from "./local-stack.mjs";

const { run, signIn, signedClient, api, sql, cleanup } = openStack();
let sends = 0;
const client = () => signedClient(() => { sends++; });
const db = client();

async function expect(label, query, status = 200, code) {
  const result = await query;
  const actual = result.error?.code;
  const safe = /^[A-Z0-9_]{1,40}$/.test(actual) ? actual : "";
  const detail = `${label} HTTP ${result.status} ${safe}`.trim();
  check(result.status === status && (code ? code === actual : !result.error), detail);
  console.log(detail);
  return result.data;
}

function one(rows) {
  check(Array.isArray(rows) && rows.length === 1, "Expected exactly one row");
  return rows[0];
}

async function race(label, operation, expectedError) {
  const results = await Promise.all([operation(client()), operation(client())]);
  const winner = results.filter((r) => r.status === 200 && !r.error);
  const loser = results.filter((r) => r.status === 400 && r.error?.code === expectedError);
  console.log(label, results.map((r) => r.status));
  check(winner.length === 1 && loser.length === 1, "Expected one commit and one rejected write");
  return one(winner[0].data);
}

try {
  const a = await signIn("A");
  const b = await signIn("B");
  const c = await signIn("C");
  check(new Set([a.id, b.id, c.id]).size === 3, "Expected three identities");

  const integrity = readFileSync(new URL("./contributions-integrity.sql", import.meta.url), "utf8");
  sql(integrity.replaceAll(":author", a.id).replaceAll(":other", b.id));
  console.log("SQL integrity checks passed (rollback)");

  const capsule = () => expect("create capsule", db.rpc("create_capsule_with_organizer", {
    p_organizer_id: a.id, p_display_name: "A", p_title: run, p_prompt: "Local test?",
  }));
  const first = await capsule();
  const second = await capsule();
  check(first !== second && [first, second].every((id) => /^[a-f0-9-]{36}$/.test(id)), "Expected two capsules");
  for (const id of [first, second]) {
    await expect("join B", db.from("memberships").insert({
      capsule_id: id, user_id: b.id, role: "MEMBER", display_name: "B",
    }), 201);
  }

  const draft = {
    p_capsule_id: first, p_owner_id: b.id, p_kind: "TEXT", p_text: "first", p_share_on_open: false,
  };
  const create = (changes = {}, service = db) => service.rpc("create_contribution", { ...draft, ...changes });
  const scope = (id) => ({ p_capsule_id: first, p_owner_id: b.id, p_id: id });
  const edit = (id, version, changes = {}, service = db) => service.rpc("edit_contribution", {
    ...scope(id), p_expected_version: version, p_text: "second", p_share_on_open: true, ...changes,
  });
  const withdraw = (id) => expect("withdraw", db.rpc("withdraw_contribution", scope(id)), 204);
  const invalid = (label, query) => expect(label, query, 400, "23514");
  const forbidden = (label, query) => expect(label, query, 403, "42501");
  const stale = (label, query) => expect(label, query, 400, "P0001");
  const history = (id) => expect("history", db.from("contribution_versions")
    .select("version,text,share_on_open,upload_id").eq("contribution_id", id).order("version"));
  const progress = async (count, version) => {
    const rows = await expect("author contributions", db.from("contributions").select("id")
      .eq("capsule_id", first).eq("owner_id", b.id).eq("status", "ACTIVE"));
    const membership = one(await expect("submission flag", db.from("memberships").select("has_submitted")
      .eq("capsule_id", first).eq("user_id", b.id)));
    const state = one(await expect("capsule version", db.from("capsules").select("version")
      .eq("id", first)));
    check(rows.length === count && membership.has_submitted === (count > 0)
      && state.version === version, "Unexpected progress, quota or version");
  };

  await invalid("blank", create({ p_text: "  " }));
  await invalid("too long", create({ p_text: "x".repeat(4001) }));
  await invalid("missing media", create({ p_kind: "PHOTO" }));
  await invalid("outsider creation", create({ p_owner_id: c.id }));
  await progress(0, 1);

  const item = one(await expect("create text", create()));
  check(item.version === 1, "First version must be 1");
  await progress(1, 2);
  const edited = one(await expect("edit text", edit(item.id, 1)));
  check(edited.id === item.id && edited.version === 2, "Expected version 2");
  const saved = await history(item.id);
  check(saved.length === 2 && saved[0].version === 1 && saved[0].text === "first" && !saved[0].share_on_open
    && saved[1].version === 2 && saved[1].text === "second" && saved[1].share_on_open, "History mismatch");

  const own = (id) => `contributions?id=eq.${id}&select=id,kind,current_version`;
  const content = (id) => `contribution_versions?contribution_id=eq.${id}&select=version,text,share_on_open`;
  const hidden = async (actor, id) => {
    for (const path of [own(id), content(id)]) check((await api(actor, path, 200)).length === 0, "Leaked row");
  };
  for (const path of [own(item.id), content(item.id), "media_uploads?select=object_id"]) {
    await api({ name: "anon" }, path, 401);
  }
  check(one(await api(b, own(item.id), 200)).current_version === 2, "Missing own contribution");
  check(one(await api(b, content(item.id), 200)).text === "second", "Expected current version only");
  await hidden(a, item.id);
  await hidden(c, item.id);
  await api(b, "media_uploads?select=object_id,validated_mime", 403);
  await api(b, "contribution_versions?select=upload_id", 403);
  await api(b, "rpc/create_contribution", 403, "POST", draft);
  await api(b, "rpc/edit_contribution", 403, "POST", {
    ...scope(item.id), p_expected_version: 2, p_text: "direct", p_share_on_open: true,
  });
  await api(b, "rpc/withdraw_contribution", 403, "POST", scope(item.id));
  await api(b, "contributions", 403, "POST", { capsule_id: first, owner_id: b.id, kind: "TEXT" });
  await api(b, `contribution_versions?contribution_id=eq.${item.id}`, 403, "PATCH", { text: "overwrite" });
  await forbidden("overwrite version", db.from("contribution_versions").update({ text: "overwrite" })
    .eq("contribution_id", item.id));
  await forbidden("delete version", db.from("contribution_versions").delete().eq("contribution_id", item.id));
  await forbidden("change owner", db.from("contributions").update({ owner_id: a.id }).eq("id", item.id));
  await forbidden("delete contribution", db.from("contributions").delete().eq("id", item.id));
  await stale("stale version", edit(item.id, 1));
  await stale("wrong owner", edit(item.id, 2, { p_owner_id: a.id }));
  await stale("wrong capsule", edit(item.id, 2, { p_capsule_id: second }));
  await invalid("invalid edit", edit(item.id, 2, { p_text: "" }));
  await progress(1, 3);

  const third = await race("edit same version", (service) => edit(item.id, 2, {}, service), "P0001");
  check(third.version === 3 && (await history(item.id)).length === 3, "Lost update");
  await progress(1, 4);

  const upload = (fields = {}) => db.from("media_uploads").insert({
    capsule_id: first, owner_id: b.id, kind: "PHOTO", declared_mime: "image/webp", declared_bytes: 100,
    expires_at: new Date(Date.now() + 3600000).toISOString(), ...fields,
  }).select("id,status");
  const prepare = async (fields = {}) => {
    const row = one(await expect("upload", upload(fields), 201));
    check(row.status === "PENDING", "Expected quarantine");
    return row.id;
  };
  const validate = (id, values = {}) => db.from("media_uploads").update({
    status: "VALIDATED", validated_mime: "image/webp", validated_bytes: 100, ...values,
  }).eq("id", id).select("status");
  const photo = (id) => create({ p_kind: "PHOTO", p_upload_id: id });
  for (const fields of [
    { declared_mime: "image/gif" }, { declared_bytes: 5000001 }, { declared_bytes: 0 },
    { kind: "AUDIO" }, { kind: "AUDIO", declared_mime: "audio/wav", declared_bytes: 2000001 },
  ]) await invalid("invalid declaration", upload(fields));
  const pending = await prepare();
  await invalid("pending", photo(pending));
  await invalid("invalid measured size", validate(pending, { validated_bytes: 99 }));
  await expect("reject upload", db.from("media_uploads").update({ status: "REJECTED" }).eq("id", pending), 204);
  await invalid("rejected", photo(pending));
  await forbidden("delete upload", db.from("media_uploads").delete().eq("id", pending));

  const expires = Date.now() + 3000;
  const expiring = await prepare({ expires_at: new Date(expires).toISOString() });
  check(one(await expect("validate before expiry", validate(expiring))).status === "VALIDATED",
    "Expected a valid upload before expiry");
  await wait(Math.max(0, expires - Date.now()) + 250);
  await invalid("expired", photo(expiring));

  for (const fields of [{ owner_id: a.id }, { capsule_id: second }]) {
    const foreign = await prepare(fields);
    await expect("validate foreign upload", validate(foreign));
    await invalid("foreign upload", photo(foreign));
  }
  const media = await prepare();
  check(one(await expect("validate photo", validate(media))).status === "VALIDATED", "Missing validation");
  await invalid("text with media", create({ p_upload_id: media }));
  await invalid("wrong kind", create({ p_kind: "AUDIO", p_upload_id: media }));
  await progress(1, 4);
  const picture = one(await expect("photo", photo(media)));
  await expect("edit caption", edit(picture.id, 1));
  const captions = await history(picture.id);
  check(captions.length === 2 && captions.every((row) => row.upload_id === media), "Changed media");
  await progress(2, 6);

  const last = await race("last slot", (service) => create({}, service), "23514");
  await invalid("fourth", create());
  await progress(3, 7);
  await withdraw(last.id);
  await hidden(b, last.id);
  check((await history(last.id)).length === 1, "Withdrawal erased history");
  await progress(2, 8);
  const transition = (status, fields = {}) => expect(status, db.from("capsules")
    .update({ status, ...fields }).eq("id", first).select("status,snapshot_version"));
  await transition("COLLECTING");
  const replacement = one(await expect("reuse slot", create()));
  await withdraw(replacement.id);
  await progress(2, 10);

  const other = one(await expect("organizer text", create({ p_owner_id: a.id })));
  await hidden(b, other.id);
  await progress(2, 11);
  for (const [state, fields] of [
    ["PROCESSING", { snapshot_version: 11 }],
    ["OPENED", { opened_at: new Date().toISOString() }],
    ["ARCHIVED", { archived_at: new Date().toISOString() }],
  ]) {
    check(one(await transition(state, fields)).status === state, "Missing transition");
    await invalid("closed create", create());
    await invalid("closed edit", edit(item.id, 3));
  }
  await progress(2, 11);
  await withdraw(item.id);
  await hidden(b, item.id);
  await progress(1, 12);
  await withdraw(picture.id);
  await progress(0, 13);
  check(one(await expect("snapshot", db.from("capsules").select("snapshot_version").eq("id", first)))
    .snapshot_version === 11, "Snapshot silently changed");

  const separate = one(await expect("second capsule", create({ p_capsule_id: second })));
  check(one(await api(b, own(separate.id), 200)).current_version === 1, "Missing second capsule");
  await expect("revoke", db.from("memberships").update({ revoked_at: new Date().toISOString() })
    .eq("capsule_id", second).eq("user_id", b.id), 204);
  await hidden(b, separate.id);
  await invalid("revoked create", create({ p_capsule_id: second }));
  await invalid("revoked edit", edit(separate.id, 1, { p_capsule_id: second }));
  console.log(`Contributions passed with ${sends} SigV4 requests`);
} finally {
  cleanup({ contributions: true });
}
