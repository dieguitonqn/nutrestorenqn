"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const MAX_PROOF_BYTES = 5 * 1024 * 1024;
const directory = () => path.join(process.cwd(), "private", "payment-proofs");
const digest = (buffer) => createHash("sha256").update(buffer).digest("hex");

async function preparePaymentProof(order, file, actor) {
  if (!file || Array.isArray(file) || !file.filepath) throw new Error("Seleccioná un comprobante bancario en PDF");
  const filename = path.basename(String(file.originalFilename || "comprobante.pdf").replaceAll("\\", "/")).replace(/[\u0000-\u001f\u007f]/g, "").slice(-180);
  if (!/\.pdf$/i.test(filename) || !["application/pdf", "application/octet-stream"].includes(file.mimetype)) throw new Error("El comprobante debe ser un archivo PDF");
  const stat = await fs.stat(file.filepath);
  if (!stat.isFile() || stat.size > MAX_PROOF_BYTES) throw new Error("El PDF debe pesar como máximo 5 MB");
  const buffer = await fs.readFile(file.filepath);
  if (buffer.length > MAX_PROOF_BYTES || !/^%PDF-\d\.\d/.test(buffer.subarray(0, 8).toString("ascii")) || !buffer.subarray(-1024).includes(Buffer.from("%%EOF"))) {
    throw new Error("El archivo no tiene un formato PDF válido");
  }
  const sha256 = digest(buffer);
  const proofs = order.paymentProofs || [];
  const duplicate = proofs.find((proof) => proof.sha256 === sha256);
  if (duplicate) return { proof: duplicate, duplicate: true };
  if (proofs.length >= 20) throw new Error("El pedido ya tiene 20 comprobantes adjuntos");
  const proof = {
    id: randomUUID(), filename, size: buffer.length, mimeType: "application/pdf", sha256,
    uploadedAt: new Date().toISOString(), uploadedBy: actor || "dashboard-owner", source: "whatsapp",
    orderCode: order.orderCode, orderStatus: order.status,
    confirmationNumber: order.confirmationNumber || null, totalAtUpload: order.total,
  };
  await fs.mkdir(directory(), { recursive: true, mode: 0o700 });
  const filepath = path.join(directory(), `${proof.id}.pdf`);
  try {
    await fs.writeFile(filepath, buffer, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") await fs.rm(filepath, { force: true }).catch(() => {});
    throw error;
  }
  return { proof, filepath, duplicate: false };
}

async function readPaymentProof(order, id) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const proof = (order.paymentProofs || []).find((entry) => entry.id === id);
  if (!proof) return null;
  const buffer = await fs.readFile(path.join(directory(), `${id}.pdf`));
  if (digest(buffer) !== proof.sha256) throw new Error("La integridad del comprobante no coincide con el archivo registrado");
  return { proof, buffer };
}

module.exports = { preparePaymentProof, readPaymentProof, MAX_PROOF_BYTES };
