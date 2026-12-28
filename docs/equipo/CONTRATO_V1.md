# EchoWeave — Contrato v1 propuesto

Los cuatro aprueban la forma de los datos en 30 minutos. Juan registra el acuerdo en un PR hacia develop. Hasta entonces es una propuesta. Una vez acordado, src/contracts/v1.ts (esquemas Zod y tipos inferidos) es la referencia ejecutable. Cambios posteriores mediante PR de contrato con ejemplo que reproduzca el problema y pruebas de los consumidores afectados. Para un cambio incompatible, añadir v2 durante la transición.

## Convenciones

- JSON UTF-8, camelCase, identificadores opacos de texto no vacío, fechas ISO 8601 UTC, segundos decimales desde el inicio. Los campos con ? son opcionales. Las listas se devuelven incluso si están vacías.
- Autorización por sesión verificada en servidor. No aceptar roles ni identidad enviados por el cliente. Verificar origen en mutaciones con cookies. Respuestas privadas con Cache-Control: private, no-store. Nada confidencial en logs, errores o nombres de objetos.
- Estado DRAFT → COLLECTING → PROCESSING → OPENED → ARCHIVED. Al fallar IA se abre con mode MANUAL. Nunca usar MANUAL como estado de cápsula. El recuerdo individual puede quedarse en DRAFT o abrirse con una sola voz.
- Límites del piloto por servidor. Tres cápsulas por creador, grupos de 2 a 6 contando al organizador, tres aportes por autor y cápsula. Texto de 1 a 4000 caracteres, foto JPEG/PNG/WebP de hasta 5 000 000 bytes con pie obligatorio, WAV PCM 16 kHz mono 16 bits de hasta 60 s y 2 000 000 bytes. Revisar contenido real en servidor. Si no hay transcripción, el autor escribe su versión. Sin correlación fiable, omitir tiempos.
- Error = {error:{code:string,message:string,requestId:string}}. Casos 400 INVALID_INPUT, 401 UNAUTHENTICATED, 403 FORBIDDEN, 404 NOT_FOUND, 409 CONFLICT, 410 INVITE_GONE, 413 TOO_LARGE, 422 INVALID_MEDIA, 429 QUOTA, 503 UNAVAILABLE. Mensajes sin información privada. GET privado ajeno devuelve 403 o 404 coherente. No filtrar por diferencias en el cuerpo.
- Todas las mutaciones de creación, subida y apertura llevan Idempotency-Key por intento lógico. Repetir exactamente la misma petición devuelve el mismo resultado lógico sin duplicar trabajo. Cambiar el cuerpo con la misma clave devuelve 409. El servidor conserva alcance por usuario y operación. No guardar URLs firmadas como respuesta permanente.

## Frontera HTTP

Juan mantiene sesión, autorización, rutas HTTP, repositorios, firmas y persistencia. Deiver implementa los clientes del flujo de captura. Daniel consume la vista autorizada. Jhon no expone endpoints públicos. Prefijo /api. En esta tabla C significa /capsules/{id}. Todos los endpoints de negocio requieren sesión salvo la muestra estática /demo. Usar los flujos de sesión oficiales de Amplify para registro, login y logout.

| Método y ruta | Entrada | Salida satisfactoria |
| --- | --- | --- |
| POST /capsules | {title,prompt} | 201 {id,status:"DRAFT",version:1} |
| GET /capsules | — | 200 {items:[{id,title,status,version}]} de la sesión |
| POST C/invites | {expiresInHours:24} | 201 {inviteUrl,expiresAt}, activa COLLECTING al emitir la primera |
| POST /invites/accept | {token} tras consentimiento | 200 {capsuleId,role:"MEMBER"} |
| GET C/progress | — | 200 Progress, ver ejemplo. Durante PROCESSING seguir consultando. |
| POST C/uploads | {kind:"PHOTO" o "AUDIO",mime,bytes} | 201 {uploadId,putUrl,contentType,expiresAt} |
| POST C/uploads/{uploadId}/complete | {} tras PUT directo con Content-Type | 202 {jobId} |
| GET C/jobs/{jobId} | — | 200 {state:"PENDING" o "READY" o "FAILED",transcript?:string,retryable?:boolean}. Solo autor. |
| POST C/questions | {text} propio, sin datos del grupo | 200 {question:string o null}. Pregunta opcional. |
| POST C/contributions | {kind:"TEXT" o "AUDIO" o "PHOTO",text,uploadId?,shareOnOpen:boolean} | 201 {id,version:1}. text contiene relato, transcripción revisada o pie. |
| GET C/mine | — | 200 {items:[{id,version,kind,text,shareOnOpen}]} |
| PATCH C/contributions/{cid} | {text,shareOnOpen,version} | 200 {id,version} incrementada, solo dueño antes del cierre |
| DELETE C/contributions/{cid} | — | 204 revocación inmediata del dueño. Limpieza física reintentable. |
| POST C/open | {version} | 202 {status:"PROCESSING",version} solo organizador. DRAFT individual o COLLECTING. |
| GET C/reveal | — | 200 Reveal, solo miembro activo en OPENED o ARCHIVED |
| GET C/sources/{fragmentId} | — | 200 {kind,text,url?,expiresAt?} tras verificar fuente vigente. URL temporal para medios. |
| POST C/connections/{connectionId}/unlink | {} | 204, autor de uno de los fragmentos. Persistir la separación. |

