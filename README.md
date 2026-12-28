# EchoWeave

Frontend starter for AWS Amplify Your Ideas. The seven routes are placeholders.
There is no authentication, storage, media processing, business API or deployed backend.

## Local setup

Use Node.js 24 (tested with 24.13.1) and Bun 1.3.4. Run from the repository root.
The first install needs access to the package registry. No AWS account, Docker,
Terraform, remote fonts or running services are needed for this phase.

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
source references. Session, access, current versions and quotas still require
server enforcement. Never import the complete fixture in client code.

The existing `amplify.jsonc` contains only `{}`. It is a placeholder, not a
deployment configuration. Juan will handle Amplify separately. See
[setup evidence](docs/evidence/aws-amplify-v3.md), [team workflow](CONTRIBUTING.md)
and [ownership](AGENTS.md).
