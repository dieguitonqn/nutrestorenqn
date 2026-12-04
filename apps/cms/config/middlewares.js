module.exports = ({ env }) => [
  "strapi::logger",
  "strapi::errors",
  "global::audit",
  "strapi::security",
  {
    name: "strapi::cors",
    config: {
      origin: [env("FRONTEND_URL", "http://localhost:3000")],
      headers: ["Content-Type", "Authorization", "Origin", "Accept"],
      credentials: false,
    },
  },
  "strapi::poweredBy",
  "strapi::query",
  "strapi::body",
  "global::email-secrets",
  "strapi::session",
  "strapi::favicon",
  "strapi::public",
];
