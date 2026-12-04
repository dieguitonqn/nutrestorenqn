"use strict";

const { createCipheriv, createDecipheriv, createHash, randomBytes } = require("node:crypto");
const { errors } = require("@strapi/utils");
const UID = "api::email-setting.email-setting";

function encryptionKey() {
  const secret = process.env.EMAIL_SETTINGS_ENCRYPTION_KEY;
  if (!secret || secret.length < 32 || secret.startsWith("CHANGE_ME")) {
    throw new errors.ValidationError("Configurá EMAIL_SETTINGS_ENCRYPTION_KEY con un secreto estable de al menos 32 caracteres en el servidor");
  }
  return createHash("sha256").update(secret).digest();
}
function encryptPassword(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), encrypted.toString("base64")].join(":");
}
function decryptPassword(value) {
  if (!value) return "";
  const [version, iv, tag, content] = value.split(":");
  if (version !== "v1" || !content) throw new errors.ValidationError("La contraseña SMTP guardada no es válida");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(content, "base64")), decipher.final()]).toString("utf8");
}
function registerEmailSettings(strapi) {
  strapi.documents.use(async (context, next) => {
    if (context.uid !== UID || !["create", "update"].includes(context.action)) return next();
    const data = context.params.data ?? {};
    // Consume the input-only password before Strapi's irreversible password hashing.
    // Only our authenticated document write may create the encrypted storage value.
    delete data.smtpPasswordEncrypted;
    if (typeof data.smtpPassword === "string" && data.smtpPassword.length) {
      data.smtpPasswordEncrypted = encryptPassword(data.smtpPassword);
    }
    delete data.smtpPassword;
    const previous = context.action === "update" ? await strapi.documents(UID).findFirst({}) : null;
    const config = { ...previous, ...data };
    if (config.enabled) {
      if (!config.smtpHost?.trim() || !config.senderEmail || !config.notificationEmail) {
        throw new errors.ValidationError("Completá servidor SMTP, remitente y destinatario antes de activar los avisos");
      }
      if (config.smtpUser && !config.smtpPasswordEncrypted) throw new errors.ValidationError("Cargá la contraseña del correo");
      if (config.security === "none" && process.env.NODE_ENV === "production") {
        throw new errors.ValidationError("Usá STARTTLS o SSL/TLS para el correo profesional en producción");
      }
    }
    return next();
  });
}
module.exports = { UID, encryptPassword, decryptPassword, registerEmailSettings };
