# EchoWeave con Bun

Después de que Juan publique la base en develop, cada persona clona una vez. Si ya tienes un clon actualizado en develop, crea directamente tu rama.

~~~
git clone --branch develop https://github.com/Juan-Barraza/echoweave.git
cd echoweave
bun install --frozen-lockfile
bun run check
bun run dev
~~~

Detén el servidor con Ctrl+C antes de cambiar de rama. Crea tu rama con git switch -c seguido del nombre correspondiente. Para las siguientes sesiones usa git switch seguido de la rama existente.

| Persona | Rama | Mensaje |
|---|---|---|
| Deiver | feature/deiver-capture | CODEX_DEIVER.md |
| Jhon | feature/jhon-intelligence | CODEX_JHON.md |
| Daniel | feature/daniel-reveal | CODEX_DANIEL.md |
| Juan | infra/juan-platform | CODEX_JUAN.md |

Lee CONTRATO_V1.md y comprueba el ejemplo de src/mocks/dos-muelles.json. En cualquier asistente de código que pueda leer el repo, sustituye NOMBRE por tu nombre en mayúsculas en el siguiente mensaje.

> Lee AGENTS.md, docs/equipo/CONTRATO_V1.md y docs/equipo/CODEX_NOMBRE.md. Ejecuta únicamente el mensaje de mi rol sobre mi rama. Usa Bun y las dependencias acordadas. Si falta acceso a archivos, herramientas o servicios, indica la limitación y realiza las pruebas locales posibles. No cambies contratos, no uses credenciales y no hagas commit, push ni despliegue.

Si el asistente es un chat sin acceso local, pega el texto de esos archivos y comparte solo los fragmentos de código necesarios. La configuración de una habilidad en Codex no se transfiere automáticamente a otra herramienta. Juan registra el uso de AWS Agent Toolkit y administra AWS. El archivo INICIO_CODEX.md se reserva para el arranque inicial de Juan.

Incluye en el PR las pruebas ejecutadas, resultados y dependencias pendientes. Nunca adjuntes claves, datos privados, rutas firmadas ni archivos de configuración locales.
