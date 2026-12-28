# Deiver — Captura y flujo de usuario

Rama propuesta: feature/deiver-capture

## Rutas y responsabilidades

- Páginas. src/app/page.tsx, (auth)/, (dashboard)/, invite/, capsules/new/ y capsules/[id]/{contribute,waiting}/ dentro de src/app/.
- Lógica del cliente. src/features/{auth,capsules,invitations,contributions,media,missing-pieces}/. Incluye formularios, clientes HTTP, captura, validación y gestión de errores.
- Componentes y pruebas. src/components/{ui,layout}/, tests/unit/capture/ y tests/e2e/capture/. Juan conserva el layout raíz y las rutas API. Daniel mantiene el visor.

## Mensaje de implementación para Codex u otro asistente

Lee AGENTS.md y docs/equipo/CONTRATO_V1.md. Trabaja como Deiver y limita los cambios a mis rutas. Construye la portada, formularios, cliente HTTP y sala de espera dentro de mis rutas. Empieza por texto y una invitación con mocks de progreso. Implementa luego captura WAV, foto, revisión, pregunta opcional y salto al visor. Usa un adaptador que pueda cambiarse a la API real sin tocar componentes. Prueba red intermitente y micrófono bloqueado. No implementes endpoints ni el visor. Ejecuta las pruebas del módulo y bun run check. Resume cambios, fallos y pendientes. No hagas commit, push ni deploy.

## Secuencia

- Inicio y acceso. En / ofrece crear un recuerdo y explorar /demo. Permite un borrador antes de autenticar. Al guardar en nube inicia sesión. Explica quién podrá leer el aporte antes de aceptar.
- Texto y pregunta. POST /api/capsules y POST C/questions. Envía solo texto propio. Permite omitir la pregunta. El borrador se conserva ante error y se purga al cerrar sesión o retirar el aporte.
- Foto y voz. Foto de hasta 5 MB con pie. Audio WAV PCM 16 kHz mono, máximo 60 s. Permite escuchar y descartar. Si se deniega el micrófono, ofrece texto sin perder lo escrito.
- Subida. Solicita C/uploads, ejecuta PUT directo con el Content-Type devuelto, confirma en /complete y consulta C/jobs/{jobId}. Corrige el texto antes de enviar C/contributions.
- Sala de espera. Consulta C/progress cada 5 s solo con la pestaña visible. Usa submittedCount y canOpen. Confirma apertura y navega a /capsules/{id}/reveal al recibir OPENED. Nunca guardes respuestas ajenas.

## Pruebas

- Texto individual. Una persona guarda, recarga y recupera su aporte sin invitar. Omitir la pregunta no bloquea el envío.
- Privacidad. El contador no contiene fragmentos. Una invitación revocada muestra un mensaje genérico y no abre la cápsula.
- Captura. Simula micrófono denegado, foto de 5 000 001 bytes, fallo de PUT y transcripción fallida. Se conserva texto y existe reintento.
- Duplicados. Dos clics durante un envío no duplican el aporte. Tras OPENED se detiene la consulta y se abre el visor correcto.

Entrega a Juan una lista de rutas usadas y los estados de error reproducidos. Entrega a Daniel un enlace interno con un id válido. Si hay un fallo, incluye navegador, pasos y resultado sin contenido privado.

## Entorno compartido

Usa Bun como gestor, bun.lock y los scripts bun run dev, bun run test y bun run check. Si tu asistente carece de lectura del repo, comparte el contrato, las reglas de AGENTS.md y este mensaje junto con los archivos mínimos de tu módulo. No compartas credenciales ni información personal.
