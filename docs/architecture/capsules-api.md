# API de cápsulas · fases 5 y 6

El [contrato v1](../equipo/CONTRATO_V1.md) sigue pendiente de aprobación del
equipo. Las tres rutas usan los [esquemas vigentes](../../src/contracts/v1.ts).
El modo de muestra de la portada no sustituye Auth ni PostgreSQL en estas rutas.

## Recorrido de una solicitud

```mermaid
sequenceDiagram
    participant B as Navegador
    participant H as Next.js
    participant A as Amplify Auth
    participant D as Data API y PostgreSQL
    B->>H: Solicitud con cookie HttpOnly
    opt POST
        H->>H: checkOrigin
    end
    H->>A: requireUser y getUser
    A-->>H: Identidad verificada
    alt Crear
        H->>H: Validar JSON y clave de idempotencia
        H->>D: SigV4 · create_capsule_once
        D->>D: Bloquear creador, resolver reintento o crear con organizador
    else Listar
        H->>A: getSession de la misma cookie
        A-->>H: JWT efímero
        H->>D: JWT · list_my_capsules con RLS
    else Progreso
        H->>D: SigV4 · capsule_progress_v2 con UUID e identidad
        D->>D: Comprobar membresía y agregar en una sola consulta
    end
    D-->>H: Resultado de la RPC
    H->>H: Proyectar y validar con Zod
    H-->>B: JSON privado y X-Request-Id
```

Los [handlers](../../src/app/api/capsules/) aplican los controles HTTP y de
[sesión](authentication.md). El [servicio](../../src/server/capsules/service.ts)
decide nombre y proyección. PostgreSQL evalúa el umbral de apertura.
El [repositorio](../../src/server/capsules/repository.ts)
usa argumentos de RPC tipados por [gen-types](../../src/server/db.types.ts).
El [cliente](../../src/server/db/client.ts) se crea por solicitud, solo en servidor,
sin caché ni redirecciones. El transporte limita cada envío a diez segundos.

- **Listado.** El servidor verifica que el usuario de la sesión que emite el JWT
  coincida con el de `requireUser()`. La Data API valida el JWT. La función
  invocadora se concede a `authenticated` y aplica las políticas de la 001.
  Devuelve un agregado JSON en una consulta para no truncar la lista al límite
  de filas de la Data API. Orden por `created_at DESC, id DESC`.
- **Creación y progreso.** Solo `service_role` ejecuta estas RPC a través de la
  Data API. Omite RLS, por eso la identidad se toma exclusivamente de Auth.
  El SDK firma en modo local solo en loopback HTTP con puerto explícito fuera
  de producción. No lee perfiles. En producción hace falta conectar un proveedor
  explícito de credenciales temporales IAM para HTTPS. Mientras falte, estas
  operaciones remotas devuelven 503. No se usa una conexión SQL administrativa.

## Interfaz para Deiver

Todas las respuestas, incluidos los errores, llevan `Cache-Control: private, no-store`.
El navegador gestiona Origin y la cookie. No enviar identidad, roles ni tokens.

| Ruta | Entrada | Resultado |
| --- | --- | --- |
| `POST /api/capsules` | JSON estricto `{title,prompt}`, dos cadenas con contenido. Cabecera `Idempotency-Key` por intento lógico. | 201 `{id,version:1,status:"DRAFT"}` |
| `GET /api/capsules` | Sin cuerpo | 200 `{items:[{id,title,status,version}]}` o `{items:[]}`. Solo membresías activas, tanto de organizador como de participante. |
| `GET /api/capsules/{id}/progress` | UUID de PostgreSQL obtenido en creación o listado | 200 `{id,title,prompt,status,version,submittedCount,memberCount,canOpen}` |

El identificador es opaco para la interfaz. El servidor comprueba la forma UUID
antes de consultar. Los identificadores de la muestra no son UUID de la base.

