module.exports = ({ env }) => ({
  host: env("HOST", "0.0.0.0"),
  port: env.int("PORT", 1337),
  url: env("PUBLIC_URL", "http://localhost:1337"),
  proxy: {
    koa: env.bool("IS_PROXIED", false),
    ipHeader: env("PROXY_IP_HEADER", "X-Forwarded-For"),
    maxIpsCount: env.int("MAX_IPS_COUNT", 1),
  },
  app: {
    keys: env.array("APP_KEYS"),
  },
});
