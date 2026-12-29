// Run explicitly with Node 24 against the running Amplify local stack.
import { readFileSync } from "node:fs";
import { check, openStack } from "./local-stack.mjs";

const { run, digest, sql, signIn, api, cleanup } = openStack();
let capsule;

async function visibility(actor, role) {
  const rows = await api(actor, `capsules?id=eq.${capsule}&select=id,status,version`, 200);
  const members = await api(actor, `memberships?capsule_id=eq.${capsule}&select=user_id,role,has_submitted`, 200);
  if (role) {
    // 004 transitions on the first invitation, including direct fixture inserts.
    check(rows.length === 1 && rows[0].id === capsule && rows[0].status === "COLLECTING"
      && rows[0].version === 2, "Invalid capsule visibility or invitation transition");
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
    VALUES ('${id}', '${digest}', now() + interval '1 day');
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
  cleanup();
}
