import { it, expect, vi, afterEach } from "vitest";
import { wav } from "@/features/media/audio";
import { attempts, read } from "@/features/capsules/api";
afterEach(() => {
  vi.unstubAllGlobals();
});
it("encodes saturated signed mono PCM at 16 kHz for one minute", async () => {
  const samples = new Float32Array(960000);
  samples.set([-2, 0, 2]);
  const blob = wav(samples);
  const view = new DataView(await blob.arrayBuffer());
  expect(blob.type).toBe("audio/wav");
  expect(blob.size).toBe(1920044);
  expect(view.getUint32(24, true)).toBe(16000);
  expect([20, 22, 34, 44, 46, 48].map((offset) => view.getInt16(offset, true))).toEqual([
    1, 1, 16, -32768, 0, 32767,
  ]);
});
it("reuses the attempt only after failure with identical data", async () => {
  const keys: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_, options) => {
      keys.push(options.headers["Idempotency-Key"]);
      if (keys.length === 1) throw Error();
      return Response.json({ id: "c", version: 1, status: "DRAFT" });
    }),
  );
  const send = attempts();
  const create = () => send("createCapsule", "capsules", { title: "Día", prompt: "Dónde" });
  await expect(create()).rejects.toThrow();
  await create();
  await create();
  expect(keys[0]).toBe(keys[1]);
  expect(keys[1]).not.toBe(keys[2]);
});
it("rejects private fields in progress", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({
      id: "c",
      title: "T",
      prompt: "P",
      version: 1,
      status: "DRAFT",
      memberCount: 1,
      submittedCount: 0,
      canOpen: false,
      fragments: ["private"],
    }),
  );
  await expect(read("progress", "capsules/c/progress")).rejects.toThrow();
});
it("does not send malformed inputs or reuse keys after edits", async () => {
  const keys: string[] = [];
  vi.stubGlobal("fetch", async (_: string, options: RequestInit) => {
    keys.push(new Headers(options.headers).get("Idempotency-Key")!);
    return new Response(null, { status: 503 });
  });
  const send = attempts();
  for (const text of ["", "one", "two"]) {
    await expect(
      send("contribute", "capsules/id/contributions", { text, shareOnOpen: false, kind: "TEXT" }),
    ).rejects.toThrow();
  }
  expect(keys).toHaveLength(2);
  expect(new Set(keys).size).toBe(2);
});
