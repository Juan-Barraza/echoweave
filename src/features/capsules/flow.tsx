"use client";
import Link from "next/link";
import { useState, useEffect, useRef, useCallback } from "react";
import { attempts, Failure, identity, read, request, type User } from "./api";
import type { Progress, ResponseBody } from "@/contracts/v1";
import Editor from "../contributions/editor";
import styles from "@/components/ui/capture.module.css";

type Screen = "home" | "invite" | "new" | "waiting" | "contribute";
export function Flow({
  screen,
  id = "",
  sample,
}: {
  screen: Screen;
  id?: string;
  sample?: string;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [access, setAccess] = useState(false);
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState("");
  const [send] = useState(attempts);
  const [items, setItems] = useState<ResponseBody<"listCapsules">["items"]>([]);
  const token = useRef("");
  const [link, setLink] = useState("");
  const [progress, setProgress] = useState<Progress>();
  const [pollError, setPollError] = useState("");
  const [opening, setOpening] = useState(false);
  const base = "capsules/" + encodeURIComponent(id);
  const [draft, setDraft] = useState({ title: "", prompt: "", text: "" });
  const run = useCallback(async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      if (e instanceof Failure && e.status === 401) {
        setUser(null);
        setAccess(true);
      }
      setError(
        e instanceof Failure
          ? e.message
          : "No se pudo completar. Revisa la conexión e inténtalo de nuevo.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (screen === "invite" && location.hash) {
      token.current = new URLSearchParams(location.hash.slice(1)).get("token") ?? "";
      history.replaceState(null, "", location.pathname);
    }
    let active = true;
    request("auth/session")
      .then((r) => r.json())
      .then((data) => {
        if (active) setUser(identity.parse(data).user);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [screen]);
  useEffect(() => {
    if (!user || screen !== "home") return;
    const controller = new AbortController();
    read("listCapsules", "capsules", controller.signal)
      .then((data) => setItems(data.items))
      .catch(() => {
        if (!controller.signal.aborted) setError("No se pudieron cargar tus cápsulas.");
      });
    return () => controller.abort();
  }, [user, screen]);
  useEffect(() => {
    if (screen !== "waiting" || !user) return;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController;
    async function poll() {
      clearTimeout(timer);
      controller?.abort();
      if (document.hidden) return;
      controller = new AbortController();
      const { signal } = controller;
      try {
        const value = await read("progress", base + "/progress", signal);
        if (signal.aborted) return;
        if (value.id !== id) throw new Error();
        if (["OPENED", "ARCHIVED"].includes(value.status)) {
          location.replace("/" + base + "/reveal");
          return;
        }
        setProgress(value);
        setPollError("");
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof Failure && e.status === 401) {
          setUser(null);
          setAccess(true);
          return;
        }
        setPollError("Sin actualización. Reintentando…");
      }
      timer = setTimeout(poll, 5000);
    }
    void poll();
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearTimeout(timer);
      controller?.abort();
      document.removeEventListener("visibilitychange", poll);
    };
  }, [screen, base, id, user]);
  const login = !user && (access || !["home", "new"].includes(screen));
  return (
    <main className={styles.shell}>
      <header>
        <Link href="/">EchoWeave</Link>
        {user ? (
          <button
            data-light
            disabled={busy}
            onClick={() =>
              run(async () => {
                await request("auth/logout", undefined, undefined, "POST");
                for (const key of Object.keys(sessionStorage)) {
                  if (key.startsWith("echoweave:draft:")) sessionStorage.removeItem(key);
                }
                location.replace("/");
              })
            }
          >
            Cerrar sesión
          </button>
        ) : (
          !login && (
            <button data-light onClick={() => setAccess(true)}>
              Iniciar sesión
            </button>
          )
        )}
      </header>
      {login && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const body = Object.fromEntries(new FormData(event.currentTarget));
            void run(async () => {
              const result = identity.parse(
                await (await request(register ? "auth/register" : "auth/login", body)).json(),
              );
              if (!result.user) {
                setRegister(false);
                setError("Revisa tu correo e inicia sesión.");
                return;
              }
              setUser(result.user);
              setAccess(false);
            });
          }}
        >
          <h2>{register ? "Crear cuenta" : "Iniciar sesión"}</h2>
          {register && (
            <label>
              Nombre
              <input name="name" required />
            </label>
          )}
          <label>
            Correo
            <input type="email" name="email" required />
          </label>
          <label>
            Contraseña
            <input type="password" name="password" minLength={register ? 8 : 1} required />
          </label>
          <nav>
            <button disabled={busy}>{register ? "Registrarme" : "Entrar"}</button>
            <button data-light type="button" onClick={() => setRegister(!register)}>
              {register ? "Ya tengo cuenta" : "Crear cuenta"}
            </button>
          </nav>
        </form>
      )}
      {screen === "home" && (
        <>
          <div className={styles.hero}>
            <h1>EchoWeave</h1>
            <p>
              Un recuerdo, muchas voces. Guarda tu versión de un momento e invita a quienes lo
              vivieron contigo.
            </p>
            <nav>
              <Link href="/capsules/new">Crear un recuerdo</Link>
              <Link href="/demo">Explorar demo</Link>
            </nav>
            {sample && <small>Muestra local · {sample}</small>}
          </div>
          {user && (
            <>
              <h2>Mis cápsulas</h2>
              {items.map((item) => (
                <article key={item.id}>
                  <Link href={"/capsules/" + encodeURIComponent(item.id) + "/waiting"}>
                    {item.title}
                  </Link>
                </article>
              ))}
            </>
          )}
        </>
      )}
      {screen === "new" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!user) {
              setAccess(true);
              window.scrollTo(0, 0);
              return;
            }
            void run(async () => {
              const result = await send("createCapsule", "capsules", {
                title: draft.title,
                prompt: draft.prompt,
              });
              const path = "capsules/" + encodeURIComponent(result.id);
              if (draft.text)
                sessionStorage.setItem("echoweave:draft:" + user.id + ":" + path, draft.text);
              location.replace("/" + path + "/contribute");
            });
          }}
        >
          <h1>Nueva cápsula</h1>
          <fieldset disabled={busy}>
            <label>
              Título
              <input
                required
                pattern=".*\S.*"
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            <label>
              Pregunta para el grupo
              <input
                required
                placeholder="¿Qué recuerdas de ese día?"
                value={draft.prompt}
                onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
              />
            </label>
            <label>
              Tu borrador (opcional)
              <textarea
                rows={5}
                maxLength={4000}
                value={draft.text}
                onChange={(e) => setDraft({ ...draft, text: e.target.value })}
              />
            </label>
            <p>Guardar crea la cápsula. Podrás revisar tu aporte antes de enviarlo.</p>
            <button>Guardar en la nube</button>
          </fieldset>
        </form>
      )}
      {screen === "invite" && (
        <section>
          <h1>Te han invitado</h1>
          <p>
            Al aceptar, tu nombre será visible para el grupo. Solo los miembros de la cápsula podrán
            leer lo que autorices al abrirla.
          </p>
          <button
            disabled={!user || busy}
            onClick={() =>
              run(async () => {
                if (!token.current) throw new Failure(410);
                try {
                  const result = await send("acceptInvite", "invites/accept", {
                    token: token.current,
                  });
                  location.replace(
                    "/capsules/" + encodeURIComponent(result.capsuleId) + "/contribute",
                  );
                } catch (e) {
                  if (e instanceof Failure && [400, 403, 404, 409, 410].includes(e.status))
                    throw new Failure(410);
                  throw e;
                }
              })
            }
          >
            Aceptar invitación
          </button>
        </section>
      )}
      {user && screen === "contribute" && (
        <Editor key={user.id + base} base={base} user={user} run={run} busy={busy} send={send} />
      )}
      {user && screen === "waiting" && (
        <>
          <h1>Sala de espera</h1>
          <p role="status">{pollError || (!progress ? "Consultando…" : "")}</p>
          {progress && (
            <section>
              <h2>{progress.title}</h2>
              <p>{progress.prompt}</p>
              <progress value={progress.submittedCount} max={progress.memberCount} />
              <p>
                {progress.submittedCount} de {progress.memberCount} personas han aportado
              </p>
              {opening || progress.status === "PROCESSING" ? (
                <p>Preparando la revelación…</p>
              ) : (
                <>
                  <nav>
                    <Link href={"/" + base + "/contribute"}>Mis aportes</Link>
                    {progress.memberCount < 6 && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          run(async () =>
                            setLink(
                              (
                                await send("createInvite", base + "/invites", {
                                  expiresInHours: 24,
                                })
                              ).inviteUrl,
                            ),
                          )
                        }
                      >
                        Invitar
                      </button>
                    )}
                  </nav>
                  {link && (
                    <label>
                      Enlace de un solo uso · 24 horas
                      <input readOnly value={link} onFocus={(e) => e.target.select()} />
                    </label>
                  )}
                  {progress.canOpen && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        if (confirm("¿Abrir la cápsula y cerrar los aportes?"))
                          void run(async () => {
                            await send("open", base + "/open", { version: progress.version });
                            setOpening(true);
                          });
                      }}
                    >
                      Abrir cápsula
                    </button>
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
