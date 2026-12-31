# Arquitectura del backend de EchoWeave

**Decisión vigente.** EchoWeave es un monolito modular Next.js organizado por
funcionalidad (*Package by Feature*). Las rutas HTTP, los servicios y los
repositorios de la aplicación se ejecutan en el mismo servidor Next.js.
Cada módulo reúne el código de su funcionalidad. Amplify Gen 3 proporciona
Auth y la Data API de PostgreSQL. El servidor accede a ellos a través de los
clientes compartidos.

Hay catorce operaciones HTTP y un alias en trece archivos de rutas. La API
cubre [autenticación](authentication.md), [cápsulas](capsules-api.md),
[invitaciones](invitations-api.md) y [aportes privados](contributions-api.md).
Las [reglas del MVP](business-rules.md)
distinguen el cálculo de elegibilidad de la apertura real, aún pendiente.

## Mapa del código

```text
src/
  app/api/
    auth/{register,login,session,logout}/route.ts
    capsules/
      route.ts                       POST y GET
      [id]/
        progress/route.ts            GET
        mine/route.ts                GET v1
        contributions/route.ts       POST
        contributions/mine/route.ts  Alias GET
        contributions/[contributionId]/route.ts  PATCH y DELETE
        invites/route.ts             POST
        invites/[inviteId]/route.ts  DELETE
    invites/accept/route.ts          POST
  contracts/v1.ts
  server/
    auth/
      client.ts
      require-user.ts
      schemas.ts
      session.ts
    capsules/
      service.ts
      repository.ts
    contributions/
      service.ts
      repository.ts
    invitations/
      service.ts
      repository.ts
      token.ts
    db/client.ts
    db.types.ts
    http/
      errors.ts
      input.ts
      response.ts
    mock-progress.ts
    authorization/.gitkeep          Reservado
    aws/.gitkeep                    Reservado
migrations/                         SQL 001 a 005
```

La URL determina dónde vive el handler. La operación determina el módulo.
Por ejemplo, emitir una invitación está bajo `capsules/[id]/invites` y
aceptarla está bajo `invites/accept`. Ambas operaciones pertenecen a
`src/server/invitations/`.

| Ubicación | Responsabilidad |
| --- | --- |
| [Route Handlers](../../src/app/api/) | Reciben método, parámetros y cuerpo. Aplican las comprobaciones de origen y sesión pertinentes, validan la entrada, invocan el servicio y serializan JSON, cabeceras y estado HTTP. |
| [Contratos](../../src/contracts/v1.ts) | Esquemas Zod y tipos compartidos de entradas, respuestas y errores. Los esquemas internos se mantienen fuera de las proyecciones de navegador. Los cambios se acuerdan según [CONTRIBUTING](../../CONTRIBUTING.md). |
| [Auth](../../src/server/auth/) | Registro, login, lectura y renovación de sesión, logout y validación de identidad con Amplify. Sus rutas usan directamente los adaptadores de Auth. |
| [Cápsulas](../../src/server/capsules/) | Creación idempotente, listado personal y progreso de miembros activos. |
| [Aportes](../../src/server/contributions/) | Recibos de creación, lectura privada, edición optimista y retirada por el autor. |
| [Invitaciones](../../src/server/invitations/) | Emisión, aceptación y revocación. `token.ts` encapsula la derivación y validación de tokens. |
| [DB](../../src/server/db/client.ts) | Clientes de la Data API por solicitud, con JWT o firma SigV4. [db.types.ts](../../src/server/db.types.ts) es generado y describe filas y RPC internas. |
| [HTTP](../../src/server/http/) | `HttpError`, validación del origen, respuesta privada, identificación de solicitudes y mensajes públicos de error. |
| [Muestra local](../../src/server/mock-progress.ts) | Proyección de progreso para la portada, solo en desarrollo con `ECHOWEAVE_MOCK=true`. Las rutas de negocio siempre necesitan el backend real. |
| [Migraciones](../../migrations/) | Esquema, restricciones, permisos, RLS, funciones y triggers. El historial aplicado se conserva intacto. |
| `src/server/authorization/` | Reserva para políticas reutilizables cuando varias funcionalidades necesiten la misma regla. Hoy solo contiene un marcador. |
| `src/server/aws/` | Reserva para futuros clientes e integraciones AWS de servidor. Hoy solo contiene un marcador. |

