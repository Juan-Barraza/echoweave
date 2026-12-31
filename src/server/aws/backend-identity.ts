import "server-only";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { HttpError } from "../http/errors";

const branchArn = /^arn:(aws|aws-cn|aws-us-gov):amplifygen3:([a-z]{2}(?:-[a-z]+)+-\d+):(\d{12}):app\/([^/]+)\/environment\/(preview|production)\/branch\/([^/]+)$/;
const appName = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38}[A-Za-z0-9])?$/;
const branchName = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/;
const branchOrigin = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+backend\.amplify\.app\/?$/;

// GetBranch uses the backend branch name, which can differ from the Git ref.
export function parseBackendBranchArn(arn: string | undefined) {
  const match = arn && arn.length <= 512 && branchArn.exec(arn);
  if (!match) throw new HttpError("UNAVAILABLE");
  const [, partition, region, accountId, application, environment, branch] = match;
  const regionPartition = region.startsWith("cn-") ? "aws-cn"
    : region.startsWith("us-gov-") ? "aws-us-gov" : "aws";
  if (partition !== regionPartition || !appName.test(application) || !branchName.test(branch)) {
    throw new HttpError("UNAVAILABLE");
  }
  return { partition, region, accountId, application, environment, branch };
}

export function deployedBackend() {
  const backend = parseBackendBranchArn(process.env.AMPLIFY_BACKEND_BRANCH_ARN);
  if (process.env.NODE_ENV !== "production" || process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD ||
      process.env.AWS_PROFILE || process.env.AWS_DEFAULT_PROFILE ||
      !branchOrigin.test(process.env.AMPLIFY_BACKEND_URL ?? "") ||
      backend.region !== (process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION)) {
    throw new HttpError("UNAVAILABLE");
  }
  return backend;
}

// Local signing requires positive loopback evidence. An optional deployment
// marker can veto local mode but never establishes the deployed identity.
export function isLocalBackend() {
  const port = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d{1,5})\/?$/
    .exec(process.env.AMPLIFY_BACKEND_URL ?? "")?.[1];
  return (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") &&
    process.env.AMPLIFY_BACKEND_BRANCH_ARN === undefined && !process.env.AMPLIFY_DEPLOYMENT_ID &&
    Number(port) > 0 && Number(port) <= 65535;
}
