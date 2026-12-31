# EchoWeave · desarrollo local

Ejecuta los comandos en la raíz del repositorio. Elige **un solo servidor
de desarrollo**. La interfaz actual no consume Auth ni Data API.

| Objetivo | Inicio | Requisitos |
| --- | --- | --- |
| Portada, demo y pruebas con datos ficticios | `bun run dev` | Node 24 y Bun 1.3.4 |
| Probar los servicios de Gen 3 junto con Next.js | `aws amplifygen3 local run` | Los anteriores, Docker Desktop con motor Linux y AWS CLI con `amplifygen3 local` |

## Instalar y trabajar sin backend

```sh
node --version
bun --version
bun install --frozen-lockfile
bun run dev
```

La instalación usa [bun.lock](../../bun.lock) sin actualizarlo. La muestra
está desactivada por defecto. Para activarla, configura `ECHOWEAVE_MOCK=true`
en `.env.local` en la raíz, según [.env.example](../../.env.example), y
reinicia Next.js. La portada muestra «Muestra local · Dos muelles» y
`/demo` sigue independiente. El servidor exige desarrollo y activación
explícita. Detén este servidor con Ctrl+C antes de cambiar de flujo.

## Iniciar el entorno fullstack

La [configuración](../../amplify.jsonc) ya tiene activos `deploy` y `backend`.
No hay que volver a inicializarla ni añadir otro backend. En la primera
terminal comprueba la CLI y el motor, y arranca el entorno:

```sh
aws --version
aws amplifygen3 local help
docker info --format '{{.OperatingSystem}}'
aws amplifygen3 local run
```

En Windows, si la ayuda intenta ejecutar `cat`, usa
`$env:PAGER = "more.com"` y `$env:AWS_PAGER = "more.com"` en esa terminal.
El motor debe responder, no basta con tener el cliente Docker instalado.
La primera descarga de imágenes necesita acceso al registro público. No se
necesitan un perfil AWS, claves de larga duración ni un PostgreSQL del sistema.

Espera la línea de disponibilidad de Next.js. La CLI inicia el backend,
Mailpit y el script `dev` de Bun, registra el origen local de Next.js e
inyecta `AMPLIFY_BACKEND_URL` y `AMPLIFY_BACKEND_PUBLISHABLE_KEY` en su proceso.
No las definas en la terminal ni en archivos de entorno: los valores heredados
pueden prevalecer sobre los locales. No hace falta configurar el navegador.
El arranque aplica las migraciones pendientes, incluso un archivo que solo
contenga comentarios. Antes de reiniciar, revisa los archivos de `migrations/`.

## Verificar y detener

En una segunda terminal, desde la misma raíz:

```sh
aws amplifygen3 local status
aws amplifygen3 local db query "SELECT 1 AS health_check"
```

Comprueba `services.gateway`, `services.db` y `services.auth` en `healthy`
y `mail.status` en `running`. La consulta debe devolver una fila con
`health_check` igual a 1. Usa las direcciones de **esta ejecución**:
la de Next.js aparece al arrancar; `endpoint`, `gui_url` y `mail.ui` en el
estado identifican el gateway, la consola y la bandeja de Mailpit. No
compartas la salida completa. Los puertos pueden variar entre equipos.

```sh
aws amplifygen3 local stop
aws amplifygen3 local status
```

El apagado conserva los datos de PostgreSQL. Comprueba que el backend y
Mailpit indiquen `not running` y que el puerto de Next.js esté libre.
En Windows la CLI puede indicar que el frontend requiere cierre aparte.
En esta ejecución fue necesario verificar el PID de `local.frontend_server`
y su proceso padre antes de usar `taskkill.exe /PID <PID-verificado> /T /F`
tras fallar el cierre normal. No reutilices un PID antiguo ni cierres todos
los procesos Node o Bun del equipo.

## Qué se guarda

| Ruta | Uso | Git |
| --- | --- | --- |
| `amplify.jsonc`, `package.json`, `bun.lock` | Configuración común, adaptador y SDK Gen 3 | Sí |
| `.env.example` | Ejemplo de activación del mock | Sí |
| `migrations/*.sql` | Historial SQL del proyecto | Sí, sin marcadores |
| `src/server/db.types.ts` | Tipos generados del esquema `public` | Sí, solo para servidor |
| `amplify.local.json` | Proyecto, puertos, direcciones y estado local de la CLI | No |
| `.secrets/` | Incluye la contraseña local de PostgreSQL | No |
| `.env.local`, `node_modules/`, `.next/`, `test-results/` | Ajustes privados, dependencias, compilación y pruebas | No |
| `.amplify/` | Manifiesto, estáticos y servidor generados por el adaptador | No |

