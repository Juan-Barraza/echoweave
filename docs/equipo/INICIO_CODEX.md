# EchoWeave con Bun — Inicio exclusivo de Juan

Juan ejecuta las secciones 1 a 5 una sola vez. Los demás parten de develop. Las secciones 3 y 4 son instrucciones para el chat de Codex. Los demás bloques se ejecutan en PowerShell. Antes de iniciar, copia el contenido de repo/ a la raíz de echoweave y revisa posibles conflictos. No copies la carpeta contenedora ni el ZIP.

## 1. Verificar Windows y el repositorio

~~~powershell
Set-Location "$HOME\Desktop\echoweave"
git status --short --branch
git remote -v
git ls-remote --heads origin
git check-ignore -v -- docs/equipo/CONTRATO_V1.md src/mocks/dos-muelles.json
git status --short --untracked-files=all
node --version
bun --version
docker info
where.exe aws
aws --version
~~~

La URL esperada es https://github.com/Juan-Barraza/echoweave.git. El mensaje No commits yet on main describe el estado local. Si git ls-remote falla, resuelve acceso antes de publicar. Si devuelve ramas, no crees un historial paralelo. Haz git fetch origin, revisa la rama base y, si hace falta, clona en otra carpeta e incorpora los archivos locales revisados. Si termina bien y no devuelve ramas, usa el flujo para un remoto vacío de la sección 5. Git ignora carpetas vacías. Si git check-ignore indica una regla, corrige solo la que bloquea la documentación o los datos ficticios.

Node 24.13.1 y Bun 1.3.4 son las versiones que ya tiene Juan. Acordar cualquier cambio de versión en equipo. Se mantiene Node para el entorno de Next.js. Docker Desktop debe estar iniciado y docker info debe mostrar el servidor. Terraform no interviene en el arranque de Next.js.

La CLI 2.27.17 no reconoce las órdenes solicitadas. Instala la versión actual de AWS CLI v2 para Windows desde https://awscli.amazonaws.com/AWSCLIV2.msi o ejecuta lo siguiente una vez.

~~~powershell
Start-Process msiexec.exe -Wait -ArgumentList '/i https://awscli.amazonaws.com/AWSCLIV2.msi'
~~~

Cierra todas las ventanas de VS Code y vuelve a abrirlo. En una terminal nueva verifica lo siguiente.

~~~powershell
where.exe aws
aws --version
aws login help
aws agent-toolkit help
aws amplifygen3 help
~~~

Si sigue apareciendo la versión antigua, inspecciona Get-Command aws -All y el orden del PATH. No cambies políticas IAM para resolver Invalid choice.

## 2. Iniciar sesión y registrar la evidencia

Si tienes un usuario IAM con acceso web a la cuenta nueva, usa MFA. Para iniciar sesión en el navegador, la identidad necesita los permisos de SignInLocalDevelopmentAccess. Evita crear claves de larga duración o compartir tu administrador. Usa una identidad de despliegue con permisos mínimos para la operación habitual. Para IAM Identity Center el flujo alternativo es aws configure sso y aws sso login --profile echoweave, en lugar de aws login.

Ejecuta en una terminal personal. Si ya administras otras cuentas, verifica que no existan variables AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY o AWS_SESSION_TOKEN heredadas que puedan tener prioridad. No imprimas valores confidenciales. Cuando el navegador se abra confirma el usuario y la cuenta. Elige us-east-1.

~~~powershell
aws login --profile echoweave
$env:AWS_PROFILE = "echoweave"
$env:AWS_REGION = "us-east-1"
aws sts get-caller-identity
~~~

Si la cuenta o el ARN son incorrectos, detente y revisa el entorno. El perfil organiza credenciales, no reduce los privilegios de la sesión. No publiques identificadores ni capturas sin revisar. Las variables de PowerShell duran solo en esa terminal. Un agente abierto antes no las hereda. Para las tareas locales usa la habilidad ya instalada sin darle credenciales de administrador.

~~~powershell
aws agent-toolkit add-skill --skill-name aws-amplify --agent codex --region us-east-1
aws agent-toolkit list-installed-skills --agent codex
~~~

