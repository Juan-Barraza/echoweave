# API de aportes privados · fase 7

El flujo de texto funciona desde la sesión hasta la retirada. El contrato
[HTTP v1](../equipo/CONTRATO_V1.md) y sus [esquemas Zod](../../src/contracts/v1.ts)
se conservan. La ruta corta de lectura es la canónica. La ruta anidada
solicitada en esta fase vuelve a exportar el mismo handler.

## Rutas y contratos

Sea `C = /api/capsules/{id}`. Usar JSON con `Content-Type: application/json`
en POST y PATCH, la cookie de [sesión](authentication.md) en todas las
operaciones y el origen exacto de la aplicación en mutaciones. El navegador
envía `Origin`. Solo POST requiere `Idempotency-Key`.

| Método y ruta | Entrada | Respuesta |
| --- | --- | --- |
| POST `C/contributions` | `Requests.contribute` | 201 `Responses.contribute` |
| GET `C/mine` o `C/contributions/mine` | Sin cuerpo | 200 `Responses.mine` |
| PATCH `C/contributions/{contributionId}` | `Requests.editContribution` | 200 `Responses.editContribution` |
| DELETE `C/contributions/{contributionId}` | Sin cuerpo | 204 sin contenido |

Ejemplo de creación de texto y recibo inicial. Los identificadores en los
ejemplos representan UUID suministrados por el servidor.

```json
{"kind":"TEXT","text":"Mi recuerdo","shareOnOpen":true}
```

```json
{"id":"<uuid>","version":1}
```

La consulta devuelve `{"items":[]}` si todavía no hay aportes propios.
Ejemplo después del alta.

```json
{"items":[{"id":"<uuid>","version":1,"kind":"TEXT","text":"Mi recuerdo","shareOnOpen":true}]}
```

Editar exige texto, consentimiento y la versión que el autor leyó.

```json
{"text":"Mi recuerdo actualizado","shareOnOpen":false,"version":1}
```

```json
{"id":"<uuid>","version":2}
```

Para una foto previamente validada se admite el siguiente cuerpo. En audio
usar `AUDIO` y el texto revisado del autor. El aporte `TEXT` excluye `uploadId`.

```json
{"kind":"PHOTO","text":"Pie de foto","shareOnOpen":true,"uploadId":"<uuid>"}
```

Solo se admiten los campos del esquema. Se exige un booleano explícito y
texto con al menos un carácter distinto de espacio en blanco. El límite es
4000 unidades UTF-16. Por ejemplo, 2000 emojis 😀 ocupan 4000 unidades. El
servicio comprueba `text.length` incluso cuando Zod admite más unidades.
Se rechazan NUL y sustitutos Unicode aislados, incompatibles con PostgreSQL.

## Arquitectura y secuencia

Los [handlers](../../src/app/api/capsules/%5Bid%5D/contributions/) validan el
transporte. El [servicio](../../src/server/contributions/service.ts) comprueba
identificadores y datos compatibles con la persistencia, propaga la identidad
verificada y valida la proyección de salida. El [repositorio](../../src/server/contributions/repository.ts)
elige el cliente y traduce los resultados de la Data API. Véase la
[migración 005 completa](../../migrations/20261229162844_secure_contribution_receipts_and_private_operations.sql).

```mermaid
sequenceDiagram
    participant U as Autor
    participant H as Route Handler
    participant A as Amplify Auth
    participant S as Servicio
    participant R as Repositorio
    participant P as PostgreSQL vía Data API
    U->>H: Solicitud con cookie
    H->>H: Comprobar Origin en mutaciones
    H->>A: requireUser y getUser
    A-->>H: Identidad verificada
    H->>S: Parámetros y entrada validada
    S->>R: Operación del autor
    alt Listado
        R->>P: JWT y list_my_contributions
        P-->>R: Solo versiones propias vigentes por RLS
    else Mutación
        R->>P: SigV4 y RPC con identidad verificada
        P->>P: Autorizar, bloquear y aplicar triggers
        P-->>R: Recibo, retirada o error
    end
    R-->>S: Resultado de persistencia
    S-->>H: Proyección v1
    H-->>U: Respuesta privada y X-Request-Id
```

## Responsabilidades y garantías

- **Lectura.** `userDb` comprueba que la sesión JWT coincida con el usuario
  verificado. `list_my_contributions` usa `auth.uid()` y RLS en una sola
  consulta. Una membresía activa produce una fila con la colección ordenada
  por UUID. La ausencia de membresía produce cero filas y HTTP 404. Tampoco
  el organizador puede leer otros autores. No se incluyen versiones antiguas,
  identificadores de cargas, datos de procesamiento ni ubicaciones de archivos.
