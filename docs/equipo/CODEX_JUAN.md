# Juan — Infraestructura y backend

Rama propuesta: infra/juan-platform

## Rutas y responsabilidades

- Raíz y plataforma. Configuración común, CI, bun.lock, README, AGENTS.md, amplify.jsonc, migrations/ e infrastructure/terraform/.
- Backend compartido. src/app/api/, src/server/ y functions/cleanup-contribution/. Administras sesión, permisos, trabajos y persistencia.
- Pruebas y evidencia. tests/security/, tests/integration/platform/ y docs/evidence/. Coordinas el contrato con los cuatro y publicas su versión acordada.

## Mensaje de implementación para Codex u otro asistente

Lee AGENTS.md y docs/equipo/CONTRATO_V1.md. Trabaja como Juan y limita los cambios a mis rutas. Implementa solo mi parte de backend, migraciones e infraestructura. Empieza por un recorrido local con dos usuarios y texto. Usa aws-amplify para revisar sesión, RLS y migraciones. Crea pruebas de acceso directo y doble apertura. Añade adaptadores a los handlers acordados, sin editar el código de Jhon. Separa cambios de aplicación y Terraform. No apliques planes ni despliegues. Ejecuta las pruebas del módulo y bun run check. Resume cambios, fallos y pendientes. No hagas commit, push ni deploy.

## Secuencia

- Sesión y membresía. Verifica la sesión en servidor. Activa RLS en cada tabla expuesta. El usuario solo puede editar sus aportes. El organizador no recibe acceso especial a relatos ajenos.
- Invitar y aportar. Usa token aleatorio de un uso, hash y caducidad. Aceptar y consumir deben ser atómicos. Marca hasSubmitted con una operación de servidor. Cuenta personas, no aportes.
- Cerrar y revelar. Condiciona la escritura al estado y versión. Fija snapshotVersion y crea un único trabajo por cápsula, versión y operación. Al terminar revisa otra vez las bajas antes de persistir.
- Archivos privados. Emite PUT sobre una clave nueva y valida la subida. Sirve solo objetos aprobados desde una clave final sin permiso de sobrescritura del cliente. Firma GET por cinco minutos tras validar sesión y estado.
- Retirada. En una transacción marca el retiro, bloquea nuevas lecturas y elimina referencias visibles. Encola limpieza reintentable de S3 y derivados. Nunca dejes una cita en un resumen obsoleto.

## Pruebas

- SEC-01. A crea y B envía. A solo ve progreso. El acceso directo a datos de B falla antes de abrir, incluso por la Data API.
- SEC-02 y SEC-03. C sin membresía no obtiene archivos. Una invitación vencida, revocada o consumida no crea otra membresía.
- SEC-04 y SEC-05. Tras retirar una foto desaparecen sus referencias. Busca textos, tokens y URLs firmadas en logs. Debe haber cero coincidencias.
- Reintento. Dos aperturas simultáneas crean un solo trabajo. Un resultado atrasado no restaura material retirado.

Entrega a Deiver las rutas de sesión y captura, a Jhon el evento y permisos mínimos, y a Daniel una cuenta de prueba y la URL privada por canal seguro. Nunca entregues claves AWS.

## Entorno compartido

Usa Bun como gestor, bun.lock y los scripts bun run dev, bun run test y bun run check. Si tu asistente carece de lectura del repo, comparte el contrato, las reglas de AGENTS.md y este mensaje junto con los archivos mínimos de tu módulo. No compartas credenciales ni información personal.
