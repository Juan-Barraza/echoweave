import { afterEach, expect, it, vi } from "vitest";
import { getMockProgress } from "@/server/mock-progress";
import sample from "@/mocks/dos-muelles.json";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllEnvs());

it.each([
  ["production", "true"],
  ["test", "true"],
  ["development", undefined],
  ["development", "false"],
] as const)("keeps fixtures disabled in %s with flag %s", async (env, flag) => {
  vi.stubEnv("NODE_ENV", env);
  vi.stubEnv("ECHOWEAVE_MOCK", flag);
  expect(await getMockProgress()).toBeNull();
});

it("projects only progress after explicit development opt-in", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("ECHOWEAVE_MOCK", "true");
  expect(await getMockProgress()).toEqual(sample.progress);
});
