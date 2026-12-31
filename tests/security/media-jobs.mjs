// Run explicitly on Amplify local after migration 006. Target only this run's IDs.
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { Responses } from "../../src/contracts/v1.ts";
import { check, openStack } from "./local-stack.mjs";

const { run, sql, signIn, signedClient, api, cleanup } = openStack();
let sends = 0;
const client = () => signedClient(() => { sends++; });
const db = client();

async function result(query, code) {
  const { data, error } = await query;
  const actual = error?.code;
  check(code ? actual === code : !error, "Unexpected database result " +
    (/^[A-Z0-9_]{1,30}$/.test(actual) ? actual : "without code") + ", expected " + (code ?? "success"));
  return data;
}

function one(rows) {
  check(rows?.length === 1, "Expected one row");
  return rows[0];
}

async function race(operation) {
  const outcomes = await Promise.allSettled([operation(client()), operation(client())]);
  for (const item of outcomes) if (item.status === "rejected") throw item.reason;
  return outcomes.map(item => item.value);
}

try {
  const a = await signIn("A");
  const b = await signIn("B");
  const integrity = readFileSync(new URL("./media-integrity.sql", import.meta.url), "utf8");
  sql(integrity.replaceAll(":author", a.id).replaceAll(":other", b.id));
  console.log("Media SQL checks passed with rollback");

  const capsule = () => result(db.rpc("create_capsule_with_organizer", {
    p_organizer_id: a.id, p_display_name: "A", p_title: run, p_prompt: "Local test?",
  }));
  const first = await capsule();
  const second = await capsule();
  await result(db.from("memberships").insert({
    capsule_id: first, user_id: b.id, role: "MEMBER", display_name: "B",
  }));
  const scope = { p_capsule_id: first, p_owner_id: a.id };
  const photo = { p_kind: "PHOTO", p_mime: "image/png", p_bytes: 100 };
  const sound = { p_kind: "AUDIO", p_mime: "audio/wav", p_bytes: 800 };
  const reserve = (key, fields = {}, service = db, code) =>
    result(service.rpc("reserve_media_upload", {
      ...scope, ...photo, p_key: key, p_expires_at: new Date(Date.now() + 600_000).toISOString(), ...fields,
    }), code);
  const complete = (id, fields = {}, service = db, code) => result(service.rpc("complete_media_upload", {
    ...scope, p_upload_id: id, ...fields,
  }), code);
  const claim = (job, seconds = 60, service = db) =>
    result(service.rpc("claim_media_job", { p_job_id: job, p_lease_seconds: seconds }));
  const status = async (job, fields = {}) => {
    const data = await result(db.rpc("author_media_job", { ...scope, p_job_id: job, ...fields }));
    return data === null ? null : Responses.job.parse(data);
  };
  const send = (job, token, args, code) => result(db.rpc("confirm_media_job", {
    p_job_id: job, p_token: token, p_sha256: "a".repeat(64), ...args,
  }), code);
  const reject = (job, token, reason, code) => result(db.rpc("fail_media_job", {
    p_job_id: job, p_token: token, p_code: reason,
  }), code);
  const start = async (key, fields) => {
    const upload = one(await reserve(key, fields)).upload_id;
    const job = await complete(upload, fields?.p_owner_id ? { p_owner_id: fields.p_owner_id } : {});
    return { upload, job };
  };
  const ready = {
    p_mime: photo.p_mime, p_bytes: photo.p_bytes, p_sanitized_mime: "image/webp",
    p_sanitized_bytes: 80, p_sanitized_sha256: "b".repeat(64),
  };
  const lookup = (table, id) => result(db.from(table).select("*").eq("upload_id", id));
  const tasks = id => lookup("cleanup_tasks", id);
  const schedule = id => result(db.rpc("schedule_media_cleanup", { p_upload_id: id }));
  const take = (task, seconds = 60, service = db) =>
    result(service.rpc("claim_media_cleanup", { p_task_id: task, p_lease_seconds: seconds }));
  const finish = (task, token, ok, code) => result(db.rpc("finish_media_cleanup", {
    p_task_id: task, p_token: token, p_success: ok,
  }), code);

  for (const actor of [{ name: "anon" }, a]) {
    const denied = actor === a ? 403 : 401;
    for (const table of ["upload_receipts","processing_jobs","media_artifacts","media_transcriptions","cleanup_tasks"]) {
      await api(actor, table + "?select=*", denied);
    }
    await api(actor, "rpc/claim_media_job", denied, "POST", { p_lease_seconds: 1, p_job_id: first });
    await api(actor, "rpc/claim_media_cleanup", denied, "POST", { p_lease_seconds: 1, p_task_id: first });
  }

  const [left, right] = await race(service => reserve("same", {}, service));
  const id = one(left).upload_id;
  check(one(right).upload_id === id && one(left).expires_at === one(right).expires_at, "Reservation race");
  await reserve("same", { p_bytes: 99 }, db, "EW409");
  check(one(await reserve("same", { p_owner_id: b.id })).upload_id !== id, "Actor collision");
  check(one(await reserve("same", { p_capsule_id: second })).upload_id !== id, "Capsule collision");
  await complete(id, { p_owner_id: b.id }, db, "EW404");
  await complete(id, { p_capsule_id: second }, db, "EW404");
  const [job, replay] = await race(service => complete(id, {}, service));
  check(job === replay && (await lookup("processing_jobs", id)).length === 1, "Duplicate completion");
  await reserve("same", {}, db, "EW409");
  check((await status(job)).state === "PENDING", "Pending projection");
  check(await status(job, { p_owner_id: b.id }) === null && await status(job, { p_capsule_id: second }) === null,
    "Job isolation");
  const worker = one((await race(service => claim(job, 1, service))).flat());
  const stale = worker.token;
  await wait(1150);
  await send(job, stale, ready, "EW409");
  const renewed = one(await claim(job)).token;
  check(renewed !== stale, "Lease not renewed");
  await reject(job, stale, "TIMEOUT", "EW409");
  await send(job, renewed, { ...ready, p_bytes: 101 }, "23514");
  await send(job, renewed, { ...ready, p_sanitized_sha256: "bad" }, "23514");
  check(!(await lookup("media_artifacts", id)).length, "Partial artifacts");
  check(await send(job, renewed, ready) === "READY", "Photo confirmation");
  await send(job, renewed, ready, "EW409");
  check((await lookup("media_artifacts", id)).length === 2 && (await tasks(id)).length === 1, "Photo receipt");
  console.log("Media replay, completion race, single worker, lease recovery and fencing passed");

  const create = { ...scope, p_key: "caption", p_kind: "PHOTO", p_upload_id: id,
    p_text: "Synthetic caption", p_share_on_open: false };
  const item = one(await result(db.rpc("create_contribution_once", create)));
  await result(db.rpc("edit_own_contribution", { ...scope, p_id: item.id, p_expected_version: 1,
    p_text: "Edited", p_share_on_open: true }));
  for (const changes of [{ p_owner_id: b.id }, { p_capsule_id: second }, {}]) {
    await result(db.rpc("create_contribution_once", { ...create, ...changes, p_key: "reuse" }), "EW422");
  }
  await schedule(id);
  check((await tasks(id)).length === 1, "Live object queued");
  await result(db.rpc("withdraw_contribution", { ...scope, p_id: item.id }));
  await result(db.rpc("create_contribution_once", { ...create, p_key: "reuse" }), "EW422");
  await race(service => result(service.rpc("schedule_media_cleanup", { p_upload_id: id })));
  const queue = await tasks(id);
  check(queue.length === 3 && await status(job) === null, "Withdrawal cleanup");
  const task = one(queue.filter(t => t.target === "ORIGINAL")).id;
  const old = one((await race(service => take(task, 1, service))).flat());
  check(old.storage_key === "validated/" + worker.object_id
    && /^validated\/[0-9a-f-]{36}$/.test(old.storage_key), "Unsafe key");
  await wait(1150);
  const next = one(await take(task));
  await finish(task, old.token, true, "EW409");
  check(await finish(task, next.token, false) === "RETRY", "Cleanup retry");
  check(!(await take(task)).length, "Early retry");
  await wait(2150);
  check(await finish(task, one(await take(task)).token, true) === "DONE", "Cleanup completion");
  await schedule(id);
  check(!(await take(task)).length, "Repeated cleanup");

  const audio = await start("audio", sound);
  const audioLease = one(await claim(audio.job));
  const wav = { p_mime: sound.p_mime, p_bytes: sound.p_bytes, p_duration: 2, p_transcription_status: "UNAVAILABLE" };
  check(await send(audio.job, audioLease.token, wav) === "READY", "Audio lost without transcription");
  const projection = await status(audio.job);
  check(projection.state === "READY" && !("transcript" in projection), "Manual fallback");
  await result(db.rpc("create_contribution_once", {
    ...create, p_upload_id: audio.upload, p_kind: "AUDIO", p_key: "manual", p_text: "Manual transcript",
  }));

  const cancelled = await start("cancel");
  const pending = one(await claim(cancelled.job));
  await result(db.rpc("cancel_media_upload", { ...scope, p_owner_id: b.id, p_upload_id: cancelled.upload }), "EW404");
  await result(db.rpc("cancel_media_upload", { ...scope, p_upload_id: cancelled.upload }));
  await send(cancelled.job, pending.token, ready, "EW409");
  check((await status(cancelled.job)).state === "FAILED" && (await tasks(cancelled.upload)).length === 3,
    "Late result survived cancellation");

  const retry = await start("retry");
  for (let attempt = 1; attempt <= 3; attempt++) {
    const current = one(await claim(retry.job));
    const state = await reject(retry.job, current.token, "STORAGE_ERROR");
    check(state === (attempt === 3 ? "FAILED" : "RETRY"), "Incorrect retry state");
    const upload = one(await result(db.from("media_uploads").select("status").eq("id", retry.upload)));
    check(upload.status === (attempt === 3 ? "REJECTED" : "PENDING"), "Invalid terminal transition");
    check(!(await claim(retry.job)).length, "Unexpected retry");
    if (attempt < 3) await wait(attempt * 1000 + 150);
  }
  const lost = await start("lost");
  for (let attempt = 1; attempt <= 3; attempt++) {
    one(await claim(lost.job, 1));
    await wait(1150);
  }
  check(!(await claim(lost.job)).length && (await status(lost.job)).state === "FAILED", "Lost lease limit");

  const revoked = await start("revoked", { p_owner_id: b.id });
  const lease = one(await claim(revoked.job));
  await result(db.from("memberships").update({ revoked_at: new Date().toISOString() })
    .eq("capsule_id", first).eq("user_id", b.id));
  await reserve("revoked", { p_owner_id: b.id }, db, "EW404");
  check(await send(revoked.job, lease.token, ready) === "FAILED", "Revoked worker published");
  check(await status(revoked.job, { p_owner_id: b.id }) === null, "Revoked author saw status");
  check(!(await lookup("media_artifacts", revoked.upload)).length, "Revoked artifacts");
  const closed = await start("closed");
  const processing = one(await claim(closed.job));
  await result(db.from("capsules").update({ status: "PROCESSING" }).eq("id", first));
  await reserve("after-close", {}, db, "EW409");
  check(await send(closed.job, processing.token, ready) === "FAILED", "Closed capsule accepted a result");
  console.log("Media isolation, withdrawal, fallback, retries and cleanup passed with", sends, "signed requests");
} finally {
  cleanup({ contributions: true });
}
