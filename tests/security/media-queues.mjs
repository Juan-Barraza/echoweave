// Explicit Amplify local integration suite for migration 007. Run separately
// from other queue tests. Never run a generic claim through the live Data API.
import { readFileSync } from "node:fs";
import { check, openStack } from "./local-stack.mjs";

const { run, sql, runSqlSession, signIn, signedClient, cleanup } = openStack();
const db = signedClient();

async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  check(!error, "Fixture RPC failed: " + name);
  return data;
}

function uuid(value) {
  check(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value), "Expected fixture UUID");
  return value;
}

// A waits for B while holding both row locks. B must skip them, then wait
// for A's rollback. Advisory locks coordinate the test, never the queues.
function consumer(capsule, jobs, tasks, side) {
  const peer = side === 1 ? 2 : 1;
  const waitForPeer = `
    WHILE NOT EXISTS (
        SELECT FROM pg_catalog.pg_locks WHERE locktype = 'advisory' AND granted
          AND classid = barrier::oid AND objid = ${peer} AND objsubid = 2
          AND pid <> pg_backend_pid() AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
    ) LOOP
        IF clock_timestamp() >= deadline THEN RAISE EXCEPTION 'Consumer barrier timed out'; END IF;
        PERFORM pg_sleep(0.025);
    END LOOP;`;
  return `
    BEGIN ISOLATION LEVEL REPEATABLE READ;
    SET LOCAL lock_timeout = '15s';
    DO $race$
    DECLARE
        barrier integer := hashtext('${capsule}') & 2147483647;
        deadline timestamptz := clock_timestamp() + interval '15 seconds';
        job uuid;
        task uuid;
    BEGIN
        -- Guard and claims share a snapshot. Later commits are invisible.
        IF current_setting('transaction_isolation') <> 'repeatable read' OR EXISTS (
            SELECT FROM public.processing_jobs j JOIN public.media_uploads u ON u.id = j.upload_id
            WHERE j.state IN ('PENDING','RETRY','RUNNING') AND u.capsule_id <> '${capsule}'
        ) OR EXISTS (
            SELECT FROM public.cleanup_tasks t JOIN public.media_uploads u ON u.id = t.upload_id
            WHERE t.state IN ('PENDING','RETRY','RUNNING') AND u.capsule_id <> '${capsule}'
        ) THEN RAISE EXCEPTION 'Unrelated work in snapshot'; END IF;

        ${side === 2 ? waitForPeer : ""}
        SELECT job_id INTO STRICT job FROM public.claim_media_job(60);
        SELECT task_id INTO STRICT task FROM public.claim_media_cleanup(60);
        IF job IS DISTINCT FROM '${jobs[side - 1]}'::uuid OR task IS DISTINCT FROM '${tasks[side - 1]}'::uuid THEN
            RAISE EXCEPTION 'Unexpected claim order';
        END IF;
        PERFORM pg_advisory_xact_lock(barrier,${side});
        ${side === 1 ? waitForPeer : "PERFORM pg_advisory_xact_lock(barrier,1);"}
    END;
    $race$;
    ROLLBACK;`;
}

try {
  const [queues] = sql(`SELECT NOT EXISTS (SELECT FROM public.processing_jobs WHERE state IN ('PENDING','RETRY','RUNNING'))
    AND NOT EXISTS (SELECT FROM public.cleanup_tasks WHERE state IN ('PENDING','RETRY','RUNNING')) AS idle`);
  check(queues.idle === "t" || queues.idle === true, "Unrelated work present. Run against an idle local backend.");
  const author = await signIn("Queue");
  const integrity = readFileSync(new URL("./media-queues.sql", import.meta.url), "utf8");
  sql(integrity.replaceAll(":author", author.id));
  console.log("Generic queue integrity and lease limits passed with rollback");

  const capsule = uuid(await rpc("create_capsule_with_organizer", {
    p_organizer_id: author.id, p_display_name: "A", p_title: run, p_prompt: "Queue test?",
  }));
  const scope = { p_capsule_id: capsule, p_owner_id: author.id };
  const jobs = [];
  const tasks = [];
  for (const key of ["first", "second"]) {
    const reserve = async suffix => {
      const [row] = await rpc("reserve_media_upload", {
        ...scope, p_key: key + suffix, p_kind: "AUDIO", p_mime: "audio/wav", p_bytes: 800,
        p_expires_at: new Date(Date.now() + 600_000).toISOString(),
      });
      return uuid(row.upload_id);
    };
    jobs.push(uuid(await rpc("complete_media_upload", { ...scope, p_upload_id: await reserve("-job") })));
    const abandoned = await reserve("-cleanup");
    await rpc("cancel_media_upload", { ...scope, p_upload_id: abandoned });
    const { data, error } = await db.from("cleanup_tasks").select("id")
      .eq("upload_id", abandoned).eq("target", "ORIGINAL");
    check(!error && data.length === 1, "Missing cleanup fixture");
    tasks.push(uuid(data[0].id));
  }

  for (const [table, ids] of [["processing_jobs", jobs], ["cleanup_tasks", tasks]]) {
    const { error } = await db.from(table).update({
      state: "RUNNING", attempts: 1, claim_token: capsule,
      lease_until: new Date(Date.now() + 3_600_000).toISOString(),
    }).eq("id", ids[0]);
    check(error?.code === "22023", "Raw service update bypassed lease limit");
  }

  const consumers = await Promise.allSettled([1, 2].map(side =>
    runSqlSession(consumer(capsule, jobs, tasks, side))));
  for (const outcome of consumers) if (outcome.status === "rejected") throw outcome.reason;
  for (const [table, ids] of [["processing_jobs", jobs], ["cleanup_tasks", tasks]]) {
    const { data, error } = await db.from(table).select("attempts,state").in("id", ids);
    check(!error && data.length === 2 && data.every(row => !row.attempts && row.state === "PENDING"),
      "Claim escaped rollback");
  }
  console.log("Two overlapping generic consumers claimed distinct jobs and cleanup tasks");
} finally {
  cleanup({ contributions: true });
}
