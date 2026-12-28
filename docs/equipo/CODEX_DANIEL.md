# Daniel — Visor, demo y pruebas integradas

Rama propuesta: feature/daniel-reveal

## Rutas y responsabilidades

- Páginas. src/app/demo/ y src/app/capsules/[id]/reveal/. Deiver enlaza ambas vistas. Coordina el diseño usando los componentes compartidos existentes.
- Interacción. src/features/{reveal,perspectives}/, public/demo/ solo para material aprobado y tests/e2e/reveal/. La vista privada nunca exporta archivos hacia la demo.
- Validación y video. tests/e2e/journey/ y docs/hackathon/demo/. Documenta fallos reproducibles, resultados del piloto y guion. Juan decide la publicación.

## Mensaje de implementación para Codex u otro asistente

Lee AGENTS.md y docs/equipo/CONTRATO_V1.md. Trabaja como Daniel y limita los cambios a mis rutas. Construye /demo y el visor privado con adaptadores independientes. Usa solo la proyección pública de reveal para la muestra. Mantén episodio al cambiar narrador, añade búsqueda de original, separación, manejo de retiro y modo manual. Prueba con Playwright navegación por teclado, visitante sin cuenta y audio simulado. No edites captura, endpoints ni infraestructura. Entrega guion y resultados reales. Ejecuta las pruebas del módulo y bun run check. Resume cambios, fallos y pendientes. No hagas commit, push ni deploy.

## Secuencia

- Dos fuentes de datos. La vista privada lee GET C/reveal. /demo carga solo una copia pública autorizada. Proyecta reveal fuera del bundle privado. Nunca importes el JSON completo al navegador ni consultes endpoints privados desde /demo.
- Cambio de perspectiva. Mantén selectedEpisodeId separado del filtro de autor. Ofrece una voz y todas las voces. Si falta una perspectiva, muestra un estado vacío y el siguiente episodio disponible.
- Ver original. Resuelve C/sources/{fragmentId} al hacer clic. Espera metadatos del reproductor para aplicar startSec. Si no hay intervalo fiable, abre el archivo completo. No almacenes enlaces temporales.
- Corregir. Llama a C/connections/{connectionId}/unlink y vuelve a consultar. Si falla, informa el error y recupera la vista válida. Tras una baja, elimina el dato en memoria y detén el reproductor.
- Demo accesible. Usa HTML semántico, texto, foco visible y movimiento reducido. En la demo toda modificación es local y reiniciable. En la vista privada muestra errores reales y evita reemplazarlos con datos de ejemplo.

## Pruebas

- Visitante. Abrir /demo en incógnito sin llamadas privadas. Alternar dos perspectivas y abrir una fuente solo con teclado.
- Audio y texto. El audio simulado empieza en 2 s. Sin tiempos, el reproductor abre desde el inicio. Un episodio de una sola voz sigue siendo legible.
- Grupo real. A no lee B antes de abrir. C no entra al visor. Al separar y recargar se mantiene la decisión. Al retirar no queda contenido derivado.
- Validación. Preguntar qué detalle aprendió cada usuario y quién lo contó. Anotar quién logró abrir la fuente sin ayuda. Meta provisional de 3 de 4, nunca anunciarla como dato medido.

Entrega a Juan el reporte E2E, navegador, SHA, pasos y severidad. Prepara un video de 2 min 45 s con contraste de voces al comienzo, apertura antes de 90 s, comprobación de fuente y resultado observado.

## Entorno compartido

Usa Bun como gestor, bun.lock y los scripts bun run dev, bun run test y bun run check. Si tu asistente carece de lectura del repo, comparte el contrato, las reglas de AGENTS.md y este mensaje junto con los archivos mínimos de tu módulo. No compartas credenciales ni información personal.