- **Escritura.** Solo el servidor usa `serviceDb` con SigV4. `service_role`
  omite RLS. Las RPC verifican cápsula, autor y estado aplicable dentro de
  la transacción. Las funciones de la 005 son `SECURITY INVOKER` con
  `search_path` vacío. No se toman identidades ni roles del cuerpo o la URL.
- **Creación.** `create_contribution_once` bloquea cápsula y membresía activa
  antes de consultar el recibo. Para un intento nuevo exige `DRAFT` o
  `COLLECTING` y delega en `create_contribution`. Los triggers de la 002
  reservan uno de tres cupos activos por autor y verifican el medio. El alta,
  la versión 1, el progreso y el recibo se confirman o revierten juntos.
- **Idempotencia.** La clave es no vacía y única por intento lógico, sin
  comas. Se guarda SHA-256 de la tupla cápsula, autor y clave, y otro resumen
  de tipo, texto, consentimiento e identificador de carga. La misma clave y
  cuerpo devuelven el 201 original incluso con cuota llena, tras editar o
  retirar, mientras exista membresía activa. El recibo no implica que el
  recurso siga activo. Un cuerpo válido distinto con esa clave devuelve
  409. Otra clave permite repetir el mismo texto. El recibo se conserva
  durante la vida de la fila, sin caducidad automática.
- **Edición.** `edit_own_contribution` bloquea el aporte propio activo,
  comprueba cápsula y membresía activa y solo entonces distingue un cierre
  o versión obsoleta. `edit_contribution` incrementa condicionalmente la
  versión y añade historia inmutable. Dos ediciones simultáneas de la misma
  versión dan un 200 y un 409. Tipo y carga se conservan.
- **Retirada.** `withdraw_contribution` condiciona el cambio por cápsula,
  propietario y estado activo. Se permite al autor incluso después de una
  revocación o cierre. Marca `WITHDRAWN`, fija `withdrawn_at` y libera el
  cupo. Repetir devuelve 404 sin efectos. El historial queda fuera del
  acceso del usuario. La retirada no reabre la cápsula.
- **Progreso.** El trigger de la 002 incrementa `capsules.version` en cada
  cambio efectivo y actualiza `memberships.has_submitted` al crear o retirar.
  Volver a consultar `GET C/progress`. `capsule_progress_v2` cuenta personas
  activas, incluso si enviaron sin consentir. En `COLLECTING` solo el
  organizador ve `canOpen=true` con al menos dos autores activos distintos
  con consentimiento vigente. El caso individual en `DRAFT` se conserva.
  La [propuesta individual en COLLECTING](business-rules.md) sigue pendiente.

### Errores

Toda respuesta, incluido un 204 o un error, lleva `Cache-Control: private, no-store`
y `X-Request-Id`. Los errores siguen `ErrorSchema`, por ejemplo
`{"error":{"code":"NOT_FOUND","message":"Not found","requestId":"<uuid>"}}`.

| HTTP | Código | Interpretación |
| --- | --- | --- |
| 400 | INVALID_INPUT | Cuerpo, clave, versión o UUID inválido, incluido cualquier campo adicional |
| 401 | UNAUTHENTICATED | Se requiere sesión vigente |
| 403 | FORBIDDEN | Origen ausente o no permitido |
| 404 | NOT_FOUND | Recurso inaccesible, ajeno, retirado o inexistente |
| 409 | CONFLICT | Estado cerrado, versión obsoleta autorizada o clave reutilizada con otros datos |
| 413 | TOO_LARGE | Texto superior al límite |
| 422 | INVALID_MEDIA | La referencia de carga no es utilizable, sin distinguir el motivo |
| 429 | QUOTA | Cupos agotados o límite del proveedor |
| 503 | UNAVAILABLE | Proveedor indisponible, error inesperado o proyección inválida |

## Integración para Deiver

Usar solicitudes del mismo origen. Mantener el intento y el cuerpo en memoria
mientras el resultado del POST sea incierto. Consultar la colección tras un
reintento. En un 409 de PATCH, volver a leer y permitir al autor resolver el
conflicto. Evitar sobrescribir automáticamente otra versión. No registrar
cuerpos, tokens, credenciales ni datos de sesión.

