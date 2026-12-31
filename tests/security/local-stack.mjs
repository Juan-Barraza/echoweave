import { createClient } from "@aws-amplifygen3/backend-client-js";
import { execFile, execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { devNull } from "node:os";
import { promisify } from "node:util";

export function check(condition, label) {
  if (!condition) throw new Error(label);
}

// Do not inherit AWS profiles, credential providers or proxy settings in the CLI.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(AWS_|AMPLIFY_|HTTP_PROXY$|HTTPS_PROXY$|ALL_PROXY$|DOCKER_HOST$|DOCKER_CONTEXT$)/i.test(key)));
env.AWS_CONFIG_FILE = devNull;
env.AWS_SHARED_CREDENTIALS_FILE = devNull;
env.AWS_EC2_METADATA_DISABLED = "true";

function local(args, input = "") {
  try {
    const result = execFileSync("aws", ["amplifygen3", "local", ...args, "--output", "json"], {
      env, encoding: "utf8", input, stdio: "pipe", timeout: 30000, windowsHide: true,
    });
    return result.trim() ? JSON.parse(result) : null;
  } catch {
    // CLI errors can include SQL, identities or connection details.
    throw new Error(`Local CLI failed: ${args.slice(0, 2).join(" ")}`);
  }
}

export function loopbackOrigin(endpoint) {
  check(typeof endpoint === "string" && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d+\/?$/.test(endpoint),
    "Expected a local HTTP endpoint with an explicit port");
  const url = new URL(endpoint);
  // Pin localhost to loopback without relying on DNS or hosts-file resolution.
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  return url.origin;
}

export function frontendOrigin() {
  const { frontend_server: frontend } = JSON.parse(readFileSync("amplify.local.json", "utf8")).local;
  check(Number.isInteger(frontend?.port), "Expected the Amplify local frontend");
  const origin = `http://localhost:${frontend.port}`;
  loopbackOrigin(origin);
  return origin;
}

export function openStack() {
  const config = JSON.parse(readFileSync("amplify.local.json", "utf8"));
  const origin = loopbackOrigin(config.local.endpoint);
  check(!process.execArgv.includes("--use-env-proxy") && process.env.NODE_USE_ENV_PROXY !== "1"
    && !process.env.NODE_OPTIONS?.includes("--use-env-proxy"), "Disable Node environment proxies");
  const { endpoint, publishable_key: apikey, services } = local(["status"]).data;
  check(origin === loopbackOrigin(endpoint) && apikey && services.auth === "healthy"
    && services.db === "healthy" && services.gateway === "healthy", "Expected a healthy local Amplify stack");

  const run = randomUUID();
  const digest = createHash("sha256").update(randomBytes(32)).digest("hex");
  const accounts = [];
  const identities = [];
  const sql = (statement) => local(["db", "query", statement]);
  // Independent CLI sessions let rollback-only tests overlap real row locks.
  async function runSqlSession(statement) {
    try {
      await promisify(execFile)("aws", ["amplifygen3", "local", "db", "query", statement, "--output", "json"], {
        env, encoding: "utf8", timeout: 45000, windowsHide: true,
      });
    } catch {
      throw new Error("Local SQL session failed");
    }
  }
  const registrations = [];

  function registrationEmail(suffix) {
    check(/^[a-z]+$/.test(suffix), "Expected test account suffix");
    const email = `ew-${run}-${suffix}@example.com`;
    const lookup = () => sql(`SELECT id FROM auth."user" WHERE email = '${email}'`)[0]?.id;
    check(!lookup(), "Test address already exists");
    registrations.push({ email, lookup });
    return email;
  }

  function request(input, options) {
    const url = new URL(input instanceof Request ? input.url : input, origin);
    check(url.origin === origin && !url.username && !url.password, "Refusing unexpected destination");
    return fetch(input instanceof Request ? input : url, {
      ...options, redirect: "error", signal: AbortSignal.timeout(10000),
    });
  }

  function signedClient(onSigned = () => {}) {
    return createClient(origin, {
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
          onSigned();
          return request(input, init);
        },
      },
    });
  }

  async function signIn(name) {
    const email = `ew-${run}-${name.toLowerCase()}@example.com`;
    const password = randomBytes(32).toString("base64url");
    local(["backend", "user", "create", "--email", email, "--name", name, "--email-verified"], password);
    accounts.push(email);
    const login = await request("/auth/sign-in/email", {
      method: "POST", headers: { apikey, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    check(login.ok, `${name}: login HTTP ${login.status}`);
    const { user } = await login.json();
    check(user.email === email && typeof user.id === "string" && /^[a-zA-Z0-9_-]+$/.test(user.id), "Unexpected test identity");
    const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const session = await request("/auth/token", { headers: { apikey, cookie } });
    check(session.ok, `${name}: token HTTP ${session.status}`);
    const { token } = await session.json();
    check(token, "Missing local session");
    identities.push(user.id);
    return { name, id: user.id, token, cookie };
  }

  async function api(actor, path, status, method = "GET", body) {
    const headers = { apikey, "Content-Type": "application/json" };
    if (actor.token) headers.Authorization = `Bearer ${actor.token}`;
    const response = await request(`/rest/${path}`, { method, headers, body: JSON.stringify(body) });
    const label = `${actor.name} ${method} ${path.split("?")[0]} HTTP ${response.status}`;
    check(response.status === status, label);
    const data = await response.json();
    if (status === 200) check(Array.isArray(data), label);
    else check(data.code === "42501", `${label} expected permission denial`);
    console.log(label, status === 200 ? `rows=${data.length}` : "42501");
    return data;
  }

  function cleanup({ contributions = false, invitations = false } = {}) {
    // Match even a partial RPC result whose UUID never reached the caller.
    const errors = [];
    // HTTP registration can succeed even if the client loses its response.
    // Resolve only the unique addresses reserved for this test before purging.
    for (const { email, lookup } of registrations) {
      try {
        const id = lookup();
        if (!id) continue;
        check(/^[a-zA-Z0-9_-]+$/.test(id), "Unexpected registration identity");
        identities.push(id);
        accounts.push(email);
      } catch (error) {
        errors.push(error);
      }
    }
    if (identities.length) {
      const ids = identities.map((id) => `'${id}'`).join(",");
      const owned = `SELECT id FROM public.capsules WHERE title = '${run}' AND organizer_id IN (${ids})`;
      try {
        // Only the contributions test needs migration 002. Keep the original tests usable on 001.
        const purge = contributions ? `
          DO $cleanup$
          DECLARE items uuid[];
          BEGIN
            SELECT array_agg(id) INTO items FROM public.contributions
              WHERE capsule_id IN (${owned}) AND owner_id IN (${ids});
            DELETE FROM public.contributions WHERE id = ANY(items);
            DELETE FROM public.contribution_versions WHERE contribution_id = ANY(items);
            DELETE FROM public.media_uploads WHERE capsule_id IN (${owned}) AND owner_id IN (${ids});
          END;
          $cleanup$;` : "";
        sql(`BEGIN;
          ${purge}
          DELETE FROM public.invitations WHERE capsule_id IN (${owned})
            ${invitations ? "" : "AND token_hash = '" + digest + "'"};
          DELETE FROM public.memberships WHERE capsule_id IN (${owned}) AND user_id IN (${ids});
          DELETE FROM public.capsules WHERE id IN (${owned});
          COMMIT;`);
      } catch (error) {
        errors.push(error);
      }
    }
    for (const email of accounts) {
      try {
        local(["backend", "user", "delete", "--email", email, "--yes"]);
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) throw new AggregateError(errors, "Incomplete local test cleanup");
    console.log(`Removed ${accounts.length} local test accounts`);
  }

  return { origin, run, digest, request, sql, runSqlSession, signIn, api, signedClient, registrationEmail, cleanup };
}