Reinicia Codex en el mismo entorno donde instalaste la habilidad. Conserva pruebas de instalación, uso efectivo, cambio y prueba, ocultando datos sensibles. Si no la detecta, resuelve la instalación antes de presentar la evidencia. Para cerrar la sesión, usa aws logout --profile echoweave cuando termines las tareas que necesiten la identidad.

## 3. Primer mensaje para Codex

~~~text
Usa la habilidad aws-amplify del AWS Agent Toolkit. Si no la detectas, avísame y separa lo que puedes completar localmente. Estoy en la raíz existente de echoweave. Lee docs/equipo/CONTRATO_V1.md, src/mocks/dos-muelles.json y las secciones de propiedad de los cuatro archivos CODEX_*.md. Esos cuatro mensajes de implementación son para una fase posterior. No los ejecutes ahora. Inspecciona git status, archivos reales, placeholders, Node, npm, Bun y AWS CLI. Conserva los cambios previos y el historial. Implementa el siguiente arranque local. No ejecutes git commit, push, terraform apply ni despliegues. No crees otro repositorio ni una app anidada.

Configura Next.js 16 estable y parcheado (mínimo 16.2), App Router en src/app, React compatible, TypeScript estricto, alias @/*, Tailwind, ESLint flat, Zod, Vitest y Playwright. Usa Bun 1.3.4 para instalar dependencias y ejecutar scripts, con Node 24 para Next.js. Fija packageManager con la versión exacta de Bun verificada. Antes de instalar, comprueba pnpm-lock.yaml. Si está vacío o solo es un marcador, respáldalo fuera del repo y aparta el marcador. Si tiene dependencias reales, migra sin perderlas y conserva el original fuera del repo hasta validar. El único lockfile de la app será bun.lock. No fuerces el runtime Bun con --bun. Trabaja en la raíz aunque haya archivos {}. Si necesitas una plantilla, genérala fuera del repositorio con Git desactivado y fusiona solo lo necesario. No sustituyas archivos con contenido ni copies .git, node_modules o .next. No ejecutes create-next-app . sobre esta carpeta. No actives cacheComponents ni partialPrefetching. Usa fuentes locales para que el build no dependa de descargas de fuentes.

Crea scripts dev, build, start, lint (eslint), typecheck (tsc --noEmit), test (vitest run), test:e2e y check (lint, typecheck, test y build en ese orden). Separa las pruebas E2E de Vitest. Añade una prueba mínima de carga en Playwright con webServer. Genera src/contracts/v1.ts con esquemas Zod y tipos inferidos, separando tipos públicos e internos. Valida el JSON existente y crea pruebas contra citas inválidas, referencias huérfanas, exposición de relatos en progreso y estado MANUAL incorrecto. Deja explícito qué parte requiere que los cuatro aprobemos el contrato.

Configura layout, estilos base y SOLO placeholders compilables para /, /demo, /capsules/new, /invite, /capsules/[id]/contribute, /capsules/[id]/waiting y /capsules/[id]/reveal. No implementes aún funcionalidades de los demás. Asegura que dos grupos de rutas no definan la misma URL. Crea un modo mock explícito y local para desarrollar sin AWS. No expongas analysisInput en cliente ni habilites datos simulados en producción. La demo autorizada es independiente. Conserva las carpetas existentes. Usa .gitkeep únicamente donde haga falta que una carpeta vacía viaje por Git. No pongas .gitkeep en migrations ni en carpetas autogeneradas si la herramienta espera que estén vacías.

Completa .gitignore ANTES de preparar cualquier commit. Excluye node_modules, .next, .amplify, .secrets, amplify.local.json, archivos .env* excepto .env.example, claves, .terraform, estados, planes, archivos tfvars sensibles y reportes locales. Conserva .terraform.lock.hcl, bun.lock, futuras migraciones SQL y la configuración Amplify válida. No ignores src, public ni el contrato. Mantén .env.example sin datos secretos. Escribe README.md reproducible en inglés, CONTRIBUTING.md en español y AGENTS.md con rutas por persona, contratos, pruebas, límites de edición y despliegue exclusivo de Juan. Configura CI de PR con Node 24, Bun con la versión acordada, bun install --frozen-lockfile y bun run check, sin permisos de despliegue. Para Vitest usa bun run test y no el ejecutor integrado bun test. Documenta requisitos y scripts que realmente funcionen. Si existen workflows vacíos, complétalos o quita solo los placeholders vacíos que dejen CI inválida.

Ejecuta bun install, bun run check y una prueba inicial en Chromium si está instalado. Corrige fallos del arranque. No inicialices Amplify aún. Al terminar muestra el diff resumido, versiones, resultados reales y pendientes, sin secretos. La app debe compilar sin cuenta AWS ni servicios activos.
~~~

## 4. Segundo mensaje para Codex, solo después del build local

~~~text
Usa aws-amplify para adaptar esta app Next.js al nuevo Amplify. Inspecciona amplify.jsonc. Si contiene únicamente {} o está vacío, guarda una copia fuera del repositorio y aparta solo ese marcador. Si ya contiene configuración real, consérvala y evita inicializar dos veces. Si falta una configuración válida, ejecuta aws amplifygen3 local init desde la raíz. Revisa la detección de Next.js, el adaptador oficial y la instalación con el lockfile bun.lock (bun install --frozen-lockfile). No generes todavía tablas de negocio ni recursos en nube. Si el backend aún no existe, ejecuta aws amplifygen3 local backend add una única vez. Verifica que no aparezca un segundo lockfile, que .secrets, .amplify y amplify.local.json queden ignorados y que se conserve el modo local sin AWS. Actualiza README con lo comprobado. Ejecuta bun run check. Si Docker está disponible prueba aws amplifygen3 local run, registra el resultado y detén tu proceso al terminar la comprobación. No crees recursos en AWS, no conectes Git remoto a Amplify, no hagas deploy, commit ni push. Informa bloqueos y qué evidencia real puedo conservar para la hackatón.
~~~

## 5. Revisar y publicar la primera base

Prueba bun run dev en modo local sin credenciales. Detén el servidor con Ctrl+C antes de usar aws amplifygen3 local run, que también arranca la web. Para volver a levantar el backend ya configurado basta local run. No repitas local init ni local backend add.

~~~powershell
bun install --frozen-lockfile
bun run check
git status --short --untracked-files=all
git add -n .
~~~

Comprueba que se incluyan bun.lock, el contrato, los mensajes, los datos ficticios y la app. Excluye credenciales, .env reales, .secrets/, .amplify/, amplify.local.json, .terraform/, estados, planes, archivos de claves y capturas con datos privados. Si cada candidato es correcto, prepara el commit y revísalo localmente.

~~~powershell
git add -- .
git diff --cached --check
git diff --cached --stat
git diff --cached
~~~

Solo si la revisión fue satisfactoria, estás en main sin commits y el remoto no contiene ramas, ejecuta las líneas por separado y detente ante errores. No uses force.

~~~powershell
git commit -m "chore: bootstrap EchoWeave with Bun and contract v1"
git push -u origin main
git switch -c develop
git push -u origin develop
git rev-parse HEAD
~~~

Si ya hay ramas, integra desde la rama existente con un PR. Si existe un despliegue automático vinculado, revisa sus disparadores antes del push. Comprueba que un clon limpio de develop instala y compila sin AWS. Comparte la URL, la rama develop y el SHA. Juan crea luego su rama infra/juan-platform. Si la integración de AWS tarda, puedes publicar primero la fase 3 que funciona en modo local. No subas el marcador amplify.jsonc vacío como configuración válida.

## 6. Referencias oficiales

- https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html
- https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html
- https://docs.aws.amazon.com/amplify/latest/userguide/getting-started-next.html
- https://docs.aws.amazon.com/amplify/latest/userguide/deploy-with-ai-agents.html
- https://docs.aws.amazon.com/cli/latest/reference/agent-toolkit/add-skill.html
- https://docs.aws.amazon.com/amplify/latest/userguide/backend-local-workflow.html
- https://bun.com/docs/pm/lockfile