```ts
import { Responses, type RequestBody } from "@/contracts/v1";

export function contributionClient(capsuleId: string) {
  const root = "/api/capsules/" + encodeURIComponent(capsuleId);
  const path = root + "/contributions";
  const json = (body: object) => ({
    body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
  });
  async function send(url: string, init: RequestInit = {}) {
    const res = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res;
  }
  return {
    async create(input: RequestBody<"contribute">, attempt: string) {
      const payload = json(input);
      const res = await send(path, { method: "POST", ...payload,
        headers: { ...payload.headers, "Idempotency-Key": attempt } });
      return Responses.contribute.parse(await res.json());
    },
    async mine() {
      return Responses.mine.parse(await (await send(root + "/mine")).json());
    },
    async edit(id: string, input: RequestBody<"editContribution">) {
      const res = await send(path + "/" + encodeURIComponent(id), { method: "PATCH", ...json(input) });
      return Responses.editContribution.parse(await res.json());
    },
    async withdraw(id: string) {
      await send(path + "/" + encodeURIComponent(id), { method: "DELETE" });
    },
    async progress() {
      return Responses.progress.parse(await (await send(root + "/progress")).json());
    },
  };
}
```

Generar `const attempt = crypto.randomUUID()` una sola vez al confirmar
un nuevo envío. Después de cada cambio actualizar `mine()` y `progress()`.
Un 401 en el alias local de invitación requiere [sesión en ese host](backend-architecture.md).

## Validación local en PowerShell

Desde la raíz con el fullstack activo, estas pruebas registran sus propias
cuentas efímeras, verifican las respuestas y limpian sus datos al finalizar.

```powershell
(aws amplifygen3 local status | ConvertFrom-Json).data.services
aws amplifygen3 local migration list
node tests/security/contributions-api.mjs
node tests/security/contributions-journey.mjs
```

Para inspeccionar manualmente el ciclo de texto, usar una cápsula de prueba
editable y credenciales locales de prueba para iniciar sesión. Este
ejemplo crea un aporte sintético y lo retira. Quedará historial en la base
local. Se muestran solo conteos y versiones. No ejecutarlo sobre datos reales.

```powershell
$port = (Get-Content -Raw amplify.local.json | ConvertFrom-Json).local.frontend_server.port
$origin = "http://localhost:$port"
$login = Get-Credential -Message "Correo y contraseña de una cuenta de prueba local"
$auth = @{email=$login.UserName;password=$login.GetNetworkCredential().Password} | ConvertTo-Json
Invoke-RestMethod "$origin/api/auth/login" -Method Post -Headers @{Origin=$origin} -ContentType 'application/json' -Body $auth -SessionVariable session | Out-Null
Remove-Variable login,auth
$argsHttp = @{WebSession=$session;Headers=@{Origin=$origin}}
try {
  $id = [guid](Read-Host 'UUID de la cápsula de prueba')
  $base = "$origin/api/capsules/$id"
  $headers = @{Origin=$origin;'Idempotency-Key'=[guid]::NewGuid().ToString()}
  $body = @{kind='TEXT';text='Prueba local';shareOnOpen=$true} | ConvertTo-Json
  $item = Invoke-RestMethod "$base/contributions" -WebSession $session -Headers $headers -Method Post -ContentType 'application/json' -Body $body
  $target = "$base/contributions/$($item.id)"
  try {
    (Invoke-RestMethod "$base/mine" @argsHttp).items.Count
    $edit = @{text='Prueba editada';shareOnOpen=$false;version=$item.version} | ConvertTo-Json
    (Invoke-RestMethod $target @argsHttp -Method Patch -ContentType 'application/json' -Body $edit).version
  } finally {
    Invoke-RestMethod $target @argsHttp -Method Delete | Out-Null
  }
  Invoke-RestMethod "$base/progress" @argsHttp | Select-Object version,submittedCount,canOpen
} finally {
  Invoke-RestMethod "$origin/api/auth/logout" @argsHttp -Method Post | Out-Null
}
```

## Multimedia y límites

La primera asociación exige una carga `VALIDATED` vigente del mismo autor,
cápsula y tipo. Los controles de metadatos y sus límites se describen en
[base de datos](database.md). El navegador no puede validar cargas.
Las pruebas crean únicamente metadatos sintéticos en local. Faltan el
almacenamiento en S3, la inspección del contenido real, la transcripción,
el procesamiento y la limpieza reintentable de objetos y derivados. Al
incorporarlos, bloquear nuevas firmas al retirar y comprobar las demás
referencias antes de purgar. No se implementan apertura ni revelación.
