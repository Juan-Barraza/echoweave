# Autenticación y sesiones de EchoWeave

Propuesta de integración para Juan y Deiver. El [contrato v1](../equipo/CONTRATO_V1.md)
pide los flujos oficiales de Amplify y deja las rutas de autenticación abiertas.
Estos endpoints usan su formato de error. Las formas de éxito de esta página
quedan pendientes de acuerdo. No se modificó `src/contracts/v1.ts`.

## Flujo

```mermaid
sequenceDiagram
    participant B as Navegador
    participant N as Next.js
    participant A as Amplify Gen 3 Auth
    B->>N: POST register o login
    N->>N: Validar Origin y JSON estricto
    N->>A: POST sign-up/email o sign-in/email
    alt Sesión emitida
        A-->>N: Usuario y Set-Cookie
        N-->>B: Usuario mínimo y cookie HttpOnly
    else Registro sin sesión
        A-->>N: Registro aceptado sin sesión
        N-->>B: 202 con user nulo
    end
    B->>N: GET session con cookie
    N->>A: requireUser llama a getUser
    A-->>N: Identidad vigente, ausencia o error
    N-->>B: 200, 401 o error del servicio
    B->>N: POST logout con cookie
    N->>N: Validar Origin y cuerpo vacío
    N->>A: POST sign-out
    A-->>N: Revocación y eliminación
    N-->>B: 204 y caducidad inmediata
```

Los [Route Handlers](../../src/app/api/auth/) reciben peticiones del mismo origen.
El [cliente](../../src/server/auth/client.ts) lee la configuración al atenderlas.
Las llamadas al proveedor llevan `apikey`, no siguen redirecciones, omiten la
caché y tienen un límite de diez segundos. El servidor envía en los POST el
origen del backend configurado. Nunca copia el Origin del navegador a Amplify.
La autenticación de personas no requiere credenciales IAM ni `service_role`.

## Interfaz HTTP

Los cuerpos con campos se envían como `application/json`. Zod rechaza campos
extra, JSON inválido y tipos incorrectos. El nombre se recorta y debe tener
contenido. El email debe cumplir `z.email()`. La contraseña se conserva sin
recortar. Se aplican los límites de registro de la configuración actual, de
8 a 128 caracteres. En login se admite de 1 a 128 para que un cambio de mínimo
no invalide credenciales anteriores.

| Método y ruta | Entrada | Éxito |
| --- | --- | --- |
| `POST /api/auth/register` | `{name, email, password}` | 201 `{user}` con sesión o 202 `{user:null}` sin sesión nueva |
| `POST /api/auth/login` | `{email, password}` | 200 `{user}` |
| `GET /api/auth/session` | Sin cuerpo | 200 `{user}` |
| `POST /api/auth/logout` | Sin cuerpo | 204 sin contenido |

La única proyección pública del usuario es
`{id: string, name: string, email: string, emailVerified: boolean}`.
El identificador es opaco. El proveedor determina los cuatro campos.
Las respuestas llevan `Cache-Control: private, no-store` y un UUID nuevo
en `X-Request-Id`. El cuerpo de error se valida con `ErrorSchema`.

```json
{"error":{"code":"UNAUTHENTICATED","message":"Authentication required","requestId":"<uuid>"}}
```

| Estado y código | Acción del cliente |
| --- | --- |
| 400 `INVALID_INPUT` | Revisar campos, longitud, formato y tipo de contenido. |
| 401 `UNAUTHENTICATED` | Pedir login. Una contraseña incorrecta y una cuenta desconocida reciben el mismo mensaje. También cubre cookies ausentes, ambiguas, manipuladas, caducadas o revocadas al consultar. |
| 403 `FORBIDDEN` | Revisar el origen. Con verificación obligatoria, el proveedor también puede impedir el login hasta verificar el correo. |
| 409 `CONFLICT` | No repetir automáticamente el registro. Ofrecer login. |
| 429 `QUOTA` | Esperar antes de reintentar. |
| 503 `UNAVAILABLE` | Conservar el estado como incierto. Comprobar configuración o reintentar más tarde. |

