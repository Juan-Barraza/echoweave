# EchoWeave

Next.js starter for AWS Amplify Your Ideas. The seven routes are placeholders.
The optional Amplify Gen 3 local stack provides PostgreSQL, Auth and a Data API.
The UI does not sign users in or read the database. The server exposes
[four Auth endpoints](docs/architecture/authentication.md),
[capsule creation, list and progress](docs/architecture/capsules-api.md),
[invitation issuance, acceptance and revocation](docs/architecture/invitations-api.md)
and [private contributions, versions and withdrawal](docs/architecture/contributions-api.md).
The [five database migrations](docs/architecture/database.md) target Amplify
Gen 3. See [MVP rules](docs/architecture/business-rules.md) for consent and
capacity. Text works end to end. Photo and audio require a previously validated
upload. Storage, processing and opening remain future work.

## Backend architecture

EchoWeave is a modular Next.js monolith organized by feature (Package by
Feature). Route Handlers in `src/app/api/` handle HTTP, origin and session
checks, input validation and serialization. Keep business rules in
`src/server/<feature>/service.ts` and data access in the same feature's
`repository.ts`. Follow [capsules](src/server/capsules/) and
[invitations](src/server/invitations/). Reintroducing global `services/` or
`repositories/` under `src/server/` requires a documented architecture decision.

Use `auth/`, `db/` and `http/` for shared server capabilities and
`src/contracts/` for shared Zod schemas. The `authorization/` and `aws/`
directories are reserved for future use. The [backend guide](docs/architecture/backend-architecture.md)
explains request flows, database permissions, local invitation keys and
cookie scope across development hosts.

## Frontend only (default)

Use Node.js 24 (tested with 24.13.1) and Bun 1.3.4. Run from the repository root.
The first install needs access to the package registry. No AWS account, Docker,
Terraform, remote fonts or running services are needed for this workflow.

```sh
bun install --frozen-lockfile
bun run check
bun run dev
```

Open [localhost:3000](http://localhost:3000). Stop the server with Ctrl+C.
Next.js runs on Node. Use Bun for packages and scripts, without `--bun`.
Keep `bun.lock` as the only application lockfile.

The App Router serves `/`, `/demo`, `/capsules/new`, `/invite` and
`/capsules/[id]/{contribute,waiting,reveal}`. Replace `[id]` with a string such
as `c1` and choose one of the three suffixes. The UI uses system fonts.

## Development fixture

With no environment file, fixtures are off. To opt in, create `.env.local`
from [.env.example](.env.example), set `ECHOWEAVE_MOCK=true` and restart
`bun run dev`. The homepage shows “Muestra local · Dos muelles”.
Only the server reads the file and validates the progress object. The page
renders the title alone. Production ignores the flag. The demo is independent
and will need its own authorized public data.

## Local fullstack (optional)

After the frozen install, stop any standalone dev server. With Docker Desktop
running and an AWS CLI that supports `amplifygen3 local`, run from the root:

```sh
aws amplifygen3 local run
```

This starts the backend **and** Next.js. Use the URL printed by the CLI.
The first run needs public image registry access, not an AWS login.
In a second terminal at the same root, check the stack and stop it when done:

```sh
aws amplifygen3 local status
aws amplifygen3 local db query "SELECT 1 AS health_check"
aws amplifygen3 local stop
```

Do not paste raw CLI output into a PR. See the [local guide](docs/aws/local-development.md)
for Windows shutdown, automatic variables, generated files and validation scope.

## Commands

| Command | Purpose |
| --- | --- |
| `bun run dev` | Start the development server |
| `bun run lint` | Run ESLint with the Next.js flat config |
| `bun run typecheck` | Check strict TypeScript without emitting files |
| `bun run test` | Run Vitest, excluding browser tests |
| `bun run build` | Compile the production application with Next.js |
| `bun run start` | Serve a successful production build |
| `bun run check` | Run lint, typecheck, Vitest and build in that order |
| `bun run test:e2e` | Run Playwright with its own development server on 127.0.0.1:3210 |

Use `bun run test` for Vitest. The shorter `bun test` invokes Bun's separate runner.
Browser tests are optional in this phase and run separately from PR checks.
For Playwright Chromium, run `bunx playwright install chromium` once, then
`bun run test:e2e`. With Microsoft Edge already installed, use PowerShell instead.

```powershell
$env:PLAYWRIGHT_CHANNEL = "msedge"
bun run test:e2e
Remove-Item Env:PLAYWRIGHT_CHANNEL
```

## Shared contract and next steps

[Contract v1](docs/equipo/CONTRATO_V1.md) is a proposal pending all four
developers' approval. [Zod schemas and inferred types](src/contracts/v1.ts)
cover HTTP bodies and internal events. Use `RevealSchema` for the public shape
and `revealFor(AnalysisInputSchema.parse(snapshot))` on the server to check
source references. Future handlers must check session, membership, current
versions and quotas on the server. Never import the complete fixture in client code.

[amplify.jsonc](amplify.jsonc) already contains the fullstack configuration.
Do not reinitialize it. See [validation evidence](docs/evidence/aws-amplify-v3.md),
[team workflow](CONTRIBUTING.md) and [ownership](AGENTS.md).
