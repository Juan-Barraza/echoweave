import "server-only";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { HttpError } from "../http/errors";
import { deployedBackend } from "./backend-identity";
import { runtimeCredentials } from "./credentials";

const ttlMs = 60_000;

export function decodeSigningKey(value: unknown) {
  if (typeof value !== "string" || !/^[a-fA-F0-9]{64}$/.test(value)) {
    throw new HttpError("UNAVAILABLE");
  }
  return Buffer.from(value, "hex");
}

async function readCurrent(arn: string, region: string) {
  const client = new SecretsManagerClient({
    region, credentials: runtimeCredentials, ignoreConfiguredEndpointUrls: true, maxAttempts: 2,
  });
  try {
    const result = await client.send(
      new GetSecretValueCommand({ SecretId: arn, VersionStage: "AWSCURRENT" }),
      { abortSignal: AbortSignal.timeout(5_000) },
    );
    if (result.SecretBinary !== undefined || (result.ARN !== undefined && result.ARN !== arn) ||
        (result.VersionStages !== undefined && !result.VersionStages.includes("AWSCURRENT"))) {
      throw new HttpError("UNAVAILABLE");
    }
    return decodeSigningKey(result.SecretString);
  } finally {
    client.destroy();
  }
}

// Keep at most one entry per process. A pending read is shared only for its ARN.
type Entry = { arn: string; key: Promise<Buffer>; expiresAt: number };
let cached: Entry | undefined;

export async function deployedInvitationKey() {
  const { partition, region, accountId, environment } = deployedBackend();
  const arn = process.env.ECHOWEAVE_INVITE_SIGNING_SECRET_ARN;
  const prefix = `arn:${partition}:secretsmanager:${region}:${accountId}:secret:echoweave/${environment}/invitations/signing-key-`;
  if (!arn?.startsWith(prefix) || !/^[A-Za-z0-9]{6}$/.test(arn.slice(prefix.length))) {
    throw new HttpError("UNAVAILABLE");
  }

  if (!cached || cached.arn !== arn || Date.now() >= cached.expiresAt) {
    const entry: Entry = { arn, key: readCurrent(arn, region), expiresAt: Date.now() + ttlMs };
    cached = entry;
    entry.key = entry.key.catch(() => {
      if (cached === entry) cached = undefined;
      throw new HttpError("UNAVAILABLE");
    });
  }
  return Buffer.from(await cached.key);
}
