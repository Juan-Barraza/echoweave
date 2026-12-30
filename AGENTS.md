# EchoWeave

Lee `docs/equipo/CONTRATO_V1.md`, el ejemplo `src/mocks/dos-muelles.json` y la
guía del rol solicitado. Ejecuta solo el alcance pedido. Las instrucciones de
`INICIO_CODEX.md` corresponden al arranque de Juan. No ejecutes otras fases
ni tareas de otros roles por leer sus archivos.

## Repository language and commit conventions

Apply these rules to all future development.

- Use English for source code identifiers, code comments, and documentation,
  including README files and architecture documents.
- Write SQL comments, database documentation, Terraform descriptions and
  comments, and test descriptions in English.
- Write commit messages and pull request descriptions in English. Follow
  Conventional Commits for commit messages.
- Keep user-facing application content in its intended language.
- Respond to Juan in Spanish, including technical explanations and descriptions
  of commands.

## Propiedad

- **Deiver** · `feature/deiver-capture`. En `src/app/` mantiene `page.tsx`,
  `(auth)/`, `(dashboard)/`, `invite/`, `capsules/new/` y
  `capsules/[id]/{contribute,waiting}/`. Mantiene
  `src/features/{auth,capsules,invitations,contributions,media,missing-pieces}/`,
  `src/components/{ui,layout}/` y `tests/{unit,e2e}/capture/`.
- **Daniel** · `feature/daniel-reveal`. Mantiene `src/app/demo/`,
  `src/app/capsules/[id]/reveal/`, `src/features/{reveal,perspectives}/`,
  `public/demo/` con material autorizado, `tests/e2e/{reveal,journey}/`
  y `docs/hackathon/demo/`.
- **Jhon** · `feature/jhon-intelligence`. Mantiene
  `functions/{process-media,analyze-capsule}/`, sus adaptadores y pruebas
  locales o `tests/unit/intelligence/`. Coordina SDK y empaquetado con Juan.
- **Juan** · `infra/juan-platform`. Mantiene raíz, CI, dependencias, documentación
  común, `src/app/layout.tsx`, estilos base, `src/app/api/`, `src/server/`,
  `functions/cleanup-contribution/`, `amplify.jsonc`, `migrations/`,
  `infrastructure/terraform/`, `tests/security/`, `tests/integration/platform/`
  y `docs/evidence/`. Solo Juan puede desplegar con autorización expresa.

Coordina con los responsables antes de modificar áreas ajenas o compartidas.
Evita URLs duplicadas entre grupos del App Router. Retira cada `.gitkeep`
cuando su carpeta reciba contenido. Conserva `migrations/` libre de marcadores.

## Arquitectura del backend

Antes de tocar la API, lee la [guía de arquitectura](docs/architecture/backend-architecture.md).
EchoWeave es un monolito modular Next.js organizado por funcionalidad
(*Package by Feature*).

- Mantén los Route Handlers de `src/app/api/` pequeños. Valida el origen en
  mutaciones, verifica la sesión en operaciones protegidas, valida la entrada
  y serializa la respuesta con los helpers de `src/server/http/`.
- Agrupa orquestación, reglas y autorización específica en
  `src/server/<funcionalidad>/service.ts`. Mantén el acceso a datos y las RPC
  parametrizadas en el `repository.ts` del mismo módulo. Sigue los ejemplos de
  `capsules/` e `invitations/`. No recrees `src/server/services/` ni
  `src/server/repositories/` sin una decisión arquitectónica documentada.
- Reutiliza `auth/` para identidad y `db/` para la Data API. Prefiere JWT y
  RLS cuando basten. Con `service_role`, verifica explícitamente la autorización
  y conserva las garantías transaccionales en PostgreSQL.
- Reserva `authorization/` para políticas compartidas que realmente necesiten
  varios módulos y `aws/` para futuras integraciones de servidor. Conserva sus
  marcadores hasta que tengan una implementación real.

## Contratos y límites

`src/contracts/v1.ts` sigue pendiente de aprobación por los cuatro según
`CONTRIBUTING.md`. Juan documentará el acuerdo. No cambies contratos por tu
cuenta. Nunca expongas `analysisInput`, el JSON completo o secretos al navegador.
La demo solo admite una proyección autorizada e independiente. Los datos
simulados requieren desarrollo y activación explícita en el servidor.

Usa Node 24 y Bun 1.3.4. Conserva `bun.lock`. Instala con
`bun install --frozen-lockfile`, prueba con `bun run test` (Vitest) y ejecuta
`bun run check` antes de entregar. Playwright usa `bun run test:e2e` por separado.
Informa resultados, limitaciones y pendientes sin información sensible.
No hagas commits, pushes, cambios en AWS, inicialización de Amplify ni operaciones
de Terraform sin una instrucción explícita para esa fase.

## Configuración y seguridad

- Antes de un comando relevante, explica su finalidad, por qué hace falta,
  qué modifica y el resultado esperado. Después de cada fase, resume cambios,
  pruebas, límites y pendientes sin incluir secretos.
- No fijes en el código credenciales, tokens, contraseñas, cuentas, ARN,
  endpoints privados ni valores de producción. Usa variables de entorno en
  local y mantén `.env.example` sin secretos. No expongas secretos mediante
  `NEXT_PUBLIC_*`, logs, capturas o respuestas.
- Mantén `bun run dev` independiente de AWS y Docker. Para el
  [fullstack local](docs/aws/local-development.md) usa `aws amplifygen3 local run`
  y `aws amplifygen3 local stop`. No repitas la inicialización ni dupliques
  `AMPLIFY_BACKEND_URL` o `AMPLIFY_BACKEND_PUBLISHABLE_KEY` en archivos de entorno.
  No versiones `.secrets/`, `.amplify/` ni `amplify.local.json`.
- Para infraestructura futura, usa variables Terraform y archivos tfvars por
  ambiente. Versiona solo ejemplos sin secretos y `.terraform.lock.hcl`, nunca
  valores reales, planes o estados. Gestiona secretos de producción en AWS
  Secrets Manager y acceso AWS con roles IAM de mínimo privilegio y
  credenciales temporales. Estas convenciones no autorizan aprovisionamiento.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
