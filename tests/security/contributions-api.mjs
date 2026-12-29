import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { check } from "./local-stack.mjs";
import { base, text, withContributors } from "./contribution-flow.mjs";

async function race(...writes) {
  const settled = await Promise.allSettled(writes);
  for (const result of settled) if (result.status === "rejected") throw result.reason;
  return settled.map((r) => r.value).sort((x,y) => x.status - y.status);
}

await withContributors(async ({ a,b,c,id,call,capsule,create,mine,edit,remove,progress,stack }) => {
  const db = stack.signedClient();
  async function fixture(query) {
    const { data, error } = await query;
    check(!error, "Local data fixture failed");
    return data;
  }
  const history = (item) => fixture(db.from("contribution_versions").select("*")
    .eq("contribution_id",item).order("version"));
  const path = base(id) + "/contributions";
  const key = randomUUID();
  const body = text(randomUUID());
  const update = { text: randomUUID(), version: 1, shareOnOpen: false };
  const other = await capsule(a);
  const initial = await progress(a,id);
  check(!initial.submittedCount && !initial.canOpen && !(await mine(a,id)).items.length, "Empty capsule");
  await create(null,id,body,401);
  await mine(null,id,401);
  await call(a,"POST",path,403,body,{ source: null, key });
  await call(a,"POST",path,400,body);
  await create(a,id,body,400,key + ",another");
  for (const bad of [text(""),text(" \n\t"),text("\0"),text("\ud800"),{ kind: "TEXT", text: body.text },
    { ...body, extra: true }, { ...body, owner_id: b.id }, { ...body, role: "ORGANIZER" },
    { ...body, status: "VALIDATED" }, { ...body, kind: "PHOTO" }, { ...body, uploadId: randomUUID() },
    { ...body, kind: "AUDIO", uploadId: "invalid" }]) await create(a,id,bad,400);
  await create(a,id,text("a".repeat(4001)),413);
  await create(a,id,text("😀".repeat(2000) + "x"),413);
  await create(c,id,body,404);
  await create(a,randomUUID(),body,404);
  const invisible = await mine(c,id,404);
  check(invisible.error.message === (await mine(c,randomUUID(),404,true)).error.message, "Existence leak");
  check((await progress(a,id)).version === initial.version, "Invalid writes changed progress");

  const [first,replay] = await race(create(a,id,body,201,key),create(a,id,body,201,key));
  const item = first.data.id;
  check(item === replay.data.id && (await progress(a,id)).version === initial.version + 1,
    "Concurrent replay duplicated work");
  const receipts = await fixture(db.from("contribution_receipts").select("*").eq("contribution_id",item));
  check(receipts.length === 1 && !JSON.stringify(receipts).includes(key)
    && !JSON.stringify(receipts).includes(body.text), "Invalid creation receipt");
  await stack.api({ name: "anon" }, "contribution_receipts?select=request_hash", 401);
  await create(a,id,{ ...body, shareOnOpen: false },409,key);
  await create(a,id,text(randomUUID()),409,key);
  const duplicate = (await create(a,id,body)).data.id;
  check(duplicate !== item, "Independent identical contributions must be possible");
  const [third,excess] = await race(...[1,2].map(() => create(a,id,text("😀".repeat(2000)),[201,429])));
  check(third.status === 201 && excess.status === 429, "Last slot race");
  await create(a,id,body,429);
  await create(a,id,body,201,key);
  const full = await progress(a,id);
  const items = (await mine(a,id)).items;
  check(items.length === 3 && items.some((i) => i.text === "😀".repeat(2000))
    && items.every((i,index) => !index || items[index-1].id < i.id)
    && JSON.stringify(items) === JSON.stringify((await mine(a,id,200,true)).items)
    && full.submittedCount === 1 && full.version === initial.version + 3 && !full.canOpen,
  "Incorrect limit, ordering, Unicode or progress");
  check(!(await mine(b,id)).items.length, "Participant read organizer's contributions");
  const bItem = (await create(b,id,text(randomUUID()),201,key)).data.id;
  const group = await progress(a,id);
  check(group.canOpen && group.submittedCount === 2 && !(await progress(b,id)).canOpen,
    "Wrong group eligibility");
  const filtered = await call(a,"GET",base(id) + "/mine?owner_id=" + encodeURIComponent(b.id),200);
  check(JSON.stringify(filtered.data.items) === JSON.stringify(items), "Organizer accessed member data");
  for (const [actor,target,which] of [[a,id,bItem],[c,id,item],[b,id,item],[a,other,item],[a,id,randomUUID()]]) {
    const denied = await edit(actor,target,which,{ ...update, version: 7 },404);
    check(denied.data.error.message === invisible.error.message, "Different denial for inaccessible edit");
    await remove(actor,target,which,404);
  }
  for (const method of ["PATCH","DELETE"]) {
    const input = method === "PATCH" ? update : undefined;
    await call(null,method,path + "/" + item,401,input);
    await call(a,method,path + "/" + item,403,input,{ source: null });
  }
  await call(a,"DELETE",path + "/" + item,400,{ owner_id: b.id });
  await edit(a,id,item,{ ...update, uploadId: randomUUID() },400);
  await edit(a,id,item,{ ...update, kind: "PHOTO" },400);
  await edit(a,id,item,{ ...update, text: "a".repeat(4001) },413);
  await edit(a,id,item,{ ...update, text: "😀".repeat(2000) + "x" },413);
  const edits = await race(edit(b,id,bItem,update,[200,409]),
    edit(b,id,bItem,{ ...update, text: randomUUID() },[200,409]));
  check(edits[0].data.version === 2 && edits[1].status === 409, "Lost update");
  await edit(b,id,bItem,update,409);
  const versions = await history(bItem);
  const current = (await mine(b,id)).items;
  const revised = await progress(a,id);
  check(versions.length === 2 && versions[0].share_on_open && !versions[1].share_on_open
    && current.length === 1 && current[0].version === 2 && current[0].text === versions[1].text
    && !revised.canOpen && revised.submittedCount === 2 && revised.version === group.version + 1,
  "Version history or consent mismatch");
  await edit(b,id,bItem,{ ...update, version: 2, shareOnOpen: true });
  check((await progress(a,id)).canOpen, "Consent not restored");
  await remove(b,id,bItem);
  await remove(b,id,bItem,404);
  await edit(b,id,bItem,update,404);
  const after = await progress(a,id);
  check(!after.canOpen && after.submittedCount === 1 && after.version === revised.version + 2
    && !(await mine(b,id)).items.length && (await history(bItem)).length === 3, "Withdrawal history");
  await remove(a,id,item);
  const marker = await progress(a,id);
  check((await create(a,id,body,201,key)).data.id === item
    && (await progress(a,id)).version === marker.version
    && !(await mine(a,id)).items.some((i) => i.id === item), "Replay restored content");
  const [withdrawn] = await fixture(db.from("contributions").select("*").eq("id",item));
  check(withdrawn.status === "WITHDRAWN" && withdrawn.withdrawn_at, "Missing withdrawal timestamp");
  await create(a,id,body);
  console.log("Validation, isolation, last slot 201/429, replay, edits 200/409 and withdrawal passed");

  // No upload API exists yet. Only the local service fixture can validate media.
  async function upload(owner, capsuleId, kind = "PHOTO", status = "VALIDATED", ttl = 120000) {
    const mime = kind === "PHOTO" ? "image/webp" : "audio/wav";
    const [record] = await fixture(db.from("media_uploads").insert({
      capsule_id: capsuleId, owner_id: owner.id, kind, declared_mime: mime, declared_bytes: 100,
      expires_at: new Date(Date.now() + ttl).toISOString(),
    }).select("id"));
    if (status !== "PENDING") await fixture(db.from("media_uploads").update({
      status, ...(status === "VALIDATED" && { validated_mime: mime, validated_bytes: 100,
        ...(kind === "AUDIO" && { duration_seconds: 3 }) }),
    }).eq("id", record.id));
    return record.id;
  }
  const photo = (uploadId) => ({ ...body, kind: "PHOTO", uploadId });
  const beforeMedia = await progress(a,other);
  const expired = await upload(a,other,"PHOTO","VALIDATED",2500);
  await delay(2600);
  const sound = await upload(a,other,"AUDIO");
  for (const ref of [expired,sound,randomUUID(),await upload(a,id),await upload(b,id),
    await upload(a,other,"PHOTO","PENDING"),await upload(a,other,"PHOTO","REJECTED")]) {
    await create(a,other,photo(ref),422);
  }
  // Same capsule and wrong owner, independent of the capsule-mismatch case.
  await create(b,id,photo(await upload(a,id)),422);
  check(!(await mine(a,other)).items.length && (await progress(a,other)).version === beforeMedia.version
    && !(await fixture(db.from("contributions").select("id").eq("capsule_id",other))).length,
  "Invalid media left partial writes");
  const valid = await upload(a,other);
  const image = (await create(a,other,photo(valid),201,key)).data;
  await create(a,other,{ ...photo(sound), kind: "AUDIO" });
  await edit(a,other,image.id,update);
  const saved = await history(image.id);
  check(saved.length === 2 && saved.every((v) => v.upload_id === valid)
    && (await mine(a,other)).items.some((i) => i.kind === "PHOTO" && i.version === 2), "Changed media");
  const member = (await create(b,id,body)).data;
  check((await progress(a,id)).canOpen, "Expected active author");
  await fixture(db.from("memberships").update({ revoked_at: new Date().toISOString() })
    .eq("user_id",b.id).eq("capsule_id",id));
  await mine(b,id,404);
  await create(b,id,body,404);
  await edit(b,id,member.id,update,404);
  const revoked = await progress(a,id);
  check(!revoked.canOpen && revoked.submittedCount === 1 && revoked.memberCount === 1, "Revoked author counted");
  await remove(b,id,member.id);
  const [membership] = await fixture(db.from("memberships").select("has_submitted")
    .eq("capsule_id",id).eq("user_id",b.id));
  check(!membership.has_submitted, "Revoked withdrawal did not update membership");
  for (const status of ["PROCESSING","OPENED","ARCHIVED"]) {
    const now = new Date().toISOString();
    await fixture(db.from("capsules").update({ status, ...(status === "OPENED" && { opened_at: now }),
      ...(status === "ARCHIVED" && { archived_at: now }) }).eq("id",other));
    await edit(a,other,image.id,{ ...update, version: 2 },409);
    await edit(c,other,image.id,update,404);
    await create(a,other,body,409);
  }
  await remove(a,other,image.id);
  check(!(await mine(a,other)).items.some((i) => i.id === image.id), "Withdrawn media readable");
  const logs = readFileSync(".next/dev/logs/next-development.log","utf8");
  check([body.text,update.text,key,a.cookie,b.cookie,c.cookie].every((value) => !logs.includes(value)),
    "Private test data in Next.js logs");
  console.log("Media checks, atomic failure, revocation, closed states and log privacy passed");
});
