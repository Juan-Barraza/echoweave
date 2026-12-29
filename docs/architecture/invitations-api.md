# Invitaciones y membresías · fase 6

Los [handlers de emisión y revocación](../../src/app/api/capsules/[id]/invites/)
y el [handler de aceptación](../../src/app/api/invites/accept/route.ts)
usan `checkOrigin`, `requireUser`, los esquemas estrictos de v1 y
`privateResponse`. El [servicio](../../src/server/invitations/service.ts)
valida identificadores y proyecta las respuestas. El [repositorio](../../src/server/invitations/repository.ts)
invoca RPC tipadas por Data API con el cliente SigV4 de servidor. Ninguna
ruta acepta identidad o rol del navegador. Véanse las [reglas del MVP](business-rules.md).

## Secuencia

```mermaid
sequenceDiagram
    participant O as Organizador
    participant S as Next.js y Amplify Auth
    participant P as PostgreSQL por Data API
    participant B as Invitado
    O->>S: POST invites con clave de idempotencia
    S->>S: Verificar Origin, sesión, cuerpo y origen del enlace
    S->>P: create_capsule_invitation con identidad y resúmenes
    P->>P: Bloquear cápsula, verificar rol, estado, reintento y cupo
    P-->>S: Identificador y vencimiento
    S-->>O: 201 con enlace privado y Location
    O-->>B: Enlace compartido por canal privado
    B->>B: Capturar y limpiar fragmento, iniciar sesión y confirmar
    alt Incorporación
        B->>S: POST accept con token en JSON
        S->>P: accept_capsule_invitation con digest e identidad verificada
        P->>P: Bloquear cápsula e invitación, verificar y confirmar membresía
        S-->>B: 200 con capsuleId y MEMBER
    else Cancelación
        O->>S: DELETE de Location
        S->>P: revoke_capsule_invitation con ambos UUID e identidad
        P->>P: Bloquear en el mismo orden, verificar organizador y marcar baja
        S-->>O: 204 sin cuerpo
    end
```

## Contratos HTTP

Mismo origen, cookie HttpOnly, JSON cuando hay cuerpo y
`Cache-Control: private, no-store` en todas las respuestas. El servidor
devuelve un `X-Request-Id` nuevo para soporte.

| Método y ruta | Entrada | Éxito |
| --- | --- | --- |
| `POST /api/capsules/{id}/invites` | `{"expiresInHours":24}` e `Idempotency-Key` | 201 `{inviteUrl,expiresAt}`, fecha ISO UTC y cabecera `Location` |
| `POST /api/invites/accept` | `{token}` | 200 `{capsuleId,role:"MEMBER"}` |
| `DELETE /api/capsules/{id}/invites/{inviteId}` | Sin cuerpo | 204 sin cuerpo, también al repetir una revocación exitosa |

**Extensiones propuestas.** La tercera ruta y la cabecera relativa
`Location: /api/capsules/{id}/invites/{inviteId}` no estaban definidas en la
tabla de v1. La ruta identifica el recurso a revocar y nunca contiene el token.
No se añade un campo a `Responses.createInvite`. No hay listado de enlaces.

## Enlace privado y reintentos

El [módulo de tokens](../../src/server/invitations/token.ts) genera en servidor
un token de 32 bytes con HMAC-SHA-256 sobre operación, usuario verificado,
UUID normalizado y clave de intento. Se codifica como base64url canónico de
43 caracteres. Una clave aleatoria de servidor de 32 bytes permite reproducir
el resultado sin guardar el token. PostgreSQL solo recibe su SHA-256 en
hexadecimal minúsculo y otro resumen independiente para localizar el intento.
No recibe la URL, el token original, la clave HMAC ni la cabecera original.

- Hay un único cuerpo válido. Generar un UUID nuevo por invitación y reutilizarlo
  si se pierde la respuesta. Dentro de la misma cápsula y usuario el reintento
  devuelve el mismo enlace y vencimiento mientras esté vigente y la emisión
  siga habilitada. El enlace consumido, vencido o revocado da 410.
- En desarrollo sin configuración, `randomBytes(32)` inicializa una clave en
  memoria del proceso. Si cambia por reinicio o recarga, un reintento de una
  emisión anterior devuelve 409 y no crea otro enlace. Los enlaces ya emitidos
  siguen siendo aceptables por su digest. Para reintentos entre procesos se
  necesita `ECHOWEAVE_INVITE_SIGNING_KEY`, 32 bytes aleatorios en 64 dígitos
  hexadecimales, estable y común a las instancias. Debe inyectarse como secreto
  de servidor en un entorno futuro. En producción su ausencia impide emitir.
- El enlace lleva `/invite#token=…`. El fragmento no viaja en la petición GET.
  El origen se obtiene de `ECHOWEAVE_APP_ORIGIN` validado o del origen local
  que ya verifica Next.js. En desarrollo se usa el alias reservado
  `invite.localhost` con el puerto de Next.js porque `z.httpUrl()` de v1
  exige un nombre con punto. El alias debe coincidir con Host y Origin.
  Las cookies de la raíz local no se comparten con el alias. Iniciar sesión
  desde el mismo host del enlace. En producción se exige el origen HTTPS exacto.
- No incluir enlaces, tokens o resúmenes en analítica, trazas, mensajes de
  error, parámetros de URL ni almacenamiento persistente del navegador.
  Evitar registrar cuerpos de petición y respuesta también en proxies.

