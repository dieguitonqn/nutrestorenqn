import "server-only";

const base = process.env.STRAPI_URL;
const secret = process.env.ORDERS_INTERNAL_SECRET;

export async function strapiInternal(path: string, init?: RequestInit) {
  if (!base || !secret) throw new Error("La conexión privada con el CMS no está configurada");
  const headers = new Headers(init?.headers);
  if (!(init?.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  headers.set("x-store-service-secret", secret);
  return fetch(new URL(path, base), {
    ...init,
    cache: "no-store",
    headers,
  });
}

export async function verifyTurnstile(token: string, remoteIp?: string) {
  const secretKey = process.env.TURNSTILE_SECRET_KEY;
  if (!secretKey || !token) return false;
  const body = new URLSearchParams({ secret: secretKey, response: token });
  if (remoteIp) body.set("remoteip", remoteIp);
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const result = (await response.json()) as { success?: boolean; hostname?: string };
    if (!result.success) return false;
    const allowed = process.env.TURNSTILE_ALLOWED_HOSTNAMES?.split(",").map((host) => host.trim()).filter(Boolean);
    return !allowed?.length || allowed.includes(result.hostname ?? "");
  } catch {
    return false;
  }
}
