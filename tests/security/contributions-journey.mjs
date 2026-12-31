// Real HTTP from registration through logout. SQL is used only by the harness
// to reserve isolated test identities and clean up the run.
import { randomUUID } from "node:crypto";
import { check } from "./local-stack.mjs";
import { text, withContributors } from "./contribution-flow.mjs";

await withContributors(async ({ a,b,c,id,create,mine,edit,remove,progress }) => {
  const first = text(randomUUID());
  const second = text(randomUUID());
  const own = (await create(a,id,first)).data;
  const other = (await create(b,id,second)).data;
  const left = (await mine(a,id)).items;
  const right = (await mine(b,id)).items;
  check(left.length === 1 && left[0].id === own.id && left[0].text === first.text
    && right.length === 1 && right[0].id === other.id && right[0].text === second.text, "Isolation");
  await mine(c,id,404);
  const start = await progress(a,id);
  const participant = await progress(b,id);
  check(start.submittedCount === 2 && start.canOpen && participant.submittedCount === 2
    && !participant.canOpen && participant.version === start.version, "Opening permissions");
  for (const [version, consent] of [[1,false],[2,true]]) {
    const result = await edit(b,id,other.id,{ text: second.text, shareOnOpen: consent, version });
    const state = await progress(a,id);
    check(result.data.version === version + 1 && state.canOpen === consent
      && state.submittedCount === 2 && state.version === start.version + version, "Consent revision");
  }
  await remove(b,id,other.id);
  const end = await progress(a,id);
  check(!end.canOpen && end.submittedCount === 1 && end.version === start.version + 3
    && !(await mine(b,id)).items.length, "Withdrawal");
  console.log("A/B isolation, C denied, consent true/false/true, withdrawal 2 -> 1 passed");
});