```ts
import { ErrorSchema, Responses } from "@/contracts/v1";

async function capsules(path = "", init: RequestInit = {}) {
  const response = await fetch("/api/capsules" + path, {
    ...init, credentials: "same-origin", cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok) throw ErrorSchema.parse(data).error;
  return data;
}

const key = crypto.randomUUID();
const body = JSON.stringify({
  title: "Nuestro viaje a Cartagena",
  prompt: "¿Qué momento recuerdas con más cariño?",
});
const create = async () => Responses.createCapsule.parse(await capsules("", {
  method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body,
}));
const created = await create();
const { items } = Responses.listCapsules.parse(await capsules());
const progress = Responses.progress.parse(
  await capsules("/" + encodeURIComponent(created.id) + "/progress"),
);
```

Conservar la clave y el cuerpo mientras el resultado sea incierto. Reintentar
con la misma llamada a `create()`. Al editar el cuerpo o iniciar otra creación,
generar una clave nueva. Usar un UUID, sin comas ni valores duplicados.
En la sala de espera, consultar cada cinco segundos con la pestaña visible.
Continuar en `PROCESSING`. Detener al salir, perder acceso o llegar a la
revelación. Cancelar solicitudes y descartar resultados al cambiar de sesión.
No calcular roles a partir de contadores. La acción de apertura sigue pendiente.

## Cuota y reintentos

La [migración 003 completa](../../migrations/20261229010035_enforce_capsule_creation_quota_and_secure_progress.sql) añade
tres columnas internas a `capsules`. La clave y el cuerpo se guardan como
resúmenes SHA-256, por separado. El cuerpo se representa como el par ordenado
de título y pregunta. El orden de los campos HTTP no afecta el resultado.
La clave queda acotada al creador y a esta operación mientras exista la fila.

1. `create_capsule_once` toma un bloqueo transaccional por organizador antes
   de buscar un recibo. La misma clave y contenido devuelven el mismo UUID,
   incluso sin cupos o tras cambiar de estado. Otro contenido produce `EW002`.
2. Para un alta llama a `create_capsule_with_organizer` de la 001. En cualquier
   inserción, incluida la directa, el trigger toma el mismo bloqueo y asigna
   un cupo libre. Una colisión de hash del bloqueo solo serializa a dos creadores.
   La combinación única de organizador y posición, con rango 1 a 3 y sin nulos,
   protege el límite incluso ante escrituras concurrentes. Sin cupo se emite `EW001`.
3. La cápsula, el organizador activo y los resúmenes se confirman juntos.
   El nombre sale de Auth, recortado. Si está vacío o contiene `@`, se usa
   «Organizador». El recibo describe el alta original, aun si ahora hay otra versión.

**Regla aprobada del MVP.** Todas las cápsulas existentes del creador ocupan
cupo, incluidas las archivadas. Participar en otra cápsula, revocar a un miembro
o retirar aportes no altera esa cuota. V1 no define retirada de cápsulas ni
retención de recibos tras un borrado físico. Los roles de la app no pueden borrar.

## Progreso y apertura

La RPC exige una fila activa del solicitante y agrupa todas las membresías
activas en la misma instantánea SQL. Una revocación confirmada antes de la
consulta excluye al participante. La PK por persona y cápsula permite contar
una vez a cada persona, incluido el organizador. `submittedCount` cuenta las
marcas `has_submitted` verdaderas. El trigger de la 002 las actualiza al crear
y retirar. La 004 añade `capsule_progress_v2`, que invoca la función anterior
y calcula la elegibilidad en la misma sentencia. Para grupos cruza solo
identificadores, estado, versión actual y el permiso `share_on_open` vigente.
El rol y los permisos individuales quedan fuera del JSON. Nunca lee el texto
de los aportes ni datos de archivos o invitaciones.

