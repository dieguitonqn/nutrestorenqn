"use strict";

// Content Manager has access to private attributes. Never return the encrypted
// SMTP credential to the browser, even to an administrator.
module.exports = () => async (ctx, next) => {
  await next();
  let pathname;
  try { pathname = decodeURIComponent(ctx.path); } catch { return; }
  // Only redact document responses, not field definitions/configuration:
  // the password field must remain available in the administration form.
  if (!/^\/content-manager\/single-types\/api::email-setting\.email-setting(?:\/|$)/.test(pathname) || !ctx.body) return;
  const redact = (value) => {
    if (!value || typeof value !== "object") return;
    delete value.smtpPassword;
    delete value.smtpPasswordEncrypted;
    for (const child of Object.values(value)) redact(child);
  };
  redact(ctx.body);
};