No copies el estado ni las credenciales entre checkouts. Los contenedores
y el volumen de datos son locales a Docker, no archivos para Git.

## Migraciones de PostgreSQL

Consulta el [modelo y la autorización](../architecture/database.md). Al
incorporarte al proyecto, usa los archivos existentes. Con el backend en
marcha, verifica primero el historial en otra terminal.

```sh
aws amplifygen3 local migration list
```

Para un cambio nuevo crea un archivo con una descripción distinta. Los
siguientes comandos **ya se ejecutaron** y no forman parte de la validación.

```sh
aws amplifygen3 local migration create --description "create capsule core"
aws amplifygen3 local migration create --description "create contributions versions and media uploads"
aws amplifygen3 local migration create --description "enforce capsule creation quota and secure progress"
aws amplifygen3 local migration create --description "secure invitations membership limits and opening eligibility"
```

Completa el SQL antes del siguiente arranque o aplicación. Incluye políticas,
RLS y permisos en el mismo archivo. Amplify aplica por orden de nombre y
ejecuta cada archivo en una transacción. No incluyas un `COMMIT` propio.
Revisa todos los pendientes, porque `apply` aplica el conjunto completo.
No edites una migración aplicada. Si hay divergencias de checksum, comprueba
la copia original y prepara cualquier corrección en un archivo nuevo.

```sh
aws amplifygen3 local migration apply
aws amplifygen3 local migration list
aws amplifygen3 local db lint --level error
aws amplifygen3 local db query "SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'"
aws amplifygen3 local db query "SELECT tablename, policyname, roles, cmd, qual FROM pg_policies WHERE schemaname = 'public'"
aws amplifygen3 local db query "SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'public'"
aws amplifygen3 local gen-types --output-file src/server/db.types.ts
```

Espera cero pendientes, sin divergencias, y una lista de errores vacía.
Las advertencias `no_api_grant` de `public.invitations` y `public.media_uploads`
son intencionales. Para la 002 espera dos archivos aplicados, seis tablas
con RLS activo y cuatro políticas de lectura. Comprueba los permisos
de columna además de los de tabla.

```sh
aws amplifygen3 local db query "SELECT grantee, table_name, privilege_type, column_name FROM information_schema.column_privileges WHERE table_schema='public' AND grantee IN ('anon','authenticated','service_role') ORDER BY 1,2,3,4"
aws amplifygen3 local db query "SELECT conrelid::regclass, convalidated, pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace='public'::regnamespace"
```

Con la 003 espera tres migraciones aplicadas, las mismas seis tablas y
cuatro políticas. Antes de aplicarla comprueba que ningún creador supere
tres cápsulas. La migración se revierte si ya se excede el límite.
El siguiente comando cuenta solo los creadores que requieren revisión.

```powershell
aws amplifygen3 local db query "SELECT count(*) AS over_quota FROM (SELECT organizer_id FROM public.capsules GROUP BY organizer_id HAVING count(*) > 3) t"
```

Revisa el diff de tipos tras regenerarlos. Los tipos no reflejan todos los
`CHECK` ni los privilegios de columna. Mantén los esquemas Zod de v1.

## Pruebas locales de autorización

### Sesiones HTTP

Con el frontend y el backend de la misma ejecución de `local run`, usa
Node 24 y Chromium de Playwright o Edge instalado en Windows.

```powershell
$env:PLAYWRIGHT_CHANNEL = "msedge"
node tests/security/auth-session.mjs
```

El [recorrido de Auth](../../tests/security/auth-session.mjs) obtiene el puerto
de Next.js del estado local. Crea dos usuarios temporales mediante los handlers,
prueba su aislamiento y la revocación en el proveedor, y comprueba HttpOnly en
el navegador. Requiere la configuración actual de alta con sesión inmediata.
El script comprueba que las direcciones generadas estén libres antes de usarlas
y las limpia en `finally`. El mock no sustituye a Auth. Consulta el
[contrato propuesto y la guía de PowerShell](../architecture/authentication.md).

### Creación, listado y progreso

Con la 004 aplicada y Next.js de `local run` activo, ejecuta

```powershell
node tests/security/capsules-api.mjs
```