## Ciclo de vida y autorización

1. [Amplify Auth](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-password.html)
   tiene habilitado email y contraseña. Con el [archivo actual](../../amplify.jsonc)
   el registro inicia sesión con `emailVerified: false`. No se exige confirmación
   ni se espera correo en Mailpit. Si se activa `requireEmailVerification`,
   Amplify puede aceptar el alta sin sesión y enviar un enlace. Tras confirmarlo
   el usuario debe iniciar sesión. El 202 también cubre la desactivación de
   `autoSignIn`, por lo que no garantiza que se haya enviado correo.
2. El [adaptador de sesión](../../src/server/auth/session.ts) selecciona el
   valor vigente de `Set-Cookie` aunque antes lleguen borrados. Reconoce las
   variantes nativas de `amplifygen3.session_token` local, `__Host-` y `__Secure-`.
   Decodifica el valor una vez antes de escribir con `await cookies()` de Next.js.
   Mantiene la expiración de Amplify y usa HttpOnly, Path=/, SameSite=Lax y
   Secure para HTTPS con prefijo, cuando lo pide el proveedor y en producción.
   La cookie queda en el host de la aplicación. No se comparte por Domain.
3. En cada operación privada, [requireUser()](../../src/server/auth/require-user.ts)
   lee la cabecera original para detectar duplicados y conserva solo la cookie
   nativa. Crea una instancia por solicitud de `createServerAuth` y valida la
   identidad con `getUser()` en `/auth/get-session`. Solo el [listado de cápsulas](capsules-api.md)
   solicita además el JWT de `getSession()` para consultar con RLS.
   El SDK 1.0.0 reserva `setCookies` para el almacén de tokens
   del cliente. El transporte de esta integración recoge las renovaciones y
   borrados nativos que devuelve la lectura. El proveedor decide su vigencia.
4. Usa el helper dentro de un Route Handler que pueda escribir cookies. Envuelve
   la operación en `privateResponse` y añade `checkOrigin(request)` antes de
   mutar. Usa exclusivamente el `id` validado para comprobar permisos de negocio.
   Cada servicio debe verificar membresía, rol y alcance por recurso.
5. El cierre revoca la sesión presentada en Amplify y fija `Max-Age=0` para
   esa cookie. No cierra todas las sesiones del usuario. Sin cookie devuelve
   401. Ante un fallo del proveedor no confirma el cierre ni borra la cookie
   local como si se hubiera revocado. Ofrecer un nuevo intento. Evitar lecturas
   concurrentes durante login y logout para que una renovación tardía no
   sobrescriba la cookie más reciente.

## Configuración y protección de origen

- En desarrollo, `aws amplifygen3 local run` proporciona `AMPLIFY_BACKEND_URL`
  y `AMPLIFY_BACKEND_PUBLISHABLE_KEY`. No copiar valores a archivos de entorno.
  Usar el origen exacto de Next.js anunciado por la CLI. Solo en desarrollo
  se infiere un origen de loopback comprobando también Host. Las cookies se
  comparten entre puertos del mismo host. Usar un perfil de pruebas aislado.
- En preview y producción configurar `ECHOWEAVE_APP_ORIGIN` en el servidor
  por ambiente con el origen HTTPS exacto del frontend, sin ruta ni barra final.
  Un origen ausente o mal configurado impide mutaciones. Cada POST compara
  Origin de forma exacta y rechaza peticiones marcadas como `cross-site`.
  No se aceptan comodines, Origin nulo ni CORS abierto. SameSite refuerza
  la protección CSRF.
