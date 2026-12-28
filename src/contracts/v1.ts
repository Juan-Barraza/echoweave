import { z } from "zod";

// Proposed v1. HTTP shapes are strict to prevent extra fields crossing boundaries.
const nonBlank = z.string().regex(/\S/);
const id = nonBlank;
const version = z.int().positive();
const text = nonBlank.max(4000);
const expiresAt = z.iso.datetime();
const empty = z.strictObject({});
const mediaKind = z.enum(["AUDIO", "PHOTO"]);
const kind = z.enum(["TEXT", "AUDIO", "PHOTO"]);
const seconds = z.number().min(0).max(60);
const category = z.enum(["COINCIDENCE", "ADDITIONAL_DETAIL", "DIFFERENT_VERSIONS"]);

export const CapsuleStatusSchema = z.enum([
  "DRAFT", "COLLECTING", "PROCESSING", "OPENED", "ARCHIVED",
]);
export type CapsuleStatus = z.infer<typeof CapsuleStatusSchema>;

export const ErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.enum([
      "INVALID_INPUT", "UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND", "CONFLICT",
      "INVITE_GONE", "TOO_LARGE", "INVALID_MEDIA", "QUOTA", "UNAVAILABLE",
    ]),
    message: nonBlank,
    requestId: id,
  }),
});
export type ApiError = z.infer<typeof ErrorSchema>;

export const ProgressSchema = z.strictObject({
  id, title: nonBlank, prompt: nonBlank, status: CapsuleStatusSchema, version,
  submittedCount: z.int().nonnegative(),
  memberCount: z.int().min(1).max(6),
  canOpen: z.boolean(),
}).refine((p) => p.submittedCount <= p.memberCount, { path: ["submittedCount"] })
  .refine((p) => !p.canOpen || p.status === "DRAFT" || p.status === "COLLECTING",
    { path: ["canOpen"] });
export type Progress = z.infer<typeof ProgressSchema>;

export const FragmentSchema = z.strictObject({
  id, sourceId: id, sourceVersion: version, author: nonBlank, kind, quote: text,
  startSec: seconds.optional(), endSec: seconds.optional(),
}).refine((f) =>
  (f.startSec === undefined && f.endSec === undefined) ||
  (f.kind === "AUDIO" && f.startSec !== undefined && f.endSec !== undefined &&
    f.startSec < f.endSec), { message: "Expected a complete audio interval" });
export type Fragment = z.infer<typeof FragmentSchema>;

export const EpisodeSchema = z.strictObject({
  id, title: nonBlank, fragments: z.array(FragmentSchema),
});
export type Episode = z.infer<typeof EpisodeSchema>;

export const ConnectionSchema = z.strictObject({
  id, episodeId: id, leftId: id, rightId: id, category, rationale: nonBlank,
});
export type Connection = z.infer<typeof ConnectionSchema>;

function uniqueIds(items: { id: string }[]) {
  return new Set(items.map((item) => item.id)).size === items.length;
}

export const RevealSchema = z.strictObject({
  id, version, status: z.enum(["OPENED", "ARCHIVED"]), mode: z.enum(["AI", "MANUAL"]),
  episodes: z.array(EpisodeSchema),
  connections: z.array(ConnectionSchema),
}).superRefine(({ mode, episodes, connections }, ctx) => {
  if (mode === "MANUAL" && connections.length > 0) {
    ctx.addIssue({ code: "custom", path: ["connections"], message: "Manual mode has no connections" });
  }
  const episodeByFragment = new Map<string, string>();
  for (const episode of episodes) {
    for (const fragment of episode.fragments) {
      if (episodeByFragment.has(fragment.id)) {
        ctx.addIssue({ code: "custom", path: ["episodes"], message: "Duplicate fragment" });
      }
      episodeByFragment.set(fragment.id, episode.id);
    }
  }
  if (!uniqueIds(episodes) || !uniqueIds(connections)) {
    ctx.addIssue({ code: "custom", message: "Duplicate episode or connection" });
  }
  connections.forEach(({ episodeId, leftId, rightId }, i) => {
    if (leftId === rightId || episodeByFragment.get(leftId) !== episodeId ||
        episodeByFragment.get(rightId) !== episodeId) {
      ctx.addIssue({ code: "custom", path: ["connections", i], message: "Invalid episode references" });
    }
  });
});
export type Reveal = z.infer<typeof RevealSchema>;

export const UploadSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("PHOTO"), mime: z.enum(["image/jpeg", "image/png", "image/webp"]),
    bytes: z.int().positive().max(5_000_000),
  }),
  z.strictObject({
    kind: z.literal("AUDIO"), mime: z.literal("audio/wav"), bytes: z.int().positive().max(2_000_000),
  }),
]);
export type Upload = z.infer<typeof UploadSchema>;

const editable = { text, shareOnOpen: z.boolean() };
export const ContributionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("TEXT"), ...editable }),
  z.strictObject({ kind: mediaKind, ...editable, uploadId: id }),
]);
export type Contribution = z.infer<typeof ContributionSchema>;

const created = { id, version: z.literal(1) };
export const QuestionResultSchema = z.strictObject({ question: nonBlank.nullable() });
export type QuestionResult = z.infer<typeof QuestionResultSchema>;

// Named by operation. A 204 response has no payload to parse.
export const Requests = {
  createCapsule: z.strictObject({ title: nonBlank, prompt: nonBlank }),
  createInvite: z.strictObject({ expiresInHours: z.literal(24) }),
  acceptInvite: z.strictObject({ token: nonBlank }),
  upload: UploadSchema,
  completeUpload: empty,
  question: z.strictObject({ text }),
  contribute: ContributionSchema,
  editContribution: z.strictObject({ ...editable, version }),
  open: z.strictObject({ version }),
  unlink: empty,
};

