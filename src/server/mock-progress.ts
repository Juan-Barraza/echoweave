import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ProgressSchema, type Progress } from "@/contracts/v1";

export async function getMockProgress(): Promise<Progress | null> {
  if (process.env.NODE_ENV !== "development" || process.env.ECHOWEAVE_MOCK !== "true") {
    return null;
  }

  const file = join(process.cwd(), "src/mocks/dos-muelles.json");
  const fixture = JSON.parse(await readFile(file, "utf8"));
  return ProgressSchema.parse(fixture.progress);
}
