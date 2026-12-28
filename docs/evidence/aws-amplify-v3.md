# AWS Agent Toolkit y EchoWeave · 28 de diciembre de 2026

## Alcance y procedencia

Arranque local de la sección 3 de [INICIO_CODEX](../equipo/INICIO_CODEX.md).
El [registro existente](aws-amplify-skill.json) identifica Codex y
`aws-amplify`. Durante esta sesión se leyó directamente el archivo local
`SKILL.md` de esa habilidad y se confirmó el campo `version: 3`.
También se consultaron las referencias incluidas `references/getting-started.md`
y `references/core-app.md`. La comprobación local `aws --version` indicó
AWS CLI 2.44.8. No se consultaron identidades ni recursos de AWS.

## Decisiones aplicadas

| Orientación de la habilidad | Cambio o decisión verificable |
| --- | --- |
| Identificar la generación antes de configurar el proyecto | El marcador existente `amplify.jsonc` apunta a Gen 3. Contiene únicamente `{}` y se preservó sin tratarlo como configuración operativa. |
| Revisar la compatibilidad del adaptador con Next.js 16.2 o posterior y Node 24 | [package.json](../../package.json) fija Next.js 16.5.3, Node 24.x y Bun 1.3.4. El [CI](../../.github/workflows/ci.yml) usa estas herramientas sin permisos de despliegue. |
| Separar la compilación de la aplicación del adaptador de alojamiento | `build` ejecuta `next build`. No se instaló el adaptador ni se habilitaron `cacheComponents` o `partialPrefetching`. El build local usa tipografías del sistema. |
| Mantener salidas generadas y secretos fuera de Git y de los componentes cliente | [.gitignore](../../.gitignore) excluye `.amplify/`, `.secrets/`, `amplify.local.json` y variables locales. [El módulo de muestra](../../src/server/mock-progress.ts) se limita al servidor y exige desarrollo más activación explícita. |

## Comprobaciones locales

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
