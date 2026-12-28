# Núcleo relacional de EchoWeave

La [primera migración](../../migrations/20261228222101_create_capsule_core.sql)
crea tres tablas de negocio en `public` con PostgreSQL 17 y Amplify Gen 3.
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
    AUTH_USER {
        text id PK
    }
    CAPSULES {
        uuid id PK
        text organizer_id FK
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
        timestamptz joined_at
        timestamptz revoked_at
    }
    INVITATIONS {
        uuid id PK
        uuid capsule_id FK
        text token_hash UK
        timestamptz created_at
        timestamptz expires_at
        timestamptz used_at
        timestamptz revoked_at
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
  Un trigger actualiza únicamente `capsules.updated_at`. El servidor decide
  cuándo incrementar la versión. `MANUAL` es un modo de revelación.
- La PK de membresía impide duplicar una persona en una cápsula. La FK
  inversa `capsules(id, organizer_id) → memberships(capsule_id, user_id)`
  se comprueba al confirmar la transacción. Un trigger exige que esa fila
  sea de tipo `ORGANIZER` y activa, y que las demás sean `MEMBER`.
  El organizador es inmutable. Revocar un participante conserva su fila y
  corta la lectura de la cápsula y de su membresía. Transferir la organización
  o readmitir a alguien requiere una decisión explícita del producto.
- El servidor podrá invocar `public.create_capsule_with_organizer` con el
  identificador y nombre obtenidos de una sesión verificada, título y pregunta.
  Devuelve el UUID. Una excepción en cualquiera de las inserciones revierte
  ambas. Nunca se aceptará la identidad de un campo del cuerpo HTTP.
- Una invitación guarda solo un digest SHA-256 en hexadecimal minúsculo.
  La comprobación de formato no acredita su origen. El servidor generará
  un token aleatorio de alta entropía, calculará el digest y entregará el
  enlace una vez. Uso y revocación son terminales y excluyentes. El consumo
  debe ocurrir antes de caducar. No se reutiliza el registro.

## Índices

| Clave | Consulta o garantía |
| --- | --- |
| PK de cápsula e invitación | Localizar por UUID |
| Cápsula por organizador | Listar creaciones y comprobar cupo |
| PK de membresía por cápsula y usuario | Listar el grupo, verificar pertenencia y resolver la FK inversa |
| Membresías por usuario, revocación y cápsula | Buscar las activas del usuario y comprobar referencias a Auth incluso tras una baja |
| Hash único de invitación | Resolver una aceptación y evitar duplicados |
| Invitaciones por cápsula y vencimiento | Consultar emisiones por cápsula y rango de caducidad |

La PK de membresía y la comprobación del organizador ya garantizan su
unicidad. No se necesita otro índice parcial para ese rol.

## Matriz de autorización

| Actor | Cápsulas | Membresías | Invitaciones | Crear con organizador |
| --- | --- | --- | --- | --- |
| `PUBLIC` y `anon` | Nada | Nada | Nada | No |
| `authenticated` | Leer las propias con membresía activa | Leer solo la propia activa | Nada | No |
| `service_role` | Leer, insertar y actualizar campos de negocio | Leer, insertar y actualizar nombre, envío o baja | Leer, insertar y marcar uso o baja | Sí |

Las lecturas permitidas incluyen todas las columnas de la fila, incluido
`organizer_id`. La política de membresías compara directamente con
`(select auth.uid())`. La de cápsulas consulta esas membresías. No hay
dependencia inversa en RLS. Las invitaciones quedan con denegación por
defecto. No se concede escritura a clientes ni borrado a estos tres roles.
Las funciones se ejecutan con permisos del invocador y ruta de búsqueda fija.
`service_role` omite RLS. Sus credenciales y la conexión administrativa
pertenecen exclusivamente al servidor. Cada operación debe comprobar sesión,
pertenencia, rol, estado y alcance antes de usar privilegios.

## Pendiente en servicios

- Validar consentimiento, origen y sesión. Serializar por creador el límite
  de tres cápsulas y por cápsula el cupo de dos a seis personas contando
  al organizador, con la excepción individual prevista por v1.
- Al emitir la primera invitación pasar a `COLLECTING` y aplicar 24 horas de
  vigencia. Al aceptar, bloquear la cápsula, comprobar cupo y estado, actualizar
  por digest solo si sigue libre y vigente con `RETURNING` y crear la membresía
  en la misma transacción. Sin fila devuelta, rechazar la aceptación.
- Contar personas activas, limitar a tres aportes por autor y cápsula y
  mantener `has_submitted` desde el servidor. No se modelan aportes aquí.
- Condicionar la apertura al organizador, estado y versión esperada, fijar
  la instantánea y evitar trabajos duplicados. Revisar bajas antes de publicar.
  La base valida la forma de cada estado, el servicio validará las transiciones.
- Persistir la idempotencia por usuario, operación y clave. Repetir una
  petición idéntica devuelve el resultado lógico, cambiar el cuerpo con
  la misma clave produce 409. Resolver conflictos de concurrencia y reintentos
  sin duplicar invitaciones, membresías ni aperturas.

## Validación local

En PostgreSQL 17.12 se comprobó el historial sin divergencias, 25 columnas,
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
concurrente de enlaces queda pendiente para la capa de servicios.