- En despliegue, el navegador sigue hablando con Next.js. Aunque el backend
  esté en otro host, el login se hace en el servidor según la
  [guía de AWS](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-server-side.html).
  Confirmar la inyección en ejecución de la [clave publicable y URL](https://docs.aws.amazon.com/amplify/latest/userguide/backend-keys.html),
  el origen confiable del backend y el paso de Set-Cookie por el alojamiento.
  No usar `NEXT_PUBLIC_*`, almacenamiento web ni sesiones simuladas.
- `bun run dev` y el build no requieren backend. El mock de progreso
  sigue siendo independiente. Una petición de Auth que necesita proveedor
  sin configurar devuelve 503. Una consulta sin cookie devuelve 401.

## Consumo desde el frontend de Deiver

```ts
async function auth(action: "register" | "login" | "session" | "logout", input?: object) {
  const response = await fetch(`/api/auth/${action}`, {
    method: action === "session" ? "GET" : "POST",
    credentials: "same-origin",
    cache: "no-store",
    ...(input && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  });
  if (response.status === 204) return { status: 204 };
  return { status: response.status, ...await response.json() };
}

// Llamadas independientes en los respectivos eventos de la UI
const registration = await auth("register", { name, email, password });
const login = await auth("login", { email, password });
const current = await auth("session");
const logout = await auth("logout");
```

El navegador envía Origin y administra la cookie. No pasar identidad, roles ni
cabeceras de autorización. Leer la sesión al entrar, detener consultas en
curso al cambiar de usuario y descartar datos privados al salir. Distinguir
202, 401 y 503 en la UI. No registrar cuerpos, contraseñas ni cabeceras.
Para soporte basta el código público y `requestId`.

## Validación manual en PowerShell

Desde la raíz, arrancar una sola vez el entorno según la
[guía local](../aws/local-development.md). Mantener abierta esa terminal.

```powershell
# Inicia Auth, PostgreSQL, Mailpit y Next.js si aún no están activos
aws amplifygen3 local run
```

En otra terminal, estos comandos comprueban el entorno sin mostrar claves.
La suite de Auth envía peticiones HTTP reales y abre un navegador aislado.
Genera dos contraseñas aleatorias y limpia en finally las cuentas creadas.
No interrumpirla durante la limpieza.

```powershell
# Verifica los tres servicios sin volcar la configuración
aws amplifygen3 local status --query data.services --output json
# Selecciona Edge instalado en Windows para Playwright
$env:PLAYWRIGHT_CHANNEL = "msedge"
# Prueba registro, login, aislamiento, sesión, CSRF, cierre y reutilización
node tests/security/auth-session.mjs
# Comprueba validación, errores y cookies sin depender de Docker
bun run test
```

Para una comprobación interactiva sin crear usuarios, este ejemplo consulta
la sesión anónima y comprueba la denegación de un POST sin origen.
Solo imprime los estados esperados 401 y 403. Se comprobó en Windows PowerShell 5.1.

```powershell
# Obtiene el puerto del frontend local sin imprimir el estado completo
$port = [int](Get-Content -Raw amplify.local.json | ConvertFrom-Json).local.frontend_server.port
$base = "http://localhost:$port/api/auth"
# Sin cookie se espera 401
try { (Invoke-WebRequest "$base/session" -UseBasicParsing).StatusCode }
catch { [int]$_.Exception.Response.StatusCode }
# Sin Origin se espera 403 antes de procesar el cierre
try { (Invoke-WebRequest "$base/logout" -Method Post -UseBasicParsing).StatusCode }
catch { [int]$_.Exception.Response.StatusCode }
```

Si iniciaste el entorno para esta prueba, detenlo según la guía antes de
lanzar el servidor de Playwright en el mismo directorio.

```powershell
# Conserva el volumen de datos y detiene el entorno iniciado para la prueba
aws amplifygen3 local stop
# Comprueba lint, tipos, Vitest y build
bun run check
# Verifica en navegador el modo mock sin Amplify
bun run test:e2e
```

## Riesgos y pendientes

El registro con inicio automático permite inferir cuentas existentes por
el 409. Evaluar verificación obligatoria antes de publicar y acordar su UX
con Deiver. Revisar límites del proveedor y protección contra abuso, sobre
todo si varias personas comparten la dirección de salida del servidor.
Probar en preview con HTTPS la renovación real por tiempo, el cierre y las
cookies con prefijo. No se validó una configuración de subdominios compartidos.
La fase no incluye recuperación de contraseña, MFA, páginas, endpoints de
negocio ni despliegues. Véase la [evidencia](../evidence/aws-amplify-v3.md).