Se comprueban tres sesiones reales, contratos, reintentos, carrera por el
último cupo, privacidad y bajas. La suite controla sus propias filas y cuentas
y las retira al terminar. La pertenencia y los estados se preparan por Data API
local para aislar el cálculo del progreso con consentimiento. Consulta la
[guía de integración y pruebas manuales](../architecture/capsules-api.md).

### Invitaciones y consentimiento

Desde la raíz y en una segunda terminal con el stack local activo, comprueba
el historial y los permisos sin imprimir credenciales.

```powershell
# Verifica que los tres servicios estén sanos.
(aws amplifygen3 local status | ConvertFrom-Json).data.services
# Deben aparecer cinco migraciones aplicadas, sin pendientes ni divergencias.
aws amplifygen3 local migration list
# Comprueba los errores del esquema.
aws amplifygen3 local db lint --level error
# Inspecciona la ejecución de las RPC privadas por rol.
aws amplifygen3 local db query "SELECT proname, prosecdef, has_function_privilege('authenticated',oid,'EXECUTE') AS client, has_function_privilege('service_role',oid,'EXECUTE') AS server FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('capsule_progress_v2','create_capsule_invitation','accept_capsule_invitation','revoke_capsule_invitation')"
# Verifica siete cuentas independientes y carreras reales de aceptación.
node tests/security/invitations-api.mjs
```

Antes de aplicar la 004 en otra base, revisar si hay grupos de más de seis
personas activas. El nuevo límite impide migrarlos sin resolver la situación.
La 004 dejó seis tablas con RLS y cuatro políticas. La suite requiere Node
24 para importar los contratos TypeScript y lee el log local de desarrollo de
Next.js para comprobar que no aparezcan los tokens de la ejecución.
Prepara la caducidad solo en una invitación temporal y limpia por UUID de
ejecución e identidades. No interrumpir durante la limpieza.

El alias de desarrollo del [enlace](../architecture/invitations-api.md) usa
el mismo puerto de Next.js. El navegador deberá iniciar sesión en ese host.
La clave efímera local admite reintentos en el proceso actual. Para compartir
reintentos entre procesos se necesita la clave de servidor indicada en
[`.env.example`](../../.env.example). No hace falta configurarla para la suite.

### Aportes privados

La [005](../../migrations/20261229162844_secure_contribution_receipts_and_private_operations.sql)
añade una séptima tabla con RLS sin acceso para los clientes. El aviso
`no_api_grant` de los recibos es intencional. Con el fullstack activo,
verificar el historial antes de aplicar solo migraciones locales revisadas.

```powershell
aws amplifygen3 local migration list
# Si la única pendiente es la 005 revisada
aws amplifygen3 local migration apply
aws amplifygen3 local migration list
aws amplifygen3 local db lint --level error --fail-on error
aws amplifygen3 local gen-types --output-file src/server/db.types.ts
node tests/security/contributions-api.mjs
node tests/security/contributions-journey.mjs
```

Cada suite registra tres usuarios por HTTP. La primera usa datos de prueba
locales para metadatos de cargas, revocación y cierre. La segunda recorre
el flujo de negocio únicamente por HTTP. Ambas limpian sus propios datos al
terminar. Ver [ejemplos y resultados esperados](../architecture/contributions-api.md).

### Durable media jobs (006 and 007)

Check the local migration list and checksums before applying any reviewed
pending file. Never reset to test an upgrade. Apply 007 after 006 with
`aws amplifygen3 local migration apply` on the verified local backend.
Run `aws amplifygen3 local db lint --level error --fail-on error` and compare
`aws amplifygen3 local gen-types --output-file <temporary-file>` against
`src/server/db.types.ts`. The 007 correction preserves the type surface.

Run `node tests/security/media-queues.mjs` separately on an idle local stack.
Stop test workers first. The suite refuses to run alongside nonterminal work.
If the guard refuses, leave existing jobs intact and use an isolated stack
or wait until it is idle. Each generic poll runs under a repeatable-read
snapshot with a fixture guard and rolls back. The concurrency test briefly
commits its own fixtures to share them across sessions and removes them on exit.

Then run `node tests/security/media-jobs.mjs` against the healthy local stack.
The suite runs [SQL assertions](../../tests/security/media-integrity.sql)
inside a rolled-back transaction and targets only test-owned jobs and cleanup
tasks by ID. No cloud credentials, S3 objects or workers are required.
See [verification queries](../evidence/media-persistence.md).

### Regresiones de datos