## Concurrencia y autorización

La [004 completa](../../migrations/20261229140357_secure_invitations_membership_limits_and_opening_eligibility.sql) usa
`SECURITY INVOKER` con `search_path` vacío. La emisión bloquea la cápsula,
verifica membresía y rol, comprueba el reintento y delega el límite y las fechas
al trigger. Este usa `clock_timestamp()` y 24 horas. La primera alta cambia
`DRAFT` a `COLLECTING` y suma una versión en la misma transacción.

La aceptación localiza la cápsula por digest sin bloquear primero la invitación.
Bloquea la cápsula y después relee y bloquea la invitación. Comprueba la hora
real tras la espera y al marcar el consumo. La PK de membresías conserva al
organizador y las bajas históricas. El trigger asigna una posición activa de
1 a 6, incluso en inserciones directas. El índice único parcial protege la
carrera por el último cupo. Incorporación, consumo y versión se confirman juntos.
La revocación bloquea en el mismo orden y comprueba ambos UUID. Si otra
operación ya consumió el enlace, la membresía permanece intacta.

| Actor | Emitir | Aceptar | Revocar | Acceso directo a invitaciones |
| --- | --- | --- | --- | --- |
| Sin sesión | No | No | No | Ninguno |
| Organizador activo | Sí, con estado y cupo válidos | No en su propia cápsula | Sí, en su cápsula | Ninguno |
| Miembro activo | No | No en la misma cápsula | No | Ninguno |
| Usuario ajeno con sesión | No | Sí, si es elegible | No | Ninguno |
| Miembro revocado | No | No en esa cápsula | No | Ninguno |
| `service_role` | RPC | RPC | RPC | Lectura, inserción y actualización limitada. Sin DELETE |

El rol de servidor omite RLS. Solo los handlers verifican la identidad real.
Las RPC aplican las reglas para la identidad recibida. Las escrituras directas
del rol privilegiado quedan reservadas a código de confianza y fixtures.

## Errores públicos

`{error:{code,message,requestId}}` cumple `ErrorSchema`. Los códigos SQL
internos se traducen explícitamente. Los demás fallos de datos producen 503.

| HTTP | Código | Tratamiento |
| --- | --- | --- |
| 400 | INVALID_INPUT | Revisar UUID, JSON estricto, plazo, token o clave de intento |
| 401 | UNAUTHENTICATED | Iniciar sesión en el host del enlace |
| 403 | FORBIDDEN | Origen rechazado o miembro sin permiso de organización |
| 404 | NOT_FOUND | Cápsula ajena o inexistente, invitación de otra cápsula o UUID de recurso desconocido |
| 409 | CONFLICT | Membresía previa, emisión cerrada o reintento incompatible |
| 410 | INVITE_GONE | Mensaje uniforme al aceptar un token desconocido, vencido, revocado, usado o con incorporación cerrada |
| 429 | QUOTA | Grupo lleno o limitación de Auth. La falta de plaza no consume el enlace |
| 503 | UNAVAILABLE | Proveedor, configuración o fallo interno. Conservar la clave de emisión para reintentar |

## Ejemplos para Deiver

```ts
import { ErrorSchema, Responses } from "@/contracts/v1";

async function mutate(path: string, body?: object, key?: string) {
  const res = await fetch(path, {
    method: body ? "POST" : "DELETE",
    credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: {
      ...(body && { "Content-Type": "application/json" }),
      ...(key && { "Idempotency-Key": key }),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw ErrorSchema.parse(await res.json()).error;
  return res;
}

// Crear una vez por intento lógico. Conservar key hasta recibir la respuesta.
const key = crypto.randomUUID();
const path = "/api/capsules/" + encodeURIComponent(capsuleId) + "/invites";
const res = await mutate(path, { expiresInHours: 24 }, key);
const link = Responses.createInvite.parse(await res.json());
const resource = res.headers.get("Location");

// Acción independiente, solo si el organizador confirma la revocación.
async function cancelInvite() {
  if (!resource?.startsWith(path + "/")) throw new Error("Falta Location");
  await mutate(resource);
}
```

En la página de invitación, capturar una sola vez al entrar, antes de activar
analítica. Mantener el valor solo en memoria mientras se muestran condiciones
y el formulario de login en el mismo documento. No aceptar hasta que la
persona confirme. Si el flujo fuerza una navegación completa, pedir que abra
de nuevo el mensaje original después de iniciar sesión.

```ts
let pending = new URLSearchParams(location.hash.slice(1)).get("token");
history.replaceState(history.state, "", location.pathname);

async function confirmJoin() {
  if (!pending) throw new Error("Abre el enlace original");
  const res = await mutate("/api/invites/accept", { token: pending });
  pending = null;
  return Responses.acceptInvite.parse(await res.json());
}
```

Borrar también el valor al cancelar, cerrar sesión o recibir 410. Ante un 401
conservarlo solo mientras se completa el login en memoria. Tras un fallo de
red al aceptar, refrescar el listado de cápsulas antes de insistir porque el
servidor puede haber consumido el enlace. No usar localStorage ni sessionStorage.
No se implementó la interfaz en esta fase.

La [guía de desarrollo local](../aws/local-development.md) contiene los
comandos de verificación. La [evidencia](../evidence/aws-amplify-v3.md)
distingue las pruebas reales de los escenarios simulados.
