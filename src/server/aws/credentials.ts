import "server-only";
import type { AwsCredentialsProvider } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { HttpError } from "../http/errors";
import { deployedBackend } from "./backend-identity";

export function temporaryCredentials(
  factory: () => AwsCredentialsProvider = fromNodeProviderChain,
): AwsCredentialsProvider {
  let chain: AwsCredentialsProvider | undefined;
  return async () => {
    deployedBackend();
    try {
      const provider = chain ??= factory();
      const identity = await provider();
      const { accessKeyId, secretAccessKey, sessionToken, expiration } = identity;
      // The Node chain renews expiring identities but memoizes undated ones forever.
      if (!expiration && chain === provider) chain = undefined;
      if (!accessKeyId.trim() || !secretAccessKey.trim() || !sessionToken?.trim() ||
          (expiration !== undefined && !(expiration.getTime() > Date.now()))) {
        throw new HttpError("UNAVAILABLE");
      }
      return identity;
    } catch {
      chain = undefined;
      throw new HttpError("UNAVAILABLE");
    }
  };
}

export const runtimeCredentials = temporaryCredentials();
