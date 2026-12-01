import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

const COOKIE = "nutre_dashboard";
const lifetimeSeconds = 60 * 60 * 8;

function signature(payload: string) {
  const key = process.env.DASHBOARD_SESSION_SECRET;
  if (!key) throw new Error("Falta configurar DASHBOARD_SESSION_SECRET");
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export function verifyCredentials(email: string, password: string) {
  const expectedEmail = process.env.DASHBOARD_EMAIL ?? "";
  const expectedPassword = process.env.DASHBOARD_PASSWORD ?? "";
  if (!expectedEmail || !expectedPassword) return false;
  const safeEqual = (left: string, right: string) => {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  return safeEqual(email.trim().toLowerCase(), expectedEmail.trim().toLowerCase()) && safeEqual(password, expectedPassword);
}

export function isDashboardConfigured() {
  return Boolean(process.env.DASHBOARD_EMAIL?.trim() && process.env.DASHBOARD_PASSWORD && process.env.DASHBOARD_SESSION_SECRET);
}

export function createSession() {
  const expires = Math.floor(Date.now() / 1000) + lifetimeSeconds;
  const payload = `admin:${expires}`;
  return { value: `${payload}.${signature(payload)}`, expires };
}

export async function hasDashboardSession() {
  const token = (await cookies()).get(COOKIE)?.value ?? "";
  const separator = token.lastIndexOf(".");
  if (separator < 0) return false;
  const payload = token.slice(0, separator);
  const supplied = token.slice(separator + 1);
  let expected: string;
  try { expected = signature(payload); } catch { return false; }
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  const [role, rawExpiry] = payload.split(":");
  return role === "admin" && Number(rawExpiry) > Math.floor(Date.now() / 1000);
}

export const dashboardCookieName = COOKIE;
export const dashboardCookieLifetime = lifetimeSeconds;