Invitación propuesta en /invite#token=... para evitar el token en logs de ruta. Leer una vez en cliente y limpiar al aceptar. Persistir solo su hash en servidor, con vencimiento, revocación y uso único. El invitado ve condiciones antes de aceptar. Un archivo en cuarentena nunca se sirve. Exigir uploadId del mismo usuario y cápsula, validado y del tipo correcto. El cliente no decide la clave S3. Al retirar, bloquear nuevas firmas, invalidar relaciones, resumen y copias derivadas. Un enlace ya firmado puede vivir hasta su vencimiento si el objeto persiste.

## Interfaces internas y ejemplos

src/mocks/dos-muelles.json incluye progress, analysisInput y reveal. Cada clave es una muestra independiente para pruebas. Nunca devolver el archivo completo por la API ni importar analysisInput en componentes cliente. El visor público usa solo una copia autorizada de reveal y textos de muestra, sin acceso a datos de producción. Los nombres y relatos del ejemplo son ficticios.

- Progress = {id,title,prompt,status,version,submittedCount,memberCount,canOpen}. Las dos últimas cifras son personas, nunca archivos. canOpen se calcula según sesión y estado.
- AnalysisInput = {capsuleId,snapshotVersion,prompt,sources:[{id,version,authorId,author,kind,text,words?:[{text,startSec,endSec}]}],blockedPairs:[{leftId,rightId}]}. Las exclusiones son pares no ordenados de IDs estables de aportes. Solo versiones aprobadas. No enviar nombres reales al modelo si basta una etiqueta.
- Reveal = {id,version,status,mode,episodes,connections}. status OPENED o ARCHIVED. mode AI o MANUAL. Episode = {id,title,fragments:[{id,sourceId,sourceVersion,author,kind,quote,startSec?,endSec?}]}. Connection = {id,episodeId,leftId,rightId,category,rationale}. Aquí leftId y rightId identifican fragmentos del mismo episodio. Solo conexiones activas, con categoría COINCIDENCE, ADDITIONAL_DETAIL o DIFFERENT_VERSIONS. Al separar, resolver y guardar el par de fuentes estables.
- Jhon exporta analyze(input: AnalysisInput): Promise<Reveal> y suggestQuestion(input: {prompt:string,text:string}): Promise<{question:string|null}> en functions/analyze-capsule/src/index.ts. En functions/process-media/src/index.ts exporta processMedia(input: {bucket:string,key:string,kind:"AUDIO"|"PHOTO",mime:string}): Promise<{valid:boolean,transcript?:string,words?:Word[],reason?:string}>. Word corresponde a un elemento de words. La función hace sus propias comprobaciones de tamaño, formato y duración. Las rutas internas se invocan desde el servidor.
- Para Lambda, exponer handler en cada index.ts. Evento discriminado {operation:"ANALYZE"|"QUESTION"|"MEDIA",payload:...} con la entrada anterior, resultado directo de esa operación. Juan empaqueta los handlers y controla el trabajo persistente en servidor. Acordar antes del primer despliegue el camino de devolución para trabajos largos. Para el primer corte, Juan puede ejecutar directamente los adaptadores del servidor con tiempo acotado, persistir el resultado o dejar la vista manual. No mantener promesas sin esperar tras cerrar la petición HTTP.
- Juan valida al persistir que la versión siga vigente, que cada fuente pertenezca a la cápsula, y que el grupo aún pueda verla. Los relatos retirados nunca reaparecen. Si la IA falla, agrupar por autor sin inventar coincidencias. Daniel descarta el estado anterior tras una revocación y vuelve a consultar la vista. Deiver detiene consultas al salir, al ocultar la pestaña o al finalizar un trabajo.
- El archivo src/mocks/dos-muelles.json no contiene audio binario. Un intervalo se prueba con un reproductor simulado. Para el video, Daniel solicita grabaciones nuevas y permisos escritos. Si faltan, el visor muestra el texto y oculta reproducción.

## Prueba de integración

A crea e invita. B acepta, sube un audio, corrige y envía. A ve el contador sin leer B. C, sin membresía, no puede consultar la vista ni pedir un archivo. A abre dos veces con una misma clave y se procesa una sola vez. B separa una conexión y la separación persiste al recargar. B retira su voz y no quedan citas, conexiones, firmas nuevas ni resúmenes derivados de ella. Repetir con IA desactivada y una sola voz. Antes del video, el grupo anota cuántos pudieron identificar un detalle nuevo y localizar su fuente.
