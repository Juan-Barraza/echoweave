# Reglas funcionales aprobadas del MVP

Estas decisiones de la fase 6 rigen las [cápsulas](capsules-api.md) y las
[invitaciones](invitations-api.md). El equipo mantiene su proceso de aprobación
del [contrato v1](../equipo/CONTRATO_V1.md). No se cambió la forma de su JSON.

## Cuotas y pertenencia

| Regla implementada | Garantía | Prueba local |
| --- | --- | --- |
| Tres cápsulas por creador, incluidas las archivadas | 003, cupos únicos por organizador | `capsules-api.mjs` crea tres, archiva una y vuelve a intentar crear |
| Participar no consume cuota de creación | Solo cuenta `organizer_id` | B participa en otra y crea tres propias |
| Seis personas activas por cápsula contando al organizador | 004, posiciones 1 a 6 bajo bloqueo e índice único parcial | `invitations-api.mjs` enfrenta dos enlaces por una plaza, luego intenta insertar directamente |
| Tres aportes activos por persona y cápsula | 002, posiciones activas únicas. Retirar libera la posición y conserva la historia | `contributions.mjs` y `capsules-api.mjs` |
| Una sola membresía por persona y cápsula | 001, clave primaria y baja irreversible en el MVP | El organizador, el miembro activo y el revocado reciben 409 al intentar entrar de nuevo |

## Invitaciones

- Solo el organizador activo emite y revoca. Puede emitir en `DRAFT` o
  `COLLECTING` si queda capacidad. La primera emisión cambia el estado
  a `COLLECTING` e incrementa la versión. Las siguientes conservan la versión.
- Cada enlace dura exactamente 24 horas desde su emisión en PostgreSQL y
  permite una incorporación. Emitir no reserva plaza. Aceptar exige sesión,
  consentimiento del invitado en la interfaz, enlace disponible, cápsula
  en `COLLECTING`, ausencia de membresía previa y cupo al confirmar.
- La aceptación crea una membresía `MEMBER`, consume el enlace e incrementa
  la versión una vez. Si falla, se revierte todo. Una invitación pendiente
  rechazada por falta de cupo sigue sin consumir hasta su uso, baja o caducidad.
- Revocar cancela un enlace pendiente, sin borrar filas, expulsar personas,
  cambiar la versión ni devolver la cápsula a `DRAFT`. Un enlace usado no
  se puede revocar. Las tres carreras se verifican en `invitations-api.mjs`.

## Progreso y consentimiento

`memberCount` incluye solo personas activas. `submittedCount` suma personas
activas con `has_submitted`. Incluso tres aportes sin consentimiento del mismo
autor cuentan como una persona. Un envío privado y un permiso para compartir
son decisiones distintas.

| Situación | `canOpen` para el organizador activo |
| --- | --- |
| `DRAFT`, solo el organizador | Verdadero si conserva al menos un aporte propio activo |
| `DRAFT` con más personas | Falso |
| `COLLECTING` | Verdadero con al menos dos autores activos distintos, cada uno con algún aporte activo cuya versión vigente permita compartir |
| `PROCESSING`, `OPENED` o `ARCHIVED` | Falso |

Para todo participante es falso. Puede haber personas pendientes. No se
requiere que el organizador sea uno de los dos autores en un grupo.
`capsules-api.mjs` prueba cambios de consentimiento, retirada del último
aporte, revocación, roles, estados y participantes pendientes. El progreso
público de la sesión no identifica a nadie ni incluye permisos individuales.

## Aportes privados

El [autor](contributions-api.md) puede crear y editar en `DRAFT` o
`COLLECTING` con membresía activa. Cada edición conserva el medio y añade
una versión con su consentimiento. Solo el dueño con membresía activa puede
leer su versión actual. El dueño conserva la retirada tras una baja o cierre.
El recibo original no permite reactivar el aporte.

## Pendiente para las siguientes fases

**Propuesta sin implementar.** Evaluar la apertura individual desde
`COLLECTING` solo si el organizador es la única persona activa, nunca entró
otra persona, no hay invitaciones pendientes vigentes y existe un aporte
activo propio. Revisar historial de membresías, consentimiento y concurrencia
con aceptaciones antes de cambiar la regla y añadir pruebas específicas.
Actualmente se exigen dos autores con consentimiento en `COLLECTING`.

`canOpen` es informativo. El futuro cierre transaccional tendrá que verificar
otra vez organizador, membresía, estado, versión, bajas y consentimiento vigente.
Solo podrán incluirse fuentes autorizadas. La apertura interna no implica
publicación pública. Se mantienen pendientes el endpoint de apertura, las
rutas HTTP de cargas, la gestión de participantes y la interfaz de aceptación.
Consultar la [evidencia de pruebas](../evidence/aws-amplify-v3.md).