export const Responses = {
  createCapsule: z.strictObject({ ...created, status: z.literal("DRAFT") }),
  listCapsules: z.strictObject({
    items: z.array(z.strictObject({ id, title: nonBlank, status: CapsuleStatusSchema, version })),
  }),
  createInvite: z.strictObject({ inviteUrl: z.httpUrl(), expiresAt }),
  acceptInvite: z.strictObject({ capsuleId: id, role: z.literal("MEMBER") }),
  progress: ProgressSchema,
  upload: z.strictObject({ uploadId: id, putUrl: z.httpUrl(), contentType: nonBlank, expiresAt }),
  completeUpload: z.strictObject({ jobId: id }),
  job: z.strictObject({
    state: z.enum(["PENDING", "READY", "FAILED"]),
    transcript: nonBlank.optional(), retryable: z.boolean().optional(),
  }),
  question: QuestionResultSchema,
  contribute: z.strictObject(created),
  mine: z.strictObject({ items: z.array(z.strictObject({ id, version, kind, ...editable })) }),
  editContribution: z.strictObject({ id, version }),
  open: z.strictObject({ status: z.literal("PROCESSING"), version }),
  reveal: RevealSchema,
  source: z.strictObject({ kind, text, url: z.httpUrl().optional(), expiresAt: expiresAt.optional() })
    .refine((s) => (s.url === undefined) === (s.expiresAt === undefined)),
};
export type RequestBody<K extends keyof typeof Requests> = z.infer<(typeof Requests)[K]>;
export type ResponseBody<K extends keyof typeof Responses> = z.infer<(typeof Responses)[K]>;

// Internal only. These inputs never belong in public responses or client props.
export const WordSchema = z.strictObject({ text: nonBlank, startSec: seconds, endSec: seconds })
  .refine((word) => word.startSec < word.endSec);
export type Word = z.infer<typeof WordSchema>;

export const AnalysisInputSchema = z.strictObject({
  capsuleId: id, snapshotVersion: version, prompt: nonBlank,
  sources: z.array(z.strictObject({
    id, version, authorId: id, author: nonBlank, kind, text,
    words: z.array(WordSchema).optional(),
  }).refine((source) => !source.words || source.kind === "AUDIO")).refine(uniqueIds),
  blockedPairs: z.array(z.strictObject({ leftId: id, rightId: id })
    .refine((pair) => pair.leftId !== pair.rightId)),
});
export type AnalysisInput = z.infer<typeof AnalysisInputSchema>;

export const QuestionInputSchema = z.strictObject({ prompt: nonBlank, text });
export type QuestionInput = z.infer<typeof QuestionInputSchema>;
export const MediaInputSchema = z.strictObject({ bucket: nonBlank, key: nonBlank, kind: mediaKind, mime: nonBlank });
export type MediaInput = z.infer<typeof MediaInputSchema>;
export const MediaResultSchema = z.strictObject({
  valid: z.boolean(), transcript: nonBlank.optional(),
  words: z.array(WordSchema).optional(), reason: nonBlank.optional(),
});
export type MediaResult = z.infer<typeof MediaResultSchema>;

export const HandlerEventSchema = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("ANALYZE"), payload: AnalysisInputSchema }),
  z.strictObject({ operation: z.literal("QUESTION"), payload: QuestionInputSchema }),
  z.strictObject({ operation: z.literal("MEDIA"), payload: MediaInputSchema }),
]);
export type HandlerEvent = z.infer<typeof HandlerEventSchema>;

function pairKey(a: string, b: string) {
  return JSON.stringify([a, b].sort());
}

// Validate against an approved snapshot on the server. Current access must be checked separately.
export function revealFor(input: AnalysisInput) {
  const sources = new Map(input.sources.map((s) => [s.id, s]));
  const blocked = new Set(input.blockedPairs.map((p) => pairKey(p.leftId, p.rightId)));

  return RevealSchema.superRefine((reveal, ctx) => {
    if (reveal.id !== input.capsuleId || reveal.version !== input.snapshotVersion) {
      ctx.addIssue({ code: "custom", message: "Wrong capsule or snapshot" });
    }
    const fragments = new Map<string, Fragment>();
    reveal.episodes.forEach((episode, i) => {
      episode.fragments.forEach((fragment, j) => {
        fragments.set(fragment.id, fragment);
        const source = sources.get(fragment.sourceId);
        const path = ["episodes", i, "fragments", j];
        if (!source || source.version !== fragment.sourceVersion ||
            source.kind !== fragment.kind || source.author !== fragment.author ||
            !source.text.includes(fragment.quote)) {
          ctx.addIssue({ code: "custom", path, message: "Quote does not match the approved source" });
          return;
        }
        if (fragment.startSec !== undefined && fragment.endSec !== undefined) {
          const words = source.words ?? [];
          const first = words.findIndex((w) => w.startSec === fragment.startSec);
          const last = words.findIndex((w) => w.endSec === fragment.endSec);
          if (first < 0 || last < first ||
              words.slice(first, last + 1).map((w) => w.text).join(" ") !== fragment.quote) {
            ctx.addIssue({ code: "custom", path, message: "Unverified audio interval" });
          }
        }
      });
    });
    reveal.connections.forEach((connection, i) => {
      const left = fragments.get(connection.leftId);
      const right = fragments.get(connection.rightId);
      if (left && right && blocked.has(pairKey(left.sourceId, right.sourceId))) {
        ctx.addIssue({ code: "custom", path: ["connections", i], message: "Blocked pair" });
      }
    });
  });
}
