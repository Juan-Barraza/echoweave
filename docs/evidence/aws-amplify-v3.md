# AWS Agent Toolkit y EchoWeave

## Phase 9.4.4 · Durable media persistence

See [the migration and security evidence](media-persistence.md) for the local
upgrade, worker races, access checks and independent SQL verification.
The [007 follow-up](media-persistence.md#007-queue-hardening) covers
generic consumers, bounded leases and direct service writes.

## Phase 9.4 · AWS runtime

See [the runtime evidence](aws-runtime.md) for Toolkit references, installed
SDK types, mocked tests, local security regressions and deployment limits.

## Fase 7 · Aportes privados · 29 de diciembre de 2026

Rama `feat/juan-contributions-api`, inicialmente limpia. Node 24.13.1,
Bun 1.3.4, Next.js 16.5.3 y PostgreSQL local 17.12.
`aws agent-toolkit list-installed-skills --agent codex` confirmó la instalación
de las tres habilidades solicitadas. Se revisaron sus archivos locales.
`aws-database` v3 se usó para identificar el servicio. El motor pertenece al
fullstack de Amplify Gen 3. Se aplicaron las referencias de `aws-amplify` v3
sobre migraciones, tipos, grants y RLS. `aws-security` v1 cubre servicios de
seguridad de nube que quedan fuera de este flujo. No se accedió a cuentas,
perfiles reales ni servicios remotos de AWS.

Se consultaron la [base local de Amplify](https://docs.aws.amazon.com/amplify/latest/userguide/backend-local-database.html),
las [políticas por fila](https://www.postgresql.org/docs/17/ddl-rowsecurity.html),
los [bloqueos de PostgreSQL](https://www.postgresql.org/docs/17/explicit-locking.html),
el [principio de mínimo privilegio](https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html)
y la guía de Route Handlers instalada con Next.js.

### Esquema y comprobaciones locales

Se creó la [005](../../migrations/20261229162844_secure_contribution_receipts_and_private_operations.sql)
con `aws amplifygen3 local migration create --description "secure contribution receipts and private operations"`.
El ensayo del DDL terminó en `ROLLBACK`. Con la 005 como única pendiente,
`local migration apply` aplicó una y omitió cuatro.
`local gen-types --output-file src/server/db.types.ts` actualizó los tipos.
`local migration list` confirmó cinco aplicadas, sin pendientes y sin
desviaciones de checksum. `local db lint --level error --fail-on error`
devolvió `[]`. Los avisos `no_api_grant` para recibos, invitaciones y
cargas corresponden a tablas privadas.

La consulta al catálogo confirmó siete tablas con RLS y cuatro políticas.
Los recibos no permiten lectura de `anon` o `authenticated`. El rol del
servidor solo tiene SELECT e INSERT sobre ellos. Las cuatro RPC de la 005
usan permisos del invocador y ruta de búsqueda vacía. Solo `authenticated`
entre los roles de aplicación puede ejecutar el listado. Las mutaciones y
el bloqueo requieren `service_role`. Auth, gateway y DB quedaron sanos.

### Resultados

| Ejecución | Resultado observado |
| --- | --- |
| `bun run check` | ESLint, TypeScript, 94 pruebas Vitest en 6 archivos y build de producción correctos |
| `bun run test:e2e` | 1 prueba de Playwright con Edge, portada mock y demo independiente |
| `capsule-core.mjs` | Data API e integridad de cápsulas con reversión de SQL |
| `service-role.mjs` | 14 solicitudes firmadas con el SDK |
| `contributions.mjs` | 113 solicitudes SigV4, aislamiento JWT e integridad de aportes con reversión de SQL |
| `auth-session.mjs` | 27 solicitudes y ciclo de sesión en Edge |
| `capsules-api.mjs` | 57 solicitudes, cuota, reintentos y progreso |
| `invitations-api.mjs` | 68 solicitudes con siete usuarios, uso único, carreras y comprobación del log |
| [contributions-api.mjs](../../tests/security/contributions-api.mjs) | 127 respuestas privadas, 201/429 por el último cupo, 200/409 por la misma versión, aislamiento, bajas, medios y comprobación del log |
| [contributions-journey.mjs](../../tests/security/contributions-journey.mjs) | 26 respuestas HTTP reales, tres altas y tres cierres con rechazo posterior de las cookies |

El build y Playwright usaron una copia temporal sin archivos de entorno y
con las dependencias ya instaladas para conservar el servidor fullstack.
Las suites de seguridad se ejecutaron contra el entorno local activo.
La indisponibilidad de Auth y de la Data API se simuló en Vitest para
comprobar 503 sin interrumpir servicios. Los casos de foto y audio usan
metadatos locales, sin objetos ni procesamiento.

La primera prueba de 2000 emojis más una letra produjo 503. Se añadió el
control de unidades UTF-16 antes de persistir y se comprobó 413 en alta y
edición. Tras observar `ECONNRESET` junto a esperas de la CLI se aislaron
las conexiones de registro e invitaciones y se repitieron las suites completas.
Cada ejecución limpió sus datos de prueba, incluidas las altas parciales.

El [recorrido de aportes](../architecture/contributions-api.md) usó las API
de registro, cápsulas e invitaciones. A y B solo leyeron sus propios textos,
C recibió 404. Ambos vieron dos autores, solo A pudo ver elegibilidad. Tras
dos ediciones de B el permiso de A pasó de verdadero a falso y volvió a
verdadero. Retirar el aporte de B dejó un autor y desactivó la elegibilidad.
No se ejecutó una apertura.

## Fase 6 · Invitaciones y consentimiento · 29 de diciembre de 2026

Rama `feat/juan-invitations-api`, inicialmente limpia. Node 24.13.1, Bun
1.3.4, Next.js 16.5.3, PostgreSQL 17.12. El comando
`aws agent-toolkit list-installed-skills --agent codex` confirmó
`aws-amplify` v3, `aws-database` v3 y `aws-security` v1 según las habilidades
locales. Se aplicó la guía de Amplify para la Data API, permisos, migraciones y
generación de tipos. La guía de bases de datos remite al servicio seleccionado.
La de seguridad cubre servicios de nube ajenos a este flujo local. No se
consultaron cuentas ni perfiles AWS.

Se contrastaron [código de servidor en Gen 3](https://docs.aws.amazon.com/amplify/latest/userguide/backend-server-code.html),
[orden de bloqueos](https://www.postgresql.org/docs/17/explicit-locking.html),
[reloj de PostgreSQL](https://www.postgresql.org/docs/17/functions-datetime.html),
[criptografía de Node 24](https://nodejs.org/docs/latest-v24.x/api/crypto.html),
[fragmentos de URL](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment)
y la guía instalada de Route Handlers de Next.js.

### Migración y permisos

La CLI generó la [004](../../migrations/20261229140357_secure_invitations_membership_limits_and_opening_eligibility.sql)
mediante `aws amplifygen3 local migration create --description "secure invitations membership limits and opening eligibility"`.
Se ensayó con dos cuentas efímeras en una transacción con reversión. La CLI
local impidió `SET ROLE`. Se repitió el ensayo con el rol de la herramienta y
se verificaron los permisos reales por la Data API tras aplicar. Un nombre
vacío revirtió el alta, la incorporación posterior dejó dos personas y
versión 3 y el enlace usado no pudo revocarse.

Era la única pendiente. `local migration apply` aplicó una y omitió tres.
`local gen-types --output-file src/server/db.types.ts` regeneró tipos.
Cuatro migraciones aplicadas sin pendientes ni divergencias al cierre.
Se verificaron los SHA-256 de los archivos de trabajo antes y después.
La 003 está en CRLF en esta copia. Su contenido normalizado a LF coincide
con el resumen registrado en la fase 5. No se reescribió ningún archivo anterior.

| Orden | SHA-256 de esta copia |
| --- | --- |
| 001 | `D473BB88F473A742D8701D09B06546BA90073E56C627AD8F9B74B248991345F0` |
| 002 | `E7C19B0D1107DB443F85A054C0C3EFEBFFA5B9A18E917E36C432A53B72C3DF8D` |
| 003 | `0C8ACE84D5772D9E6CE706DCB5D2EBF80FD78D49516FAC41FB6924C19A975A14` |
| 004 | `31F3F1142E83F891447EC1F82FD4AAB1594B3C56A0350EC4438FFCAF25E5BB46` |

El catálogo confirmó seis tablas con RLS, cuatro políticas y ambos triggers
nuevos activos. Se comprobaron `prosecdef`, `proconfig` y los privilegios
efectivos de ejecución, tabla y columna. Las funciones nuevas son invocadoras
con ruta de búsqueda vacía. Entre los tres roles de la aplicación, solo
`service_role` ejecuta las RPC de invitación, el helper de bloqueo y ambas
versiones de progreso. Ningún cliente lee invitaciones ni la posición de
membresía. El rol de servidor carece de DELETE sobre invitaciones.
Lint de errores vacío. Las cuatro advertencias de la fase 5 permanecen.

### Resultados reales

| Comprobación | Evidencia |
| --- | --- |
| Invitaciones | Dos ejecuciones finales de 68 solicitudes Next.js cada una, siete cuentas por ejecución. Se comprobó duración exacta, almacenamiento de resúmenes, CSRF, identidad, rol, caducidad mediante fixture, revocación, ausencia de registros parciales y rechazo de invitaciones ajenas y cruzadas. |
| Emisión concurrente | 201 y 201, mismo enlace, recurso y vencimiento. Una sola fila. |
| Mismo enlace | 200 y 410, una incorporación. |
| Dos enlaces y un cupo | 200 y 429. Seis personas, versión 7, enlace perdedor disponible y rechazo de inserción directa. |
| Aceptar y revocar | En ambas carreras ganó la aceptación con 200 y DELETE recibió 410. La revocación previa y el posterior rechazo se verificaron también en secuencia. |
| Privacidad | Acceso directo a invitaciones rechazado con 401 anónimo y 403 autenticado. RPC protegidas con 403. Sin tokens ni sus resúmenes en el archivo local `next-development.log` comprobado por la suite ni en respuestas ajenas a la emisión. |
| Integración de navegador | Edge abrió la página local con fragmento, se limpió el fragmento y el POST dio 401 sin cookie y 200 con una sesión real de prueba cargada en ese host. Fue un ensayo de navegador independiente de la interfaz pendiente. |
| Regresiones | `capsule-core.mjs` y SQL con reversión correctos. `service-role.mjs` pasó 14 solicitudes firmadas. `contributions.mjs` pasó su SQL y 113 envíos firmados. Auth pasó 27 solicitudes y recorrido en Edge. Cápsulas pasó 57 solicitudes con versiones vigentes, retiradas y revocación. |
| Copia temporal sin estado ni secretos | Instalación congelada de 456 paquetes. `bun run check` pasó ESLint, tipos, Vitest 77/77 y build. `bun run test:e2e` pasó 1/1 en Edge con mock. Se retiró la copia. |

**Ajustes verificados.** La inserción de la primera invitación ahora implica
`COLLECTING` y versión 2 incluso para fixtures directos. Las pruebas anteriores
verifican ese estado y rechazan `snapshot_version = version + 1` en lugar de
suponer que 2 siempre está fuera de rango. Dos marcas de envío sin permiso
suficiente ahora implican `canOpen = false`. Las ediciones prueban el cambio
en ambos sentidos sin exponer campos internos.

El primer ensayo HTTP de emisión reveló que `z.httpUrl()` rechaza un hostname
local sin punto y las IP de loopback. La RPC respondía 200 pero la proyección
fallaba con 503. Se adelantó la validación del origen y se verificó en Edge
el alias local documentado en la [guía](../architecture/invitations-api.md).
El contrato v1 permaneció intacto.

**Límites.** No se inspeccionaron sistemas externos de logs ni se verificó
IAM remoto o despliegue. El modo local sin clave estable no reproduce enlaces
tras perder la clave en memoria. Las suites limpiaron sus cuentas y las seis
tablas terminaron vacías. Gateway, Auth y PostgreSQL sanos, Next.js respondió
401 y `private, no-store` sin sesión.

---

## Historial del 28 de diciembre de 2026

## Fase 5 · API de cápsulas

Rama `feat/juan-capsules-api`, inicialmente limpia. Node 24.13.1, Bun 1.3.4,
Next.js 16.5.3, PostgreSQL 17.12. Se mantuvo activa la ejecución local existente.
`aws agent-toolkit list-installed-skills --agent codex` enumeró `aws-amplify`
y `aws-database`, ambas versión 3 según sus archivos locales. Se usó la guía
de selección de base de datos y la de Amplify Gen 3 para el backend de
`amplify.jsonc`. No se configuró otro motor ni un perfil de nube.

| Referencias consultadas | Aplicación |
| --- | --- |
| `backend-sdk-client.md`, `backend-sdk-server.md`, `backend-sdk-admin.md`, `backend-auth-data-api.md` | Consultas por JWT y RPC con firma SigV4 restringidas al servidor. |
| `backend-migrations-create.md`, `backend-migrations-seed-types.md` | Archivo nuevo por CLI, verificación de pendientes y regeneración con `gen-types --output-file`. |
| Tipos instalados de `backend-client-js`, `auth-js`, `db-js` 1.0.0 y transporte del SDK | `getUser`, `getSession`, `webTokenProvider` y modo local de `awsCredentialsProvider`. Se descartó la conexión directa de `db-js`. |
| Guía instalada de Next.js `app/api-reference/file-conventions/route.md` | Parámetros asíncronos en el [handler de progreso](../../src/app/api/capsules/[id]/progress/route.ts). |

Se contrastaron las guías oficiales de [servidor](https://docs.aws.amazon.com/amplify/latest/userguide/backend-server-code.html),
[conexión](https://docs.aws.amazon.com/amplify/latest/userguide/backend-database-connect.html),
[claves y roles](https://docs.aws.amazon.com/amplify/latest/userguide/backend-keys.html),
[flujo local](https://docs.aws.amazon.com/amplify/latest/userguide/backend-local-workflow.html),
[bloqueos transaccionales de PostgreSQL 17](https://www.postgresql.org/docs/17/explicit-locking.html)
y [Route Handlers](https://nextjs.org/docs/app/api-reference/file-conventions/route).

### Esquema local

La CLI creó la [003](../../migrations/20261229010035_enforce_capsule_creation_quota_and_secure_progress.sql) con
`aws amplifygen3 local migration create --description "enforce capsule creation quota and secure progress"`.
Era la única pendiente. El máximo de cápsulas preexistentes por creador fue cero.
`local migration apply` aplicó una y omitió dos. `local gen-types --output-file src/server/db.types.ts`
generó los tipos. Al cierre, tres aplicadas, sin pendientes ni divergencias.
Los SHA-256 de los dos primeros archivos coincidieron antes y después.

| Orden | SHA-256 local |
| --- | --- |
| 001 | `D473BB88F473A742D8701D09B06546BA90073E56C627AD8F9B74B248991345F0` |
| 002 | `E7C19B0D1107DB443F85A054C0C3EFEBFFA5B9A18E917E36C432A53B72C3DF8D` |
| 003 | `17C8D0C9E810813917B123C46B1C1B2C09F09E7E8516312896B7CB30314B7C5C` |

Se verificaron seis tablas con RLS, cuatro políticas, trigger de cupo activo,
restricciones de cápsulas validadas y cuatro nuevas funciones invocadoras.
El catálogo confirmó ejecución del listado solo para `authenticated`, creación
y progreso solo para `service_role` y ninguna ejecución directa del trigger
entre los tres roles de aplicación. `local db lint --level error` devolvió
`[]`. En nivel warning aparecieron `unindexed_foreign_keys` para
`capsules_organizer_membership_fk` y `contributions_current_fk`, y
`no_api_grant` para invitaciones y cargas privadas. Se conservaron los permisos.

### Ejecuciones verificadas

| Prueba | Resultado observado |
| --- | --- |
| `node tests/security/capsules-api.mjs` | 52 solicitudes a Next.js con tres cuentas. Dos 201 con el mismo UUID al reintentar concurrentemente. Último cupo con claves distintas, un 201 y un 429. Tres filas y tres organizadores, rechazo de inserción directa y RPC anterior con EW001. La misma clave con cuerpo distinto dio 409. |
| Autorización y proyecciones | 403 en lectura de resúmenes y ejecución de las dos RPC privilegiadas con sesión de usuario. Listas aisladas, B participó y creó tres propias. Idéntico 404 para ajena, revocada o inexistente. Se verificaron campos, caché e identificadores de las respuestas. |
| Progreso | Tres aportes de B sumaron una persona. Retirar el último y revocar a B redujeron los contadores. Con dos envíos de tres, el organizador vio `canOpen` verdadero. En PROCESSING, OPENED y ARCHIVED fue falso. |
| `capsule-core.mjs`, `service-role.mjs`, `contributions.mjs` | Pasaron RLS, 14 y 113 envíos firmados respectivamente en las dos últimas suites, ambas pruebas SQL con reversión y las carreras anteriores de aportes. |
| `auth-session.mjs` | 27 solicitudes y ciclo en Edge con HttpOnly. Se repitió tras compartir la detección del frontend. Ambas ejecuciones pasaron. |
| PowerShell | Listado y progreso anónimos 401, POST sin origen 403. |
| `bun run test`, `bun run typecheck` | 63 de 63 en cuatro archivos y tipos correctos. Incluye fallos simulados de red y respuestas inválidas del proveedor. |
| Copia temporal sin secretos, estado ni variables de Amplify | `bun install --frozen-lockfile` instaló 456 paquetes. `bun run check` pasó lint, tipos, 63 pruebas y build con rutas dinámicas. `bun run test:e2e` pasó 1/1 en Edge con la muestra local. |
| Proveedor inaccesible | Se levantó el build aislado y se apuntó Auth a un puerto de loopback cerrado con valores aleatorios en memoria. Las tres rutas respondieron 503 UNAVAILABLE, no-store y requestId consistente. Se retiró la copia temporal. |

Cada suite confirmó la eliminación de sus cuentas. Al cierre las seis tablas
de negocio tenían cero filas. Gateway, Auth y PostgreSQL sanos, Mailpit activo
y Next.js respondió 401 privado sin sesión. Los comandos de Docker, dependencias
y navegador necesitaron acceso fuera del aislamiento de Windows.

**Límites.** Se prepararon membresías y estados con fixtures de la Data API.
Se comprobó la baja ya confirmada. La consistencia durante una baja se basa
en una única sentencia SQL, sin prueba de carrera de revocación. La firma
local no demuestra autorización IAM remota. Sin despliegues ni pruebas en AWS.
El [documento de integración](../architecture/capsules-api.md) recoge las
decisiones provisionales sobre archivadas y apertura.

---

## Fase 4 · Sesiones del servidor

Rama `feat/juan-auth-session`, inicialmente limpia. Node 24.13.1, Bun 1.3.4,
Next.js 16.5.3, SDK Gen 3 `auth-js` y `backend-client-js` 1.0.0.
`aws agent-toolkit list-installed-skills --agent codex` enumeró
`aws-amplify` y `aws-auth`. Se leyeron sus archivos locales, versiones 3 y 1
respectivamente. La segunda habilidad trata Cognito. Este proyecto declara
Gen 3 en `amplify.jsonc` y usa su Auth nativo.

| Referencia de aws-amplify | Decisión comprobable |
| --- | --- |
| `backend-sdk-server.md` y `backend-sdk-auth.md` | POST al backend desde Next.js, copia de la cookie nativa y validación por solicitud con `createServerAuth().getUser()`. Se contrastaron los tipos y el transporte instalados. |
| `backend-auth-signin.md` | Clave publicable, Origin confiable en POST y cierre en el proveedor antes de caducar la cookie. |
| `backend-auth-signup-email.md` | Conservar el alta automática actual y contemplar el alta sin sesión y la verificación futura. |

Se contrastó con las guías oficiales de [sesión en servidor](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-server-side.html),
[contraseña](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-password.html)
y [claves y roles](https://docs.aws.amazon.com/amplify/latest/userguide/backend-keys.html).
La [arquitectura](../architecture/authentication.md) incluye el contrato
propuesto para Deiver y los comandos de validación.

### Pruebas observadas

El entorno de Amplify ya estaba activo y se conservó. `local status` mostró
gateway, base y Auth sanos. Mailpit estaba activo. `local migration list`
mostró dos aplicadas, sin pendientes ni divergencias. Una prueba directa
con una cuenta efímera confirmó el alta 200 sin verificación, duplicado 422
y cierre 200. La lectura posterior carecía de usuario. Se retiró la cuenta.

| Ejecución | Resultado |
| --- | --- |
| `node tests/security/auth-session.mjs` | Dos ejecuciones correctas de 27 solicitudes cada una a Next.js y recorrido adicional en Playwright con Edge. Se eliminaron las dos cuentas de cada ejecución. |
| Registro y login | 201 con usuario mínimo y correo sin verificar, duplicado 409, login 200. Mismo 401 y mensaje para clave errónea y cuenta inexistente. |
| Sesión y cierre | Lecturas concurrentes aisladas para A y B. Cookie falsa, alterada o duplicada rechazada. Cierre 204, repetición de la cookie anterior 401. B conservó acceso. |
| Navegador y HTTP | Edge inició sesión, leyó el usuario y cerró sesión. La cookie quedó fuera de document.cookie. Se verificaron atributos locales, respuestas sin datos de sesión en JSON, IDs únicos, no-store, rechazo de campos extra y orígenes ajenos. |
| PowerShell 5.1 | GET anónimo 401 y POST de cierre sin Origin 403. |
| Regresiones con Docker | `capsule-core.mjs` pasó con integridad y RLS, `service-role.mjs` con 14 solicitudes firmadas, `contributions.mjs` con 113. Limpieza de sus cuentas y filas temporales. |
| Comprobaciones aisladas | `bun install --frozen-lockfile` instaló 456 paquetes. `bun run check` pasó lint, tipos, Vitest 40/40 y build con las cuatro rutas de Auth dinámicas. `bun run test:e2e` pasó 1/1 con Edge y mock. |

El build y el E2E usaron una copia temporal del código, pruebas, lockfile y
configuración de Next.js sin estado ni variables de backend para evitar el
bloqueo del servidor existente. El primer intento de limpieza falló por una
ruta larga de Windows tras el E2E. La eliminación con ruta extendida se
completó y se verificó. El sandbox requirió acceso al motor Docker, Edge y
la caché de Bun para las comprobaciones.

**Límites.** Vitest simuló las respuestas de red para verificación pendiente,
renovación y variantes HTTPS de cookies, fallo de clave, cuota y caída del
proveedor. No se detuvo el backend compartido. El alta actual no requiere
correo y no se probó entrega de enlaces. No se verificaron un entorno
desplegado ni la renovación por vencimiento real. Sin cambios de permisos,
migraciones, contrato, dependencias, recursos AWS ni configuración de Amplify.

---

## Aportes privados y concurrencia

Rama `infra/juan-contributions`, PostgreSQL 17.12, Node 24.13.1, Bun 1.3.4 y
SDK de backend 1.0.0. Se confirmó `aws-amplify` v3 mediante AWS Agent Toolkit
y se consultaron `backend-migrations-create.md`, `backend-auth-grants-rls.md`,
`backend-sdk-admin.md` y `backend-migrations-seed-types.md`. El punto de
partida era la 001 aplicada sin divergencias y con permiso de servidor para
actualizar `capsules.version` y `memberships.has_submitted`.

### Aplicación local

- `aws amplifygen3 local migration create --description "create contributions versions and media uploads"`
  generó la [migración 002](../../migrations/20261228233725_create_contributions_versions_and_media_uploads.sql).
- Se concatenó el SQL pendiente y la [prueba de integridad](../../tests/security/contributions-integrity.sql)
  en una única transacción temporal con dos cuentas ficticias. Se ejecutó
  mediante `aws amplifygen3 local db query --file` con `--all-results`.
  Las 38 sentencias terminaron con el bloque de pruebas y `ROLLBACK`. Se
  eliminaron la copia temporal y ambas cuentas.
- `aws amplifygen3 local migration apply` aplicó una y omitió la 001.
  `local migration list` mostró dos aplicadas sin pendientes ni divergencias.
  `local db lint --level error` devolvió `[]`. Los avisos `no_api_grant`
  para invitaciones y cargas son intencionales. `local gen-types --output-file src/server/db.types.ts`
  generó las seis tablas y las cuatro RPC de servidor.
- Los catálogos confirmaron para la 002 tres PK, cinco FK, doce `CHECK`,
  un UUID de objeto único, nueve índices, cinco triggers habilitados y
  siete funciones invocadoras con ruta fija. Las tres tablas tienen RLS.
  Se comprobaron los privilegios de tabla, columna y ejecución. Solo las
  dos políticas de lectura de aporte propio y versión vigente dan acceso
  de cliente. El rol de servidor carece de borrado en las tres tablas y
  de actualización de versiones históricas.

### Resultados de la Data API local

`node tests/security/contributions.mjs` pasó con 113 envíos SigV4 en el
recorrido final y controles separados de Auth para A, B, C y anónimo.
Las consultas posteriores a los fallos se hicieron antes de la limpieza.

| Caso | Respuesta y comprobación |
| --- | --- |
| Alta y edición de texto | 200 en ambas. Versiones 1 y 2 con textos y decisiones de compartir independientes. |
| A organizador y C ajeno leen el aporte de B | 200 con cero filas de identidad y contenido. B tampoco vio el de A. |
| B consulta su aporte | 200 con una identidad y una sola versión, la vigente. |
| Anónimo | 401 con `42501` en las tres tablas. |
| B pide metadatos, `upload_id`, escrituras o cualquiera de las tres RPC | 403 con `42501`. |
| Servidor intenta cambiar propietario, sobrescribir historial o borrar filas | 403 con `42501`. |
| Versión antigua, autor o cápsula incorrectos al editar | 400 con `P0001`. No cambia la versión. |
| Texto inválido, declaración incompatible, tipo incorrecto, carga ausente, pendiente, rechazada, vencida o ajena | 400 con `23514`. Se comprobó también otra cápsula del mismo autor y el vencimiento real de una carga previamente validada. |
| Edición de foto | 200. Las dos versiones retuvieron la misma carga. |
| Dos ediciones independientes sobre versión 2 | 200 y 400 `P0001`. Quedaron tres versiones y la cápsula avanzó una vez. |
| Dos altas independientes con dos posiciones ocupadas | 400 `23514` y 200. Quedaron tres activos. Un cuarto intento volvió a fallar. |
| Retirada | 204. El aporte dejó de ser visible, el servidor conservó su historial y se pudo reutilizar la posición. |
| Cierre | Altas y ediciones denegadas con 400 en `PROCESSING`, `OPENED` y `ARCHIVED`. Dos retiradas posteriores llevaron la cápsula de 11 a 13 conservando la instantánea 11. Solo la última apagó la marca de envío de B. |
| Revocación de B en la segunda cápsula | La misma sesión pasó de una fila a cero. Alta y edición devolvieron 400. |

Las dos carreras usaron `Promise.all` con dos instancias del SDK, sin
reintentos. Se comprobó el resultado persistido. No se midieron tiempos de
espera de los bloqueos ni rendimiento bajo carga. El código 400 es interno
de la Data API. El adaptador HTTP v1 aún debe traducir conflictos y cuotas.
El SQL con reversión comprobó además la FK diferida, el salto de versiones,
inmutabilidad, límites de texto Unicode, duración del audio y consistencia
de los metadatos. Las cargas son datos ficticios, sin validación de bytes
ni objetos S3. Las pruebas no cubren IAM, trabajos ni limpieza de derivados.

### Regresión

`node tests/security/capsule-core.mjs` pasó junto con su SQL de integridad.
`node tests/security/service-role.mjs` pasó con 14 solicitudes firmadas.
Las tres suites retiraron sus cuentas y filas temporales en `finally`.
`bun run test` aprobó 26 de 26 pruebas. `bun run check` terminó con código
0 tras ESLint, TypeScript, Vitest y la compilación de las siete rutas.
`bun run test:e2e` con Edge pasó 1/1 en una copia temporal aislada
del frontend que se retiró al terminar. La
[guía local](../aws/local-development.md#aportes-privados) explica cómo repetir la validación.

---

## SigV4 local y service_role

Rama `infra/juan-platform`, migración `20261228222101_create_capsule_core`
aplicada sin divergencias. Se comprobó la habilidad instalada con
`aws agent-toolkit list-installed-skills --agent codex`. Se consultaron las
referencias de `aws-amplify` v3 `backend-sdk-admin.md`, `backend-sdk-client.md`
y `backend-auth-data-api.md`, los tipos y el transporte del SDK instalado y
la [guía de roles de Amplify](https://docs.aws.amazon.com/amplify/latest/userguide/backend-keys.html).

Con Node 24.13.1 y Bun 1.3.4, desde la raíz y con el entorno ya activo,
se ejecutaron las siguientes comprobaciones.

```sh
aws amplifygen3 local status --query data.services --output json
aws amplifygen3 local migration list
node tests/security/service-role.mjs
node tests/security/capsule-core.mjs
bun run test
bun run check
```

El [test de servidor](../../tests/security/service-role.mjs) usa
`@aws-amplifygen3/backend-client-js` 1.0.0. El destino procede de
`amplify.local.json` y se valida antes de llamar a la CLI. Se comprueba la
coincidencia con el estado del backend y se bloquea cualquier cambio de
origen o redirección. Se probaron por separado tres destinos de loopback
válidos y seis entradas inválidas sin enviar tráfico de prueba al exterior.

El cliente de servidor usa el proveedor ficticio integrado para loopback.
El proveedor explícito falla si se invoca. La CLI local se ejecuta sin
perfiles heredados, archivos de credenciales ni metadatos de instancia.
Se desactivaron los reintentos de la Data API privilegiada. Antes de cada
envío, el transporte comprueba el esquema AWS4-HMAC-SHA256, el alcance
de servicio, los encabezados firmados, el formato de firma, la fecha y la
ausencia de clave publicable. Los valores de autenticación no se registran.

### Resultados observados

| Actor y operación | HTTP | Resultado comprobado |
| --- | --- | --- |
| Servidor, POST RPC `create_capsule_with_organizer` | 200 | UUID nuevo |
| Servidor, GET cápsula y membresías | 200, 200 | Una cápsula `DRAFT` versión 1 de A y exactamente una membresía `ORGANIZER` activa de A |
| Servidor, POST y GET invitación | 201, 200 | Una fila con el digest generado en memoria |
| Anónimo y A, GET invitación | 401, 403 | Ambos con `42501` |
| A y C, GET cápsula | 200, 200 | A leyó una fila y C ninguna |
| C, POST RPC con argumentos válidos | 403 | `42501` |
| Servidor, DELETE en cada una de las tres tablas | 403 en las tres | `42501` y tres GET posteriores con 200 y una fila cada uno |
| Servidor, POST RPC con nombre en blanco | 400 | `23514` al insertar la membresía |
| Servidor, GET cápsulas y membresías de C tras el fallo | 200, 200 | Cero filas en ambas lecturas antes de la limpieza |

**Ejecución final aprobada.** Las 14 solicitudes privilegiadas pasaron por
el transporte firmado. Las cinco solicitudes de control usaron la clave
publicable sola o con la sesión de A o C. Solo la limpieza de esta prueba
utilizó SQL administrativo. El bloque `finally` retiró las dos cuentas
y los datos de la ejecución.

**Diagnóstico de la primera ejecución.** La aserción inicial esperaba
409 con `WRITE_CONFLICT` para la RPC inválida. La API devolvió 400 con
`23514` por la restricción `CHECK`. Se corrigió la aserción y se repitió
todo el recorrido. La primera ejecución también retiró sus dos cuentas.
Sin fallos ni bloqueos pendientes en los casos solicitados.

**Regresión.** La prueba de cápsulas, integridad y RLS pasó y retiró sus
tres usuarios. Vitest pasó 26/26. `bun run check` completó ESLint, tipos,
Vitest y build. `bun run test:e2e` con `PLAYWRIGHT_CHANNEL=msedge` pasó 1/1
en una copia temporal del frontend para mantener activo el servidor original.

**Límite.** El SDK genera las firmas en Node. El gateway local reconoce la
solicitud firmada, pero no autentica criptográficamente su firma ni valida
su alcance. El resultado acredita los permisos de PostgreSQL y el flujo local.
No acredita IAM ni la autorización de un entorno desplegado. `service_role`
omite RLS y debe quedar en el servidor con autorización de negocio previa.
Véase la [guía de ejecución](../aws/local-development.md#acceso-de-servidor-por-sigv4).

---

## Validación fullstack local · infra/juan-platform

Se verificó el registro con `aws agent-toolkit list-installed-skills --agent codex`
y se leyó la habilidad instalada `aws-amplify`, campo `version: 3`. Se usaron
las referencias del Toolkit para tomar estas decisiones:

| Referencia | Aplicación en EchoWeave |
| --- | --- |
| `backend-start.md`, `backend-local-setup.md` | [amplify.jsonc](../../amplify.jsonc) ya tenía activos frontend y backend, con correo y contraseña. También existían el estado local y la contraseña de base de datos. No se respaldó un marcador ni se repitió la inicialización. |
| `getting-started.md` | Se mantuvo `next build` separado del adaptador oficial. El empaquetado con Bun detectó Next.js 16.5.3 y completó el adaptador nativo. |
| `backend-local-run.md`, `backend-local-dev-server.md` | Un solo arranque para backend y Next.js; no se copiaron variables de Amplify. Se comprobó el origen del servidor con una petición OPTIONS. |
| `backend-auth-data-api.md` | Se comprobaron la descripción OpenAPI y la respuesta a una tabla inexistente sin crear tablas ni usar acceso administrativo. |
| `backend-local-commands.md`, `backend-troubleshooting-stack.md` | Se consultó el estado por servicio, se hizo una consulta SQL de solo lectura y se verificó el apagado sin borrar datos. |

### Estado inicial y entorno

`git status --short --branch` mostró cambios previos en `.gitignore`,
`package.json`, `bun.lock` y un `amplify.jsonc` sin rastrear. La configuración
no era el marcador descrito en la evidencia histórica. Los cuatro SDK
`@aws-amplifygen3/{auth-js,backend-client-js,db-js,postgrest-js}` 1.0.0 y
`@aws-amplifygen3/adapter-nextjs` 1.1.1 ya estaban declarados y resueltos.
No se añadieron dependencias ni otro lockfile en esta validación.

Windows, Node 24.13.1, Bun 1.3.4, TypeScript 5.9.3, AWS CLI 2.44.8.
`docker desktop status` mostró `stopped`, pero `docker version` y `docker info`
confirmaron que el motor Linux de Docker Desktop 29.6.1 respondía. Fue
necesario acceder al motor y a la caché de Bun fuera del sandbox.

### Pruebas durante la ejecución

`aws amplifygen3 local run` verificó la imagen y arrancó Next.js mediante
`bun run dev --hostname localhost`. Docker mostró puertos publicados solo
en loopback. Se usaron las direcciones de la CLI, no puertos fijos en la app.

| Servicio | Resultado observado | Límite |
| --- | --- | --- |
| Gateway y PostgreSQL | `aws amplifygen3 local status`: ambos `healthy`. `aws amplifygen3 local db query "SELECT 1 AS health_check"` devolvió `[{"health_check":"1"}]`. | Conexión y ejecución SQL reales; sin tablas de negocio. |
| Auth | `healthy`; GET `/auth/get-session` HTTP 200 sin sesión. OPTIONS HTTP 200 con el origen de Next.js permitido. | Sin registro, inicio de sesión ni recuperación de cuenta. |
| Data API | GET `/rest/` HTTP 200 con OpenAPI; tabla inexistente HTTP 404, `PGRST205`. | Sin CRUD de dominio ni pruebas RLS. |
| Consola y Mailpit | Ambas interfaces devolvieron HTML con HTTP 200. Mailpit figuró como `running`. | Sin operaciones administrativas ni envío de correo. |
| Next.js | GET `/` HTTP 200 con EchoWeave, sin título de muestra ni `analysisInput`. | Sin integración funcional de la UI con Auth o datos. |

`aws amplifygen3 local stop` salió con código 0; el estado posterior indicó
backend y correo detenidos. Windows requirió cerrar por separado el árbol de
Bun verificado de esta ejecución; el proceso de `local run` terminó con código
1 por ese cierre. Se comprobaron libres los puertos de los servicios.

### Comprobaciones posteriores

- `bun install --frozen-lockfile`: 456 paquetes instalados tras resolver el
  acceso a la caché; el hash de `bun.lock` no cambió.
- `bun run check` con el indicador de mock activo: ESLint y TypeScript sin
  errores, 26/26 pruebas Vitest en dos archivos y build correcto de cuatro
  rutas estáticas y tres dinámicas de la aplicación.
- `bun run test:e2e` con `PLAYWRIGHT_CHANNEL=msedge`: 1/1. Con Amplify
  detenido y sin perfil AWS, Playwright arrancó el servidor independiente,
  comprobó la muestra en la portada y la separación de `/demo`.
- `bunx @aws-amplifygen3/adapter-nextjs`: salida 0, manifiesto, archivos
  estáticos y servidor en `.amplify/`. En 108 archivos de `.amplify/static`
  y `.next/server/app` no se hallaron los marcadores de la muestra buscados
  ni la contraseña local de PostgreSQL.
- `git check-ignore --no-index`: 31 exclusiones y 8 rutas versionables
  correctas. El análisis de patrones y la comparación con la contraseña
  local no detectaron coincidencias en los archivos candidatos a Git.
  No es una garantía frente a todos los formatos de secreto.

No se ejecutaron operaciones de Terraform, aprovisionamiento, despliegue,
commit ni push. No hubo migraciones de dominio. Véase la
[guía reproducible](../aws/local-development.md).

---

## Evidencia histórica: arranque del frontend antes de Gen 3

Lo que sigue corresponde a la fase anterior, no al estado actual.

### Alcance y procedencia

Arranque local de la sección 3 de [INICIO_CODEX](../equipo/INICIO_CODEX.md).
El [registro existente](aws-amplify-skill.json) identifica Codex y
`aws-amplify`. Durante esta sesión se leyó directamente el archivo local
`SKILL.md` de esa habilidad y se confirmó el campo `version: 3`.
También se consultaron las referencias incluidas `references/getting-started.md`
y `references/core-app.md`. La comprobación local `aws --version` indicó
AWS CLI 2.44.8. No se consultaron identidades ni recursos de AWS.

### Decisiones aplicadas

| Orientación de la habilidad | Cambio o decisión verificable |
| --- | --- |
| Identificar la generación antes de configurar el proyecto | El marcador existente `amplify.jsonc` apunta a Gen 3. Contiene únicamente `{}` y se preservó sin tratarlo como configuración operativa. |
| Revisar la compatibilidad del adaptador con Next.js 16.2 o posterior y Node 24 | [package.json](../../package.json) fija Next.js 16.5.3, Node 24.x y Bun 1.3.4. El [CI](../../.github/workflows/ci.yml) usa estas herramientas sin permisos de despliegue. |
| Separar la compilación de la aplicación del adaptador de alojamiento | `build` ejecuta `next build`. No se instaló el adaptador ni se habilitaron `cacheComponents` o `partialPrefetching`. El build local usa tipografías del sistema. |
| Mantener salidas generadas y secretos fuera de Git y de los componentes cliente | [.gitignore](../../.gitignore) excluye `.amplify/`, `.secrets/`, `amplify.local.json` y variables locales. [El módulo de muestra](../../src/server/mock-progress.ts) se limita al servidor y exige desarrollo más activación explícita. |

### Comprobaciones locales

Entorno Windows con Node 24.13.1 y Bun 1.3.4. Los resultados resumen las
ejecuciones finales. El entorno restringido denegó inicialmente la lectura
de dependencias enlazadas a la caché de Bun. Se repitieron la instalación
congelada y las validaciones con acceso a dicha caché.

- `bun install` generó `bun.lock`. `bun install --frozen-lockfile` pasó.
- `bun run check` con `ECHOWEAVE_MOCK=true` pasó en orden. ESLint y TypeScript
  finalizaron sin errores, Vitest ejecutó 26 pruebas en dos archivos y Next.js
  compiló cuatro rutas estáticas y tres dinámicas de la aplicación.
- `bun run test:e2e` con `PLAYWRIGHT_CHANNEL=msedge` pasó una prueba en
  Microsoft Edge 159 (Chromium). Playwright inició el servidor de desarrollo,
  comprobó la portada con muestra y la independencia de `/demo`.
- Con el indicador de muestra aún activo, se sirvió el build con `next start`
  en la interfaz local. Las siete rutas respondieron HTTP 200 con encabezado
  principal y sin los marcadores de muestra buscados. Se detuvo el servidor.
- Se buscaron `analysisInput`, `dos-muelles.json`, `Dos muelles` y `otro muelle`
  en 51 archivos JS, HTML y RSC de `.next/static` y `.next/server/app`.
  Se encontraron cero coincidencias. Esta comprobación cubre la base actual.
- `git check-ignore` confirmó 16 exclusiones y 8 rutas que pueden incorporarse
  a Git, entre ellas `.env.example`, el contrato, el JSON ficticio, `bun.lock`,
  el bloqueo del proveedor de Terraform y una ruta SQL de prueba.

El contrato v1 queda pendiente de aprobación por los cuatro integrantes.
No se inicializó Amplify, no se ejecutó Terraform ni se crearon recursos.
Quedan sin probar el adaptador, el backend, el CI remoto y cualquier despliegue.