Con el backend activo, desde la raíz, ejecuta por separado

```sh
node tests/security/capsule-core.mjs
node tests/security/service-role.mjs
node tests/security/contributions.mjs
```

Usa Node 24, Docker y la CLI local con la migración aplicada. El
[módulo compartido](../../tests/security/local-stack.mjs) lee `local.endpoint`
de `amplify.local.json` y lo contrasta con `local status`. Solo admite HTTP
con puerto explícito en `localhost`, `127.0.0.1` o `[::1]`. Fija `localhost`
a IPv4 de loopback, comprueba el origen antes de cada envío y rechaza
redirecciones. Ejecuta sin proxy de entorno de Node y sin perfiles AWS.
La clave publicable de `local status` se usa para Auth y clientes ordinarios.

Cada ejecución crea cuentas ficticias con contraseñas aleatorias por entrada
estándar. El bloque `finally` limpia con SQL local las filas de esa ejecución
por título UUID, identidades y digest, y elimina por la CLI las cuentas
creadas. Evita interrumpir el proceso. Un cierre forzado puede impedir la
limpieza. No compartas archivos de estado ni salidas completas de la CLI.

`capsule-core.mjs` prepara filas por SQL y ejecuta [pruebas de integridad](../../tests/security/capsule-integrity.sql)
con reversión. Comprueba el acceso por HTTP con tres sesiones independientes
y una petición anónima por tabla. El rol administrativo de `local db query`
omite RLS, así que ver filas mediante SQL no verifica el acceso del cliente.
Las pruebas requieren el entorno local y quedan fuera de Vitest y de
`bun run check`. Consulta la [matriz y los resultados](../architecture/database.md#validación-local).

### Acceso de servidor por SigV4

[service-role.mjs](../../tests/security/service-role.mjs) usa dos sesiones y
el SDK oficial de servidor con firma local. No requiere claves AWS. El SDK
usa sus credenciales ficticias para loopback. El proveedor de respaldo
lanza un error si se invoca. Cada envío privilegiado comprueba que lleva
SigV4 y carece de `apikey`. El acceso `service_role` omite RLS y debe
permanecer en servidor. El SQL administrativo solo interviene en la limpieza
de esta segunda prueba.

La ejecución aprobada completó 14 solicitudes firmadas. La RPC devolvió
200 y creó una cápsula y su organizador. Insertar y leer la invitación
devolvió 201 y 200. Los tres borrados devolvieron 403. La RPC inválida
devolvió 400 y las consultas posteriores confirmaron la reversión. El
emulador reconoce el esquema de firma sin verificar la firma ni su alcance.
Consulta la [evidencia de SigV4](../evidence/aws-amplify-v3.md#sigv4-local-y-service_role)
para los controles por sesión y los límites de la prueba.

### Aportes privados

Ejecuta [contributions.mjs](../../tests/security/contributions.mjs) con la 002
aplicada. El script crea A, B y C y ejecuta [contributions-integrity.sql](../../tests/security/contributions-integrity.sql)
con sus identificadores y `ROLLBACK`. No ejecutes el archivo SQL con los
marcadores literales. El recorrido HTTP crea dos cápsulas y usa el cliente
SigV4 compartido para el servidor y sesiones separadas para el acceso directo.
Dos solicitudes simultáneas compiten por la misma versión y otras dos por
el tercer cupo. Se comprueban las filas resultantes y los contadores.
La prueba espera el vencimiento real de una carga de prueba. No necesita S3.

El resultado esperado incluye un 200 y un 400 en cada carrera, la línea
`Contributions passed` y la eliminación de tres cuentas. La limpieza de
esta suite incluye los aportes y medios de las identidades ficticias
en sus cápsulas de título único. No uses los conteos globales como criterio
de éxito si el entorno contiene otros datos. Véanse los
[resultados observados](../evidence/aws-amplify-v3.md#aportes-privados-y-concurrencia).

## Validaciones con Amplify detenido

```powershell
bun install --frozen-lockfile
bun run check
$env:PLAYWRIGHT_CHANNEL = "msedge"
bun run test:e2e
bunx @aws-amplifygen3/adapter-nextjs
```

`check` ejecuta ESLint, TypeScript, Vitest y el build normal de Next.js.
Playwright arranca su propio servidor con el mock activo. El último comando
es una prueba separada de empaquetado local: genera `.amplify/`, no publica.
Consulta los [resultados y límites](../evidence/aws-amplify-v3.md).