| Condición del organizador activo | `canOpen` |
| --- | --- |
| `DRAFT` individual con aporte activo propio | true |
| `COLLECTING`, dos o más autores activos distintos con aporte activo y consentimiento vigente | true |
| Otros casos, incluidos `PROCESSING`, `OPENED`, `ARCHIVED` | false |

Para un participante siempre es falso. Las [reglas del MVP](business-rules.md)
permiten personas pendientes. El indicador orienta la interfaz, no otorga
permiso de publicación. El futuro cierre deberá revalidar rol, estado, versión,
bajas y consentimiento de cada fuente antes de producir una instantánea.

## Errores

`{error:{code,message,requestId}}` se valida con `ErrorSchema`. Usar el código
en la UI y el identificador para soporte. No registrar cuerpos ni credenciales.

| HTTP | Código | Interpretación |
| --- | --- | --- |
| 400 | INVALID_INPUT | JSON, campos extra, tipo de contenido, clave o UUID inválidos |
| 401 | UNAUTHENTICATED | Sesión ausente o inválida. Volver a iniciar sesión. |
| 403 | FORBIDDEN | Origen ausente o rechazado en POST |
| 404 | NOT_FOUND | Misma respuesta para inexistente, ajena o revocada |
| 409 | CONFLICT | Clave reutilizada con otro cuerpo |
| 429 | QUOTA | Límite de creación identificado por `EW001` o limitación del proveedor de Auth |
| 503 | UNAVAILABLE | Configuración, transporte, resultado inválido u otro error interno. No inferir cuota de una violación de integridad genérica. |

## Validación manual en PowerShell

Desde la raíz, con Docker Desktop activo, seguir la [guía local](../aws/local-development.md)
y usar el frontend de esa ejecución. No copiar credenciales ni ejecutar las
pruebas contra un entorno remoto.

```powershell
# Solo si el entorno está detenido. Inicia el backend y Next.js en una terminal.
aws amplifygen3 local run

# En otra terminal, comprueba los tres servicios sin imprimir la clave.
(aws amplifygen3 local status | ConvertFrom-Json).data.services
# Confirma las cuatro migraciones, pending vacío y drift nulo.
aws amplifygen3 local migration list
# Busca errores del esquema. Se espera una lista vacía.
aws amplifygen3 local db lint --level error

# Obtiene la URL del frontend de esta ejecución.
$port = [int](Get-Content -Raw -LiteralPath amplify.local.json | ConvertFrom-Json).local.frontend_server.port
$base = "http://localhost:$port/api/capsules"
# Sin sesión el listado devuelve 401.
try { (Invoke-WebRequest -Uri $base -UseBasicParsing -MaximumRedirection 0).StatusCode }
catch { [int]$_.Exception.Response.StatusCode }
# Sin Origin el POST devuelve 403 antes de procesar el cuerpo.
try { (Invoke-WebRequest -Uri $base -Method Post -UseBasicParsing -MaximumRedirection 0).StatusCode }
catch { [int]$_.Exception.Response.StatusCode }
# El progreso anónimo devuelve 401 aun para un UUID bien formado.
try { (Invoke-WebRequest -Uri "$base/$([guid]::NewGuid())/progress" -UseBasicParsing -MaximumRedirection 0).StatusCode }
catch { [int]$_.Exception.Response.StatusCode }

# Prueba las tres rutas con sesiones reales, cupo, reintentos y revocación.
node tests/security/capsules-api.mjs
```

La [suite](../../tests/security/capsules-api.mjs) crea cuentas A, B y C con Auth
local y usa cookies independientes en Next.js. Prepara membresías y estados por
Data API con firma local. Usa las RPC reales de la 002 para aportes y retiradas.
Limpia en `finally` solo sus filas y cuentas. No interrumpir durante la limpieza.
Las pruebas de indisponibilidad con transporte simulado están en
[Vitest](../../tests/integration/platform/capsules.test.ts). Los resultados
y límites están en la [evidencia](../evidence/aws-amplify-v3.md).
