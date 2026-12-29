import "server-only";
import { cookies, headers } from "next/headers";
import { HttpError } from "../http/errors";
import { postAuth } from "./client";
import { userSchema } from "./schemas";

// The three native names accepted by auth-js. Exclude browser token stores and unrelated cookies.
const sessionName = /^(?:__Host-|__Secure-)?amplifygen3\.session_token$/;

export async function sessionCookie() {
  const raw = (await headers()).get("cookie") ?? "";
  const pairs = raw.split(";").map((pair) => pair.trim()).filter((pair) =>
    sessionName.test(pair.split("=", 1)[0]));
  // Preserve the wire encoding and reject ambiguous credentials before Next.js can merge them.
  if (pairs.length !== 1 || !/^[^=]+=.+$/.test(pairs[0]) ||
      (process.env.NODE_ENV === "production" && !pairs[0].startsWith("__"))) {
    throw new HttpError("UNAUTHENTICATED");
  }
  return pairs[0];
}

function parseSessionCookies(headers: Headers) {
  return headers.getSetCookie().flatMap((line) => {
    const [pair, ...attributes] = line.split(";");
    const separator = pair.indexOf("=");
    const name = pair.slice(0, separator).trim();
    if (!sessionName.test(name)) return [];
    const value = decodeURIComponent(pair.slice(separator + 1));
    const attrs = new Map(attributes.map((item) => {
      const [key, value] = item.trim().split("=");
      return [key.toLowerCase(), value];
    }));
    const maxAge = attrs.has("max-age") ? Number(attrs.get("max-age")) : undefined;
    const expiration = attrs.get("expires");
    const expires = expiration ? new Date(expiration) : undefined;
    if ((maxAge !== undefined && (!Number.isSafeInteger(maxAge) || maxAge < 0)) ||
        (expires && !Number.isFinite(expires.getTime()))) {
      throw new HttpError("UNAVAILABLE");
    }
    const secure = attrs.has("secure") || name.startsWith("__") || process.env.NODE_ENV === "production";
    return [{ name, value, maxAge, expires, secure, httpOnly: true, path: "/", sameSite: "lax" as const }];
  });
}

export async function writeSession(headers: Headers, current?: string) {
  const changes = parseSessionCookies(headers);
  const live = changes.filter((item) => item.value && item.maxAge !== 0);
  const active = live[0];
  if (live.length > 1 || (active && process.env.NODE_ENV === "production" &&
      !active.name.startsWith("__"))) {
    throw new HttpError("UNAVAILABLE");
  }
  const removed = changes.find((item) => !item.value && item.maxAge === 0 && item.name === current);
  const change = active ?? removed;
  if (change) (await cookies()).set(change);
  return Boolean(active);
}

export async function authenticate(path: "sign-up/email" | "sign-in/email", input: object) {
  const { data, headers } = await postAuth(path, input);
  // Amplify masks duplicate addresses when verification or a separate sign-in is required.
  if (path === "sign-up/email" && data.token === null) return { user: null };
  const user = userSchema.parse(data.user);
  if (await writeSession(headers)) return { user };
  throw new HttpError("UNAVAILABLE");
}

export async function signOut() {
  const cookie = await sessionCookie();
  const { data, headers } = await postAuth("sign-out", {}, cookie);
  if (data.success !== true) throw new HttpError("UNAVAILABLE");
  const name = cookie.split("=", 1)[0];
  const removal = parseSessionCookies(headers).find((item) => item.name === name && !item.value);
  (await cookies()).set({
    name, path: "/", httpOnly: true, sameSite: "lax",
    secure: name.startsWith("__") || process.env.NODE_ENV === "production",
    ...removal, value: "", maxAge: 0,
  });
}
