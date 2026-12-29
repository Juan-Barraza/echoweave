import { useEffect, useState, useRef } from "react";
import { UploadSchema, type ResponseBody } from "@/contracts/v1";
import { read, request, type attempts, type User } from "../capsules/api";
import { record } from "../media/audio";
import Link from "next/link";

type Item = ResponseBody<"mine">["items"][number];
type Props = {
  base: string;
  user: User;
  run: (action: () => Promise<void>) => Promise<void>;
  busy: boolean;
  send: ReturnType<typeof attempts>;
};
export default function Editor({ base, user, run, busy, send }: Props) {
  const [items, setItems] = useState<Item[]>([]);
  const [text, setText] = useState("");
  const [edit, setEdit] = useState<Item>();
  const [share, setShare] = useState(false);
  const [question, setQuestion] = useState("");
  const [message, setMessage] = useState("");
  const [media, setMedia] = useState<Blob>();
  const [url, setUrl] = useState("");
  const [upload, setUpload] = useState("");
  const [stop, setStop] = useState<() => void>();
  const life = useRef<AbortController | null>(null);
  const kind = media?.type === "audio/wav" ? "AUDIO" : "PHOTO";
  useEffect(() => {
    const controller = new AbortController();
    life.current = controller;
    const key = "echoweave:draft:" + user.id + ":" + base;
    const draft = sessionStorage.getItem(key);
    if (draft) {
      sessionStorage.removeItem(key);
      queueMicrotask(() => setText(draft));
    }
    read("mine", base + "/mine", controller.signal)
      .then((result) => {
        if (!controller.signal.aborted)
          setItems((current) => (current.length ? current : result.items));
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage("No se pudieron recuperar tus aportes.");
      });
    return () => controller.abort();
  }, [base, user.id]);
  useEffect(() => {
    if (!media) return;
    const preview = URL.createObjectURL(media);
    queueMicrotask(() => setUrl(preview));
    return () => URL.revokeObjectURL(preview);
  }, [media]);
  function discard() {
    setMedia(undefined);
    setUrl("");
    setUpload("");
    setMessage("");
  }
  function reset() {
    discard();
    setEdit(undefined);
    setShare(false);
    setText("");
    setQuestion("");
  }
  async function start() {
    setMessage("");
    try {
      const finish = await record((blob) => {
        setStop(undefined);
        if (blob) setMedia(blob);
        else setMessage("No se pudo leer el audio. Intenta otra vez o usa texto.");
      }, life.current!.signal);
      setStop(() => finish);
    } catch {
      setMessage("Micrófono no disponible. Puedes seguir escribiendo.");
    }
  }
  async function prepare() {
    if (!media) return;
    setMessage("Subiendo…");
    const signal = life.current!.signal;
    try {
      const file = await send(
        "upload",
        base + "/uploads",
        UploadSchema.parse({ kind, mime: media.type, bytes: media.size }),
      );
      const put = await fetch(file.putUrl, {
        method: "PUT",
        headers: { "Content-Type": file.contentType },
        body: media,
        credentials: "omit",
        signal,
      });
      if (!put.ok) throw new Error();
      const job = await send(
        "completeUpload",
        base + "/uploads/" + encodeURIComponent(file.uploadId) + "/complete",
        {},
      );
      for (let count = 0; count < 60 && !signal.aborted; count++) {
        const result = await read("job", base + "/jobs/" + encodeURIComponent(job.jobId), signal);
        if (result.state === "FAILED") break;
        if (result.state === "READY") {
          setUpload(file.uploadId);
          if (result.transcript && !text.trim()) setText(result.transcript);
          setMessage(
            kind === "AUDIO" && !result.transcript
              ? "Sin transcripción. Escribe tu versión."
              : "Revisa el texto antes de enviar.",
          );
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      setMessage("Procesamiento fallido. Reintenta o descarta el archivo para enviar texto.");
    } catch (e) {
      setMessage("Subida fallida. Puedes reintentar.");
      throw e;
    }
  }
  async function save() {
    const data = { text, shareOnOpen: share };
    if (edit) {
      const result = await send(
        "editContribution",
        base + "/contributions/" + encodeURIComponent(edit.id),
        { ...data, version: edit.version },
      );
      setItems(items.map((item) => (item.id === edit.id ? { ...edit, ...data, ...result } : item)));
    } else {
      const result = await send(
        "contribute",
        base + "/contributions",
        media ? { ...data, kind, uploadId: upload } : { ...data, kind: "TEXT" },
      );
      setItems([...items, { ...data, ...result, kind: media ? kind : "TEXT" }]);
    }
    reset();
    setMessage("Aporte guardado.");
  }
  return (
    <>
      <h1>Tu recuerdo</h1>
      <Link href={"/" + base + "/waiting"}>Ir a la sala de espera</Link>
      <fieldset disabled={busy}>
        {items.map((item) => (
          <article key={item.id}>
            <p>{item.text}</p>
            <small>{item.shareOnOpen ? "Compartido al abrir" : "Privado"}</small>
            <nav>
              <button
                disabled={!!stop}
                onClick={() => {
                  reset();
                  setEdit(item);
                  setText(item.text);
                  setShare(item.shareOnOpen);
                }}
              >
                Editar
              </button>
              <button
                data-light
                disabled={!!stop}
                onClick={() => {
                  if (confirm("¿Retirar el aporte?"))
                    void run(async () => {
                      await request(
                        base + "/contributions/" + encodeURIComponent(item.id),
                        undefined,
                        undefined,
                        "DELETE",
                      );
                      setItems(items.filter((other) => other.id !== item.id));
                      reset();
                    });
                }}
              >
                Retirar
              </button>
            </nav>
          </article>
        ))}
        {(items.length < 3 || edit) && (
          <section>
            {!edit &&
              (!media ? (
                <>
                  <label>
                    Foto · hasta 5 MB
                    <input
                      disabled={!!stop}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(event) => {
                        const photo = event.target.files?.[0];
                        event.target.value = "";
                        if (!photo) return;
                        if (
                          !UploadSchema.safeParse({
                            kind: "PHOTO",
                            mime: photo.type,
                            bytes: photo.size,
                          }).success
                        ) {
                          setMessage("Elige JPEG, PNG o WebP de hasta 5 MB.");
                          return;
                        }
                        setMessage("");
                        setMedia(photo);
                      }}
                    />
                  </label>
                  {stop ? (
                    <button onClick={stop}>Detener grabación</button>
                  ) : (
                    <button onClick={() => run(start)}>Grabar voz · 60 s</button>
                  )}
                </>
              ) : (
                <>
                  {url &&
                    (kind === "AUDIO" ? (
                      <audio controls src={url} />
                    ) : (
                      <div
                        role="img"
                        aria-label="Vista previa"
                        className="h-60 bg-contain bg-center bg-no-repeat"
                        style={{ backgroundImage: "url(" + url + ")" }}
                      />
                    ))}
                  <nav>
                    {!upload && <button onClick={() => run(prepare)}>Subir o reintentar</button>}
                    <button data-light onClick={discard}>
                      Descartar archivo
                    </button>
                  </nav>
                </>
              ))}
            <label>
              {media ? (kind === "PHOTO" ? "Pie de foto" : "Transcripción revisada") : "Tu relato"}
              <textarea
                rows={6}
                maxLength={4000}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </label>
            {question ? (
              <p>
                {question}{" "}
                <button data-light onClick={() => setQuestion("")}>
                  Omitir
                </button>
              </p>
            ) : (
              <button
                data-light
                disabled={!text.trim()}
                onClick={() =>
                  run(async () =>
                    setQuestion(
                      (await send("question", base + "/questions", { text })).question ??
                        "Sin pregunta adicional.",
                    ),
                  )
                }
              >
                Sugerir una pregunta
              </button>
            )}
            <label>
              <input
                type="checkbox"
                checked={share}
                onChange={(event) => setShare(event.target.checked)}
              />{" "}
              Compartir con los miembros al abrir la cápsula
            </label>
            <nav>
              <button
                disabled={!!stop || !text.trim() || text.length > 4000 || (!!media && !upload)}
                onClick={() => run(save)}
              >
                {edit ? "Guardar cambios" : "Enviar aporte"}
              </button>
              {edit && (
                <button data-light onClick={reset}>
                  Cancelar
                </button>
              )}
            </nav>
          </section>
        )}
      </fieldset>
      <p role="status">{message}</p>
    </>
  );
}
