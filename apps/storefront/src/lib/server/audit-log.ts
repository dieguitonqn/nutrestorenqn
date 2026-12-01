import "server-only";
import { appendFileSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const MAX_FILE_BYTES = 20 * 1024 * 1024;

type AuditEvent = Record<string, unknown> & {
  level?: "info" | "warn" | "error";
  event: string;
};

export function writeAuditLog(event: AuditEvent) {
  const now = new Date();
  const directory = process.env.LOG_DIR || path.join(process.cwd(), "logs");
  const date = now.toISOString().slice(0, 10);
  try {
    mkdirSync(directory, { recursive: true, mode: 0o750 });
    let sequence = 0;
    let filename = path.join(directory, `storefront-audit-${date}.jsonl`);
    while (true) {
      try {
        if (statSync(filename).size < MAX_FILE_BYTES) break;
        sequence += 1;
        filename = path.join(directory, `storefront-audit-${date}-${sequence}.jsonl`);
      } catch {
        break;
      }
    }
    appendFileSync(filename, `${JSON.stringify({ timestamp: now.toISOString(), service: "storefront", ...event })}\n`, { mode: 0o640 });
  } catch (error) {
    console.error(JSON.stringify({ timestamp: now.toISOString(), service: "storefront", event: "audit_log_write_failed", error: error instanceof Error ? error.message : "unknown" }));
  }
}

type AsyncRoute = (...args: never[]) => Promise<Response>;

export function withApiAudit<T extends AsyncRoute>(handler: T, route: string): T {
  const wrapped = async (...args: Parameters<T>) => {
    const startedAt = Date.now();
    const request = (args as unknown[]).find((arg): arg is Request => arg instanceof Request);
    const activeRequest = request ?? new Request(`http://localhost${route}`);
    const requestId = activeRequest.headers.get("x-request-id") || randomUUID();
    let status = 500;
    let level: AuditEvent["level"] = "info";
    try {
      const response = await handler(...args);
      status = response.status;
      level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
      return response;
    } catch (error) {
      level = "error";
      throw error;
    } finally {
      const url = new URL(activeRequest.url);
      writeAuditLog({
        event: "http_request",
        level,
        requestId,
        method: activeRequest.method,
        route,
        path: url.pathname,
        status,
        durationMs: Date.now() - startedAt,
        actor: route.startsWith("/api/admin/") && status < 400 ? process.env.DASHBOARD_EMAIL || "dashboard-owner" : undefined,
        clientIp: activeRequest.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || activeRequest.headers.get("x-real-ip") || undefined,
      });
    }
  };
  return wrapped as T;
}
