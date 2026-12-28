# AWS Agent Toolkit y EchoWeave · 28 de diciembre de 2026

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
