// Node 24 only. No default AWS credential chain, no deployed endpoints.
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { check, openStack } from "./local-stack.mjs";

const { origin, run, digest, request, signIn, api, cleanup } = openStack();
let signedRequests = 0;
const service = createClient(origin, {
  // The SDK replaces this provider with its own placeholders on loopback.
  awsCredentialsProvider: async () => { throw new Error("Non-local signing refused"); },
  db: { retry: false },
  global: {
    fetch(input, init) {
      const headers = new Headers(init?.headers ?? input.headers);
      const auth = headers.get("authorization") ?? "";
      check(auth.startsWith("AWS4-HMAC-SHA256 Credential=")
        && auth.includes("/amplifygen3/aws4_request")
        && auth.includes("SignedHeaders=") && /Signature=[a-f0-9]{64}$/.test(auth)
        && headers.has("x-amz-date") && !headers.has("apikey"), "Expected SDK SigV4");
      signedRequests++;
      return request(input, init);
    },
  },
});

async function signed(label, query, expected = 200, code) {
  const before = signedRequests;
  const { data, status, error } = await query;
  const safeCode = /^[A-Z0-9_]{1,40}$/.test(error?.code) ? error.code : "";
  console.log(`service_role ${label} HTTP ${status} ${safeCode}`.trim());
  check(signedRequests === before + 1, `${label}: expected one signed request`);
  check(status === expected && (code ? error?.code === code : !error), `${label}: unexpected response`);
  return data;
}

const rpc = "create_capsule_with_organizer";
const args = (actor) => ({
  p_organizer_id: actor.id, p_display_name: actor.name, p_title: run, p_prompt: "Local test?",
});

try {
  const owner = await signIn("A");
  const outsider = await signIn("C");
  check(owner.id !== outsider.id, "Expected independent sessions");

  const id = await signed("POST RPC", service.rpc(rpc, args(owner)));
  check(typeof id === "string" && /^[a-f0-9-]{36}$/.test(id), "Expected capsule UUID");
  const capsules = () => service.from("capsules").select("id,organizer_id,title,status,version")
    .eq("id", id);
  const members = () => service.from("memberships").select("user_id,role,revoked_at")
    .eq("capsule_id", id);
  const rows = await signed("GET capsules", capsules());
  check(rows.length === 1 && rows[0].id === id && rows[0].organizer_id === owner.id
    && rows[0].title === run && rows[0].status === "DRAFT" && rows[0].version === 1,
    "Expected one new draft");
  const group = await signed("GET memberships", members());
  check(group.length === 1 && group[0].user_id === owner.id && group[0].role === "ORGANIZER"
    && group[0].revoked_at === null, "Expected exactly one active organizer");

  await signed("POST invitations", service.from("invitations").insert({
    capsule_id: id, token_hash: digest, expires_at: new Date(Date.now() + 3600000).toISOString(),
  }), 201);
  const invites = () => service.from("invitations").select("id,token_hash").eq("capsule_id", id);
  const invitations = await signed("GET invitations", invites());
  check(invitations.length === 1 && invitations[0].token_hash === digest, "Expected private invitation");

  const invitePath = `invitations?capsule_id=eq.${id}&select=id,token_hash`;
  await api({ name: "anon" }, invitePath, 401);
  await api(owner, invitePath, 403);
  const capsulePath = `capsules?id=eq.${id}&select=id,status`;
  const visible = await api(owner, capsulePath, 200);
  check(visible.length === 1 && visible[0].id === id && visible[0].status === "DRAFT", "Owner cannot read draft");
  check((await api(outsider, capsulePath, 200)).length === 0, "Outsider saw draft");
  await api(outsider, `rpc/${rpc}`, 403, "POST", args(outsider));

  await signed("DELETE invitations", service.from("invitations").delete()
    .eq("capsule_id", id).eq("id", invitations[0].id), 403, "42501");
  await signed("DELETE memberships", service.from("memberships").delete()
    .eq("capsule_id", id).eq("user_id", owner.id), 403, "42501");
  await signed("DELETE capsules", service.from("capsules").delete().eq("id", id), 403, "42501");
  check((await signed("GET retained invitation", invites())).length === 1, "Invitation disappeared");
  check((await signed("GET retained organizer", members())).length === 1, "Membership disappeared");
  check((await signed("GET retained draft", capsules())).length === 1, "Capsule disappeared");

  // The capsule insert succeeds first. A blank display name fails the membership insert.
  await signed("POST invalid RPC", service.rpc(rpc, {
    ...args(outsider), p_display_name: " ",
  }), 400, "23514");
  const partial = await signed("GET failed organizer capsules",
    service.from("capsules").select("id").eq("organizer_id", outsider.id));
  const orphan = await signed("GET failed organizer memberships",
    service.from("memberships").select("capsule_id").eq("user_id", outsider.id));
  check(partial.length === 0 && orphan.length === 0, "Partial RPC result");
  console.log(`Passed with ${signedRequests} SDK-signed Data API requests`);
} finally {
  cleanup();
}
