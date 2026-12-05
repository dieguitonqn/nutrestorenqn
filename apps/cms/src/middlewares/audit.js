"use strict";

const { appendFileSync, mkdirSync, statSync } = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const MAX_FILE_BYTES = 20 * 1024 * 1024;

function writeLog(event) {
  const now = new Date();
  const directory = process.env.LOG_DIR || path.join(process.cwd(), "logs");
  const date = now.toISOString().slice(0, 10);
  try {
    mkdirSync(directory, { recursive: true, mode: 0o750 });
    let sequence = 0;
    let filename = path.join(directory, `cms-audit-${date}.jsonl`);
    while (true) {
      try {
        if (statSync(filename).size < MAX_FILE_BYTES) break;
        sequence += 1;
        filename = path.join(directory, `cms-audit-${date}-${sequence}.jsonl`);
      } catch {
        break;
      }
    }
    appendFileSync(filename, `${JSON.stringify({ timestamp: now.toISOString(), service: "cms", ...event })}\n`, { mode: 0o640 });
  } catch (error) {
    console.error(JSON.stringify({ timestamp: now.toISOString(), service: "cms", event: "audit_log_write_failed", error: error.message }));
  }
}

module.exports = (config, { strapi }) => async (ctx, next) => {
  const startedAt = Date.now();
  const requestId = ctx.get("x-request-id") || randomUUID();
  ctx.state.auditRequestId = requestId;
  const details = () => {
    const body = ctx.request.body && typeof ctx.request.body === "object" ? ctx.request.body : {};
    const data = body.data && typeof body.data === "object" ? body.data : body;
    const proofRequest = /\/internal\/orders\/[^/]+\/payment-proofs(?:\/[^/]+)?$/.test(ctx.path);
    const action = proofRequest ? (ctx.method === "POST" ? "payment_proof_uploaded" : "payment_proof_downloaded") : typeof body.nextStatus === "string"
      ? `order_status_${body.nextStatus}`
      : Object.hasOwn(body, "internalNotes") || Object.hasOwn(body, "agreedDate")
        ? "order_details_updated"
        : ctx.path.startsWith("/content-manager/") && ["POST", "PUT", "PATCH", "DELETE"].includes(ctx.method)
          ? `content_${ctx.method.toLowerCase()}`
          : undefined;
    const sensitiveFields = ["password", "token", "customerName", "customerPhone", "deliveryAddress", "reason", "internalNotes"];
    return {
      action,
      actor: ctx.state.businessActor,
      proofId: ctx.params?.proofId || ctx.state.paymentProofId,
      duplicateProof: ctx.state.duplicateProof,
      targetId: ctx.params?.documentId || ctx.params?.id || ctx.params?.orderCode || undefined,
      targetType: ctx.path.match(/\/content-manager\/(?:collection-types|single-types)\/([^/]+)/)?.[1],
      changedFields: Object.keys(data).filter((key) => !sensitiveFields.includes(key)),
    };
  };
  try {
    await next();
  } catch (error) {
    writeLog({ event: "http_request", level: "error", requestId, method: ctx.method, path: ctx.path, status: error.status || 500, durationMs: Date.now() - startedAt, actorId: ctx.state.user?.id || null, clientIp: ctx.request.ip, ...details(), errorType: error.name || "Error" });
    throw error;
  }
  ctx.set("X-Request-ID", requestId);
  const status = ctx.status;
  writeLog({ event: "http_request", level: status >= 500 ? "error" : status >= 400 ? "warn" : "info", requestId, method: ctx.method, path: ctx.path, status, durationMs: Date.now() - startedAt, actorId: ctx.state.user?.id || null, clientIp: ctx.request.ip, ...details() });
};
