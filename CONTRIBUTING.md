# Cómo contribuir a EchoWeave

Parte de `develop` y usa la rama de tu rol según
[ARRANQUE_EQUIPO](docs/equipo/ARRANQUE_EQUIPO.md). Revisa [AGENTS.md](AGENTS.md)
y tu archivo `docs/equipo/CODEX_*.md` antes de modificar rutas compartidas.

1. Usa Node 24 y Bun 1.3.4. Instala con `bun install --frozen-lockfile`.
2. Ejecuta `bun run dev`. Para la muestra local, configura `ECHOWEAVE_MOCK=true`
   en `.env.local` y reinicia el servidor. La demo es independiente.
3. Añade pruebas en el área de tu rol. Ejecuta `bun run test` para Vitest y
   `bun run check` antes del PR. Para cambios en navegación, ejecuta también
   `bun run test:e2e` según el [README](README.md).
4. Abre el PR hacia `develop` con alcance, pruebas, resultados y pendientes.
   Coordina con Juan cualquier cambio de dependencia o de configuración común.
   Mantén los cambios de infraestructura separados.

## Dos formas de trabajar en local

- **Frontend y mocks:** usa el flujo anterior sin Docker ni credenciales AWS.
  No hace falta levantar Amplify para las pruebas del frontend.
- **Fullstack:** sigue la [guía local de Gen 3](docs/aws/local-development.md).
  `aws amplifygen3 local run` inicia también Next.js; no lo combines con otro
  `bun run dev`. Al terminar, usa `aws amplifygen3 local stop`. No reinicialices
  el proyecto ni copies el estado local de otro checkout.

Conserva `bun.lock` como único lockfile de la aplicación. No subas salidas de
la CLI sin revisar, archivos de entorno reales, secretos ni entradas locales de
Terraform. Documenta solo nombres y ejemplos no sensibles en `.env.example`.
No dupliques las variables de backend que proporciona Amplify.

## Decisión pendiente sobre v1

Juan, Deiver, Daniel y Jhon deben aprobar juntos las formas de las peticiones y
respuestas, los eventos internos, los límites y las reglas de privacidad,
versionado, citas, tiempos y apertura manual. Revisen especialmente el MIME
`audio/wav`, la obligatoriedad de `uploadId` para medios y la correlación de
palabras para intervalos. Juan registrará el acuerdo en un PR hacia `develop`.

Hasta entonces [v1](src/contracts/v1.ts) es una propuesta ejecutable.
Después del acuerdo, cada cambio de contrato requiere un PR con un ejemplo
reproducible y pruebas de los consumidores afectados. Para cambios incompatibles,
mantén v1 y añade v2 durante la transición.

## Privacidad y publicación

Usa datos ficticios. Nunca incluyas relatos privados, credenciales, tokens,
enlaces firmados, estados de Terraform ni capturas sin revisar. Evita volcar
objetos de sesión o carga en errores y registros. Solo Juan gestiona AWS
y publica con autorización expresa. El CI de PR verifica la aplicación local.