Dentro de cada funcionalidad, **el servicio** orquesta el caso de uso, aplica
reglas de negocio y autorización específica, coordina repositorios y valida
la proyección de salida. Si la autorización depende de datos que pueden cambiar
en paralelo, el servicio debe exigir que la operación SQL la compruebe en la
misma consulta o transacción.

**El repositorio** traduce los argumentos a parámetros tipados de la Data API,
ejecuta consultas o RPC y traduce sus resultados, cardinalidad y errores
conocidos. El servicio elige los campos que llegan al navegador. El handler
decide cómo enviarlos.

## Recorrido de una solicitud

```mermaid
flowchart TD
    B[Navegador] --> H[Route Handler]
    H --> HTTP[http · origen y respuesta privada]
    H --> A[auth · identidad y sesión]
    A --> P[Amplify Auth]
    H --> Z[contracts · validación Zod]
    H --> S[Servicio de la funcionalidad]
    S --> Z
    S --> R[Repositorio de la misma funcionalidad]
    R --> D[db · cliente por solicitud]
    D -->|JWT| U[Data API · authenticated y RLS]
    D -->|SigV4| V[Data API · service_role]
    U --> PG[(PostgreSQL)]
    V --> PG
```

1. El handler envuelve la operación en `privateResponse`. Las mutaciones con
   cookie verifican `Origin` mediante `checkOrigin`. En las rutas de negocio,
   [requireUser](../../src/server/auth/require-user.ts) comprueba la sesión
   con `getUser()` de Amplify. El servidor obtiene la identidad de esa sesión.
2. El handler lee los parámetros asíncronos y valida el cuerpo JSON estricto
   cuando corresponde. El servicio comprueba los identificadores y condiciones
   propios del caso de uso.
3. El repositorio invoca la RPC con la identidad verificada o con el JWT de
   esa misma sesión. PostgreSQL aplica los permisos y las reglas transaccionales.
4. El servicio proyecta y valida la respuesta. El handler devuelve el estado
   y las cabeceras. `privateResponse` aplica `Cache-Control: private, no-store`
   y `X-Request-Id` también ante errores. Los errores conocidos usan
   `ErrorSchema`. Un fallo inesperado se convierte en 503 sin detalles internos.

### Crear una cápsula

`POST /api/capsules` entra por el [handler](../../src/app/api/capsules/route.ts).
Tras verificar origen y sesión, valida `{title,prompt}` con
`Requests.createCapsule` y pasa la clave de idempotencia al
[servicio](../../src/server/capsules/service.ts). Este obtiene el nombre visible
de la identidad verificada, evita usar un correo y llama a
[insertCapsule](../../src/server/capsules/repository.ts).

La RPC `create_capsule_once` toma el bloqueo del creador, resuelve reintentos
y llama a `create_capsule_with_organizer` para las altas nuevas. El trigger
asigna uno de tres cupos. La cápsula, la membresía organizadora y los
resúmenes de idempotencia se confirman juntos. Se valida
`Responses.createCapsule` y se devuelve 201 con el recibo original
`{id,version:1,status:"DRAFT"}`. Una repetición válida conserva ese recibo
aunque la cápsula haya avanzado de estado.

### Aceptar una invitación

`POST /api/invites/accept` llega al [handler](../../src/app/api/invites/accept/route.ts)
con el token en el cuerpo. Verificados origen y sesión, se aplica
`Requests.acceptInvite`. El [servicio](../../src/server/invitations/service.ts)
valida la codificación, calcula el SHA-256 y elige el nombre visible.
El [repositorio](../../src/server/invitations/repository.ts) envía a
`accept_capsule_invitation` solo el resumen, la identidad verificada y el nombre.

La RPC localiza la cápsula, la bloquea y después bloquea la invitación.
Comprueba vigencia, estado, uso, revocación y membresías anteriores. El trigger
de membresía exige una posición libre entre seis, incluido el organizador.
El alta, el consumo y el incremento de versión se confirman juntos. Si algo
falla se revierte la transacción. El servicio valida `Responses.acceptInvite`
y el handler devuelve 200 con `{capsuleId,role:"MEMBER"}`.

## Identidad y permisos

La **autenticación** determina quién presenta una sesión vigente. La
**autorización** decide qué puede hacer esa persona sobre un recurso. Por
ejemplo, una sesión válida permite solicitar progreso, pero la RPC exige
membresía activa. Emitir o revocar una invitación exige además ser organizador.

