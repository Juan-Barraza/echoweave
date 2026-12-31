# Núcleo relacional de EchoWeave

La [primera migración](../../migrations/20261228222101_create_capsule_core.sql)
crea cápsulas, membresías e invitaciones en `public` con PostgreSQL 17 y Amplify Gen 3.
La [segunda migración](../../migrations/20261228233725_create_contributions_versions_and_media_uploads.sql) añade
aportes, versiones y metadatos de carga. El número 002 indica el orden del
archivo en el historial de Amplify. La [003](../../migrations/20261229010035_enforce_capsule_creation_quota_and_secure_progress.sql)
añade la cuota de creación, idempotencia y lecturas para la [API de cápsulas](capsules-api.md).
La [004](../../migrations/20261229140357_secure_invitations_membership_limits_and_opening_eligibility.sql)
incorpora [invitaciones](invitations-api.md), capacidad y consentimiento de apertura.
La [005 completa](../../migrations/20261229162844_secure_contribution_receipts_and_private_operations.sql)
añade recibos y RPC para [aportes privados](contributions-api.md).
Migration [006](media-persistence.md) adds durable upload receipts, processing
jobs, verified artifacts, private transcriptions and transactional cleanup.
Migration [007](media-persistence.md#generic-and-targeted-selection) preserves
the schema and RPC signatures while correcting queue selection and enforcing
the lease ceiling in both claim routines and the shared update trigger.
Auth gestiona las identidades. El contrato [v1](../equipo/CONTRATO_V1.md)
sigue en revisión. El servidor convertirá UUID a identificadores opacos,
`snake_case` a `camelCase` y `timestamptz` a ISO 8601 UTC. Los tipos de base
de datos describen filas internas. Zod valida las proyecciones HTTP.

```mermaid
erDiagram
    AUTH_USER ||--o{ CAPSULES : organiza
    AUTH_USER ||--o{ MEMBERSHIPS : participa
    CAPSULES ||--|{ MEMBERSHIPS : contiene
    CAPSULES ||--o{ INVITATIONS : emite
    MEMBERSHIPS ||--o{ CONTRIBUTIONS : escribe
    MEMBERSHIPS ||--o{ MEDIA_UPLOADS : registra
    CONTRIBUTIONS ||--|{ CONTRIBUTION_VERSIONS : conserva
    CONTRIBUTIONS ||--o| CONTRIBUTION_RECEIPTS : identifica
    CONTRIBUTIONS o|--|| CONTRIBUTION_VERSIONS : vigente
    MEDIA_UPLOADS o|--o{ CONTRIBUTION_VERSIONS : adjunta
    AUTH_USER {
        text id PK
    }
    CAPSULES {
        uuid id PK
        text organizer_id FK
        smallint creation_slot
        bytea creation_key_hash
        bytea creation_body_hash
        text title
        text prompt
        text status
        integer version
        integer snapshot_version
        timestamptz created_at
        timestamptz updated_at
        timestamptz opened_at
        timestamptz archived_at
    }
    MEMBERSHIPS {
        uuid capsule_id PK,FK
        text user_id PK,FK
        text role
        text display_name
        boolean has_submitted
        smallint member_slot
        timestamptz joined_at
        timestamptz revoked_at
    }
    INVITATIONS {
        uuid id PK
        uuid capsule_id FK
        text token_hash UK
        text request_hash
        timestamptz created_at
        timestamptz expires_at
        timestamptz used_at
        timestamptz revoked_at
    }
    CONTRIBUTIONS {
        uuid id PK
        uuid capsule_id FK
        text owner_id FK
        text kind
        text status
        integer current_version FK
        smallint slot
        timestamptz created_at
        timestamptz updated_at
        timestamptz withdrawn_at
    }
    CONTRIBUTION_RECEIPTS {
        bytea request_hash PK
        bytea body_hash
        uuid contribution_id FK,UK
    }
    CONTRIBUTION_VERSIONS {
        uuid contribution_id PK,FK
        integer version PK
        text text
        boolean share_on_open
        uuid upload_id FK
        timestamptz created_at
    }
    MEDIA_UPLOADS {
        uuid id PK
        uuid capsule_id FK
        text owner_id FK
        uuid object_id UK
        text kind
        text declared_mime
        integer declared_bytes
        text status
        text validated_mime
        integer validated_bytes
        numeric duration_seconds
        timestamptz created_at
        timestamptz expires_at
        timestamptz validated_at
    }
```

## Integridad y ciclo de vida

- PostgreSQL genera los UUID. Las dos referencias a `auth."user"(id)` son
  de tipo `text`. Las claves externas impiden eliminar usuarios o cápsulas
  con referencias. Ningún borrado se propaga en cascada. Una baja de Auth
  requiere resolver antes la conservación y anonimización de la historia.
- La cápsula nace en `DRAFT`, versión 1. Título, pregunta y nombre visible
  requieren contenido. La versión de la instantánea, si existe, está entre
  1 y la versión actual. Solo `OPENED` y `ARCHIVED` tienen fecha de apertura,
  solo `ARCHIVED` tiene fecha de archivo. Ambas siguen el orden temporal.
  Un trigger actualiza `capsules.updated_at`. Las mutaciones de aportes
  incrementan la versión. `MANUAL` es un modo de revelación.
- La PK de membresía impide duplicar una persona en una cápsula. La FK
  inversa `capsules(id, organizer_id) → memberships(capsule_id, user_id)`
  se comprueba al confirmar la transacción. Un trigger exige que esa fila
  sea de tipo `ORGANIZER` y activa, y que las demás sean `MEMBER`.
  El organizador es inmutable. Revocar un participante conserva su fila y
  corta la lectura de la cápsula y de su membresía. Transferir la organización
  o readmitir a alguien requiere una decisión explícita del producto.
- El servidor invoca `public.create_capsule_with_organizer` desde
  `public.create_capsule_once` con el
  identificador y nombre obtenidos de una sesión verificada, título y pregunta.
  Devuelve el UUID. Una excepción en cualquiera de las inserciones revierte
  ambas. Nunca se acepta la identidad de un campo del cuerpo HTTP.
- La 003 numera las filas existentes por creador, fecha y UUID. Esa actualización
  activa `touch_capsule` si hay filas. Más de tres por creador provoca la reversión
  de la migración completa. Revisar el historial antes de aplicar en otra base.
  Un bloqueo transaccional por creador protege la consulta del recibo y la
  asignación de cupo por trigger. `UNIQUE (organizer_id, creation_slot)` y el
  rango 1 a 3 incluyen las archivadas. La segunda clave única por organizador
  y resumen de clave permite reintentos. Las altas anteriores y la RPC de la
  001 conservan los dos resúmenes nulos.
- De cada token de invitación se conserva solo el SHA-256 hexadecimal.
  Otro resumen identifica el intento. `request_hash` admite nulos para datos
  anteriores. `prepare_invitation` usa el reloj de la base tras bloquear la
  cápsula y fija 24 horas exactas. La primera emisión cambia el estado a
  `COLLECTING` y suma una versión. Uso y revocación son excluyentes.
- La 004 numera las membresías activas de 1 a 6, incluido el organizador.
  Una base con grupos mayores requiere revisión previa. `assign_member_slot`
  protege también inserciones directas. El índice único parcial deja de contar
  bajas. La PK impide el reingreso de esa misma persona. La aceptación
  verifica caducidad tras los bloqueos, registra el alta, el consumo y una
  versión adicional en una transacción. Revocar un enlace no expulsa a nadie.

## Aportes privados y versiones

La FK `(capsule_id, owner_id)` enlaza cada aporte y carga con una membresía.
El servidor verifica la sesión y extrae el identificador del autor. Jamás
debe reenviar la identidad solicitada por un navegador. Las RPC de servidor
se ejecutan con `SECURITY INVOKER` y `search_path` vacío.

| Operación | Garantía transaccional |
| --- | --- |
| `create_contribution` | Exige membresía activa y cápsula en `DRAFT` o `COLLECTING`. Asigna cupo, crea identidad y versión 1 y devuelve una fila con `id` y `version`. |
| `edit_contribution` | Condiciona el cambio al autor, cápsula, aporte activo y versión esperada. Conserva el medio, añade la siguiente versión y devuelve `id` y `version`. |
| `withdraw_contribution` | Marca `WITHDRAWN` y la fecha, incluso tras cierre o revocación, para que el autor verificado pueda retirar su propio material. No reabre la cápsula ni concede lectura. |

El texto es obligatorio en los tres tipos. Se excluyen cadenas de espacios
en blanco y se cuentan hasta 4000 unidades UTF-16 como en Zod.
`share_on_open` requiere una decisión explícita en cada versión. Los
futuros fragmentos deben usar la FK compuesta `(contribution_id, version)`.
La referencia desde `(id, current_version)` se comprueba al confirmar. El
trigger exige inicio en 1, avance unitario y predecesor existente. Impide
sobrescribir la historia y borrar versiones mientras exista su aporte.
Ningún rol de la aplicación puede borrar físicamente estas filas.

### Concurrencia y progreso

- Se bloquean las filas de cápsula y membresía antes de asignar una de
  tres posiciones. La clave única parcial impide que dos aportes activos
  del mismo autor y cápsula ocupen la misma posición, incluso bajo carrera.
  El MVP cuenta solo aportes activos. La retirada
  libera la posición y conserva la historia. El límite no controla el
  consumo acumulado de almacenamiento.
- El cambio condicional de versión de aporte admite un único ganador.
  Crear, editar o retirar incrementa `capsules.version` una vez, sin cambiar
  `snapshot_version`. Una escritura fallida revierte también progreso y
  versiones. La apertura futura debe comparar y cambiar estado y versión
  en la misma escritura. Los trabajos deben volver a verificar la versión
  y las bajas antes de publicar un resultado.
- `has_submitted` refleja si queda algún aporte activo del autor. El
  progreso cuenta membresías activas con esa marca. La revocación oculta
  las filas y excluye a la persona del progreso, sin retirar su historial.

### Cargas privadas

`object_id` es un UUID opaco independiente del nombre de archivo. Solo se
guardan metadatos. Las declaraciones admiten JPEG, PNG o WebP hasta
5 000 000 bytes y WAV hasta 2 000 000 bytes, siempre con tamaño positivo.
El servidor registra primero `PENDING`. El resultado terminal es
`REJECTED` o `VALIDATED`. La validación exige tamaño y MIME medidos
coincidentes con lo declarado, fecha anterior al vencimiento y, para
audio, duración positiva de hasta 60 segundos. El esquema no inspecciona
bytes. En una primera asociación se verifica también autor, cápsula,
tipo y vigencia. Una edición posterior conserva esa asociación aunque
expire la ventana de carga. `TEXT` nunca lleva un medio.

## Índices

| Clave | Consulta o garantía |
| --- | --- |
| PK de cápsula e invitación | Localizar por UUID |
| Cápsula por organizador | Listar creaciones y comprobar cupo |
| PK de membresía por cápsula y usuario | Listar el grupo, verificar pertenencia y resolver la FK inversa |
| Posición activa única por cápsula | Límite concurrente de seis personas |
| Cápsula y resumen del intento de emisión | Repetir un alta sin duplicar el enlace |
| Membresías por usuario, revocación y cápsula | Buscar las activas del usuario y comprobar referencias a Auth incluso tras una baja |
| Hash único de invitación | Resolver una aceptación y evitar duplicados |
| Invitaciones por cápsula y vencimiento | Consultar emisiones por cápsula y rango de caducidad |
| Aportes por cápsula, autor y fecha | Historial por persona y FK de membresía |
| Cupo único por cápsula, autor y posición activa | Límite concurrente de tres |
| PK de versión y referencia de carga no nula | Resolver la versión exacta y localizar referencias a un objeto |
| PK de aporte y carga, UUID de objeto único | Identidad estable sin nombres de archivo |
| Cargas por membresía y vencimiento de pendientes | Consultar propietario y localizar futuras limpiezas |

La PK de membresía y la comprobación del organizador ya garantizan su
unicidad. No se necesita otro índice parcial para ese rol.

## Matriz de autorización

| Actor | Cápsulas | Membresías | Invitaciones | Crear con organizador |
| --- | --- | --- | --- | --- |
| `PUBLIC` y `anon` | Nada | Nada | Nada | No |
| `authenticated` | Leer las propias con membresía activa | Leer solo la propia activa | Nada | No |
| `service_role` | Leer, insertar y actualizar campos de negocio | Leer, insertar y actualizar nombre, envío o baja | Leer, insertar y marcar uso o baja | Sí |

En `capsules`, la 003 mantiene para `authenticated` las columnas de la 001,
incluida `organizer_id`, con permisos explícitos. Seleccionar `*` puede devolver
403. Solo el servidor puede leer los cupos y resúmenes. El listado por
`list_my_capsules()` usa RLS y devuelve solo id, título, estado y versión.
La RPC `capsule_progress` de la 003 permanece disponible. La API usa
`capsule_progress_v2` de la 004, que reutiliza la autorización y los
contadores de la anterior y calcula `can_open` en la misma instantánea.
El grupo requiere dos autores distintos con membresía y aporte activos y
consentimiento en la versión vigente. Se excluyen textos y archivos.
La 004 mantiene las columnas originales de membresías para el usuario,
sin acceso al cupo interno. La política de membresías compara directamente con
`(select auth.uid())`. La de cápsulas consulta esas membresías. No hay
dependencia inversa en RLS. Las invitaciones quedan con denegación por
defecto. No se concede escritura a clientes ni borrado a estos tres roles.
Las funciones se ejecutan con permisos del invocador y ruta de búsqueda fija.
`service_role` omite RLS. Sus credenciales y la conexión administrativa
pertenecen exclusivamente al servidor. Cada operación debe comprobar sesión,
pertenencia, rol, estado y alcance antes de usar privilegios.

| Actor | Aportes | Versiones | Cargas | RPC de aportes |
| --- | --- | --- | --- | --- |
| `PUBLIC` y `anon` | Nada | Nada | Nada | No |
| `authenticated` | Propios activos con membresía activa | Solo la vigente de esos aportes | Nada | Solo `list_my_contributions` |
| `service_role` | Lectura, alta y cambio de estado o versión | Lectura e inserción | Lectura, alta y resultado de validación | Mutaciones y bloqueo |

La política de versiones consulta los aportes visibles, que consultan
membresías. El organizador carece de privilegios especiales. El autor solo
puede seleccionar `id, capsule_id, owner_id, kind, current_version` y
`contribution_id, version, text, share_on_open` respectivamente. Solicitar
todas las columnas puede dar 403. No hay permiso de lectura de `upload_id`,
claves de objeto o información de procesamiento. Compartir al abrir requiere
una proyección futura autorizada, sin ampliar la lectura directa.
Los triggers aplican integridad también a las escrituras del rol de servidor.

## Recibos y permisos de la 005

`contribution_receipts` tiene RLS con denegación por defecto. Solo
`service_role` entre los roles de aplicación puede leer e insertar. La PK
identifica el intento por cápsula, autor y clave. La FK única liga el recibo
al aporte. El borrado en cascada se limita a la purga administrativa del
padre. La retirada HTTP conserva tanto el recibo como las versiones.
`create_contribution_once` resuelve el reintento bajo bloqueo antes de
consumir cupo y llama a `create_contribution`. `edit_own_contribution`
verifica autoría y membresía antes de distinguir una versión obsoleta.
Las dos funciones comparten `lock_contribution_capsule`. La lectura agrega
solo las columnas concedidas al JWT en una consulta ordenada por UUID.

## Pendiente en servicios

- Mantener en las futuras mutaciones las comprobaciones de origen, sesión,
  autorización y consentimiento, sin reenviar errores SQL al navegador.
- En S3 privado, generar una clave nueva para cuarentena, inspeccionar
  bytes reales, formato WAV PCM mono 16 kHz de 16 bits y duración, aprobar
  una clave final protegida y autorizar cada lectura y firma temporal.
- On withdrawal, invalidate future fragment projections and block new
  signatures. Migration 006 enqueues storage cleanup in the withdrawal
  transaction. Integrate the cleanup executor and review retention and
  future snapshot references before enabling physical deletion.
- Condicionar la apertura al organizador, estado y versión esperada, fijar
  la instantánea y evitar trabajos duplicados. Revisar bajas antes de publicar.
  La base valida la forma de cada estado, el servicio validará las transiciones.
- Extender la idempotencia de creación a las demás operaciones. Repetir una
  petición idéntica devuelve el resultado lógico, cambiar el cuerpo con
  la misma clave produce 409. Resolver conflictos de concurrencia y reintentos
  sin duplicar invitaciones, membresías ni aperturas.

## Validación local

Para la migración 001 en PostgreSQL 17.12 se comprobaron 25 columnas,
3 PK, 5 FK, 14 restricciones `CHECK` y una clave única de digest. El catálogo
confirmó siete índices, tres triggers activos y cuatro funciones
`SECURITY INVOKER`. El lint de nivel error devolvió `[]`. La advertencia
`no_api_grant` para invitaciones corresponde a la matriz anterior.

La [prueba reproducible](../aws/local-development.md#pruebas-locales-de-autorización)
obtuvo estos resultados mediante la Data API local.

| Sesión | Cápsula de prueba | Membresías de esa cápsula | Hash de invitación |
| --- | --- | --- | --- |
| A, organizador | 200, una fila | 200, solo A | 403 |
| B, participante | 200, una fila | 200, solo B | 403 |
| C, ajeno | 200, ninguna | 200, ninguna | 403 |
| Anónima | 401 | 401 | 401 |
| B tras la baja, misma sesión | 200, ninguna | 200, ninguna | Sin repetir |

C recibió 403 al intentar incorporarse e invocar la creación privilegiada.
B y C recibieron 403 al intentar cambiar el rol de B. También se rechazaron
los cambios de envío por B y de organizador o estado por A. Los rechazos
de privilegios devolvieron el código PostgreSQL `42501`.

Las pruebas SQL con reversión comprobaron creación indivisible, fechas,
versiones, estado, organizador único, actualización automática y rechazo
de invitaciones vencidas, revocadas o ya consumidas. La preparación de datos
usó una conexión administrativa. Una [prueba independiente de SigV4](../evidence/aws-amplify-v3.md#sigv4-local-y-service_role)
validó la RPC y los permisos de servidor por la Data API local. La aceptación
concurrente de enlaces se comprobó en la [fase 6](invitations-api.md).

La [evidencia de la 002](../evidence/aws-amplify-v3.md#aportes-privados-y-concurrencia)
detalla los permisos efectivos, el historial, las bajas y las dos carreras.
