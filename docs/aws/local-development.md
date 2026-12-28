# EchoWeave · desarrollo local

Ejecuta los comandos en la raíz del repositorio. Elige **un solo servidor
de desarrollo**. La interfaz actual no consume Auth ni Data API.

| Objetivo | Inicio | Requisitos |
| --- | --- | --- |
| Portada, demo y pruebas con datos ficticios | `bun run dev` | Node 24 y Bun 1.3.4 |
| Probar los servicios de Gen 3 junto con Next.js | `aws amplifygen3 local run` | Los anteriores, Docker Desktop con motor Linux y AWS CLI con `amplifygen3 local` |

## Instalar y trabajar sin backend

```sh
node --version
bun --version
bun install --frozen-lockfile
bun run dev
```

La instalación usa [bun.lock](../../bun.lock) sin actualizarlo. La muestra
está desactivada por defecto. Para activarla, configura `ECHOWEAVE_MOCK=true`
en `.env.local` en la raíz, según [.env.example](../../.env.example), y
reinicia Next.js. La portada muestra «Muestra local · Dos muelles» y
`/demo` sigue independiente. El servidor exige desarrollo y activación
explícita. Detén este servidor con Ctrl+C antes de cambiar de flujo.

## Iniciar el entorno fullstack

La [configuración](../../amplify.jsonc) ya tiene activos `deploy` y `backend`.
No hay que volver a inicializarla ni añadir otro backend. En la primera
terminal comprueba la CLI y el motor, y arranca el entorno:

```sh
aws --version
aws amplifygen3 local help
docker info --format '{{.OperatingSystem}}'
aws amplifygen3 local run
```

En Windows, si la ayuda intenta ejecutar `cat`, usa
`$env:PAGER = "more.com"` y `$env:AWS_PAGER = "more.com"` en esa terminal.
El motor debe responder, no basta con tener el cliente Docker instalado.
La primera descarga de imágenes necesita acceso al registro público. No se
necesitan un perfil AWS, claves de larga duración ni un PostgreSQL del sistema.

Espera la línea de disponibilidad de Next.js. La CLI inicia el backend,
Mailpit y el script `dev` de Bun, registra el origen local de Next.js e
inyecta `AMPLIFY_BACKEND_URL` y `AMPLIFY_BACKEND_PUBLISHABLE_KEY` en su proceso.
No las definas en la terminal ni en archivos de entorno: los valores heredados
pueden prevalecer sobre los locales. No hace falta configurar el navegador.
El arranque aplica migraciones pendientes; en esta validación no había SQL.

## Verificar y detener

En una segunda terminal, desde la misma raíz:

```sh
aws amplifygen3 local status
aws amplifygen3 local db query "SELECT 1 AS health_check"
```

Comprueba `services.gateway`, `services.db` y `services.auth` en `healthy`
y `mail.status` en `running`. La consulta debe devolver una fila con
`health_check` igual a 1. Usa las direcciones de **esta ejecución**:
la de Next.js aparece al arrancar; `endpoint`, `gui_url` y `mail.ui` en el
estado identifican el gateway, la consola y la bandeja de Mailpit. No
compartas la salida completa. Los puertos pueden variar entre equipos.

```sh
aws amplifygen3 local stop
aws amplifygen3 local status
```

El apagado conserva los datos de PostgreSQL. Comprueba que el backend y
Mailpit indiquen `not running` y que el puerto de Next.js esté libre.
En Windows la CLI puede indicar que el frontend requiere cierre aparte.
En esta ejecución fue necesario verificar el PID de `local.frontend_server`
y su proceso padre antes de usar `taskkill.exe /PID <PID-verificado> /T /F`
tras fallar el cierre normal. No reutilices un PID antiguo ni cierres todos
los procesos Node o Bun del equipo.

## Qué se guarda

| Ruta | Uso | Git |
| --- | --- | --- |
| `amplify.jsonc`, `package.json`, `bun.lock` | Configuración común, adaptador y SDK Gen 3 | Sí |
| `.env.example` | Ejemplo de activación del mock | Sí |
| `migrations/*.sql` | Futuras migraciones; carpeta vacía en esta fase | Sí, sin marcadores |
| `amplify.local.json` | Proyecto, puertos, direcciones y estado local de la CLI | No |
| `.secrets/` | Incluye la contraseña local de PostgreSQL | No |
| `.env.local`, `node_modules/`, `.next/`, `test-results/` | Ajustes privados, dependencias, compilación y pruebas | No |
| `.amplify/` | Manifiesto, estáticos y servidor generados por el adaptador | No |

No copies el estado ni las credenciales entre checkouts. Los contenedores
y el volumen de datos son locales a Docker, no archivos para Git.

## Validaciones con Amplify detenido

```powershell
bun install --frozen-lockfile
bun run check
$env:PLAYWRIGHT_CHANNEL = "msedge"
bun run test:e2e
bunx @aws-amplifygen3/adapter-nextjs
```

`check` ejecuta ESLint, TypeScript, Vitest y el build normal de Next.js.
Playwright arranca su propio servidor con el mock activo. El último comando
es una prueba separada de empaquetado local: genera `.amplify/`, no publica.
Consulta los [resultados y límites](../evidence/aws-amplify-v3.md).