| Acceso | Cómo se obtiene | Uso actual y control |
| --- | --- | --- |
| `userDb(userId)` | Obtiene el JWT mediante `getSession()` y comprueba que la identidad coincida con `requireUser()`. | `list_my_capsules` se ejecuta como `authenticated`. Las políticas RLS filtran por membresía activa. |
| `serviceDb()` | Firma solicitudes SigV4 del servidor. En loopback de desarrollo usa el modo local del SDK. | Creación, progreso e invitaciones. `service_role` omite RLS. Las RPC comprueban explícitamente las condiciones de cada operación con la identidad suministrada por el servidor. |

Los permisos de tabla, columna y función siguen siendo relevantes para ambos
roles. Las RPC usan `SECURITY INVOKER` y una ruta de búsqueda fija. Las
restricciones, índices únicos y triggers protegen las invariantes también en
escrituras directas. La autorización del usuario final sigue dependiendo de que
el servidor invoque la operación correcta con una identidad verificada.

La 004 conserva `capsule_progress` de la 003. La API usa
`capsule_progress_v2`, que comprueba la membresía y calcula los contadores y
la elegibilidad en una misma instantánea. Una persona puede haber enviado un
aporte sin permitir compartirlo. El resultado público incluye `canOpen` y
omite el rol interno, el contenido y los permisos individuales. El futuro
cierre deberá revalidar todas las condiciones. Véase el [modelo relacional](database.md).

La 005 aplica el mismo reparto de permisos a los aportes. El listado
`list_my_contributions` usa JWT y RLS. Las tres mutaciones usan SigV4.
La autorización para retirar se conserva incluso después de perder la
membresía activa. [Detalle y secuencia](contributions-api.md).

## Configuración y secretos

La [guía local](../aws/local-development.md) separa la portada independiente
del entorno fullstack. Amplify inyecta `AMPLIFY_BACKEND_URL` y
`AMPLIFY_BACKEND_PUBLISHABLE_KEY`. No duplicarlos en archivos de entorno.
Usar `ECHOWEAVE_APP_ORIGIN` para el origen exacto de la aplicación cuando
corresponda. En producción se exige HTTPS. Mantener los clientes y secretos
en el servidor, fuera de `NEXT_PUBLIC_*`, logs y respuestas.

### Clave de invitaciones

[signingKey](../../src/server/invitations/token.ts) espera
`ECHOWEAVE_INVITE_SIGNING_KEY` con **32 bytes aleatorios expresados mediante
64 caracteres hexadecimales**. Admite mayúsculas o minúsculas, sin espacios
ni prefijo `0x`. Una variable definida pero vacía también es inválida.
La clave de servidor, la cabecera `Idempotency-Key` y el token del enlace son
tres valores distintos.

| Situación | Efecto sobre la emisión |
| --- | --- |
| Variable ausente fuera de producción | Se crea una clave en memoria al emitir por primera vez. Al perder el proceso o cambiar de instancia puede cambiar la clave. |
| Misma clave estable tras reiniciar Next.js | El mismo usuario, cápsula y clave de intento permiten reproducir el mismo enlace mientras sea admisible y siga vigente. |
| Clave distinta, incluido un reinicio con clave efímera | Repetir la emisión de un enlace aún vigente con la misma clave de intento produce 409 por discrepancia. No se duplica la invitación. |
| Formato incorrecto o clave ausente en producción | La emisión falla con 503. La aceptación se valida por el resumen ya guardado. |

**Cambiar la clave no revoca enlaces.** El servidor deriva el token de emisión
con HMAC-SHA-256 y guarda el resumen SHA-256 del token y otro del intento.
Para aceptar, compara el resumen del token recibido. Un enlace anterior
sigue sujeto a uso único, revocación, capacidad, estado y caducidad de 24 horas.
Para invalidarlo se debe revocar la invitación pendiente.

#### Generación local opcional

Desde la raíz del proyecto, este ejemplo de PowerShell para Node 24 **crea
`.env.local` solo si aún no existe**. La opción `wx` impide sobrescribir un
archivo existente. La clave se escribe directamente en el archivo y no se
imprime. Ejecutarlo únicamente si se necesita una clave local estable.

```powershell
@'
const { randomBytes } = require("node:crypto")
const { writeFileSync } = require("node:fs")
const key = randomBytes(32).toString("hex")
writeFileSync(".env.local", "ECHOWEAVE_INVITE_SIGNING_KEY=" + key + "\n", {
  flag: "wx",
  mode: 0o600
})
'@ | node -
```

Si ya existe `.env.local`, conservarlo. Para configurarlo manualmente, usar
un generador seguro de contraseñas para obtener 32 bytes en hexadecimal y
guardar una sola asignación `ECHOWEAVE_INVITE_SIGNING_KEY=<64 dígitos hexadecimales>`
sin los signos de marcador. Mantener el archivo fuera de Git y restringir el
acceso al usuario local. En Windows revisar los permisos de la carpeta.
No copiar la clave a [`.env.example`](../../.env.example).

Para el siguiente arranque, comprobar que el entorno del proceso o
`.env.development.local` no tengan un valor de mayor prioridad. Next.js omite
`.env.local` en modo de prueba. Referencias de [variables de Next.js](https://nextjs.org/docs/app/guides/environment-variables),
[aleatoriedad de Node](https://nodejs.org/docs/latest-v24.x/api/crypto.html)
y [creación exclusiva de archivos](https://nodejs.org/docs/latest-v24.x/api/fs.html).

### Sesiones entre localhost e invite.localhost

En desarrollo, [invitationOrigin](../../src/server/http/response.ts) usa
`invite.localhost` con el puerto de Next.js para satisfacer el nombre con
punto requerido por `z.httpUrl()` de v1. El alias local debe coincidir con
`Host` y `Origin`. No se autoriza cualquier subdominio de desarrollo.

El [adaptador de sesión](../../src/server/auth/session.ts) establece la cookie
con `HttpOnly`, `Path=/`, `SameSite=Lax` y sin `Domain`. Usa `Secure` en
producción y cuando lo requiere el proveedor. Al ser una
[cookie exclusiva del host](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie),
iniciar sesión en `localhost` no inicia sesión en `invite.localhost`, aunque
ambos usen el mismo puerto. El cierre revoca la sesión presentada.

Al abrir un enlace, la futura interfaz debe capturar el fragmento, limpiar
la barra de navegación y, si recibe 401, completar el login en el host del
enlace. Debe conservar el token solo en memoria y solicitar confirmación antes
de aceptar. Véase el [flujo de invitaciones](invitations-api.md).

### Infraestructura futura

La configuración de Amplify y el aprovisionamiento pertenecen a la
infraestructura. Los servicios de negocio no gestionan recursos ni
credenciales. Para un despliegue futuro, guardar una clave por ambiente en
[AWS Secrets Manager](https://docs.aws.amazon.com/secretsmanager/latest/userguide/best-practices.html).
Autorizar la lectura de ese secreto al rol de ejecución con privilegios mínimos
e inyectar la misma versión en todas las instancias del servidor. Coordinar
la rotación considerando los reintentos durante las 24 horas de vigencia.
El código actual usa una clave a la vez. Aún faltan la integración con
Secrets Manager y la conexión del proveedor de credenciales IAM temporales
para la Data API privilegiada remota.

## Cómo añadir una funcionalidad

1. Revisar el [contrato](../equipo/CONTRATO_V1.md), las reglas del MVP y la
   propiedad en [AGENTS.md](../../AGENTS.md). Identificar qué módulo es dueño
   de la operación antes de abrir una ruta.
2. Mantener el transporte en `src/app/api/` y el caso de uso dentro de
   `src/server/<funcionalidad>/`. Añadir un `service.ts` y, si necesita
   persistencia, un `repository.ts` junto a él. No recrear directorios
   globales de servicios o repositorios sin documentar la decisión, su motivo
   y el impacto en los módulos existentes.
3. Reutilizar Auth, HTTP y DB. Preferir JWT y RLS. Si se necesitan privilegios,
   identificar la autorización explícita y las operaciones que deben compartir
   una transacción. Cambiar el esquema solo mediante una migración nueva y
   regenerar los tipos cuando corresponda.
4. Cubrir contratos y errores en [Vitest](../../tests/integration/platform/).
   Probar permisos, concurrencia y aislamiento real en [las suites de seguridad](../../tests/security/).
   Documentar el flujo y sus límites antes de ofrecerlo a otros módulos.

## Límites actuales de la organización

- `parseBody` vive en `auth/schemas.ts` aunque lo comparten las rutas de negocio.
  `db/client.ts` también reutiliza transporte y configuración de `auth/client.ts`.
- Los repositorios traducen códigos de persistencia directamente a
  `HttpError`. El servicio de invitaciones usa `invitationOrigin` del módulo
  HTTP. Son dependencias existentes que conviene revisar si aparece otro
  transporte o consumidor.
- La apertura, la gestión de participantes y las
  integraciones de medios e IA siguen pendientes. Los esquemas de contrato,
  las tablas o los marcadores por sí solos no habilitan esas operaciones.
