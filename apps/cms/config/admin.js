module.exports = ({ env }) => ({
  auth: {
    secret: env("ADMIN_JWT_SECRET"),
    sessions: {
      accessTokenLifespan: 1800,
      maxRefreshTokenLifespan: 604800,
      idleRefreshTokenLifespan: 86400,
      maxSessionLifespan: 604800,
      idleSessionLifespan: 3600,
    },
    cookie: {
      sameSite: "lax",
    },
  },
  apiToken: {
    salt: env("API_TOKEN_SALT"),
    secrets: {
      encryptionKey: env("ENCRYPTION_KEY"),
    },
  },
  transfer: {
    token: {
      salt: env("TRANSFER_TOKEN_SALT"),
    },
  },
  rateLimit: {
    enabled: true,
    interval: { min: 5 },
    max: 5,
  },
  ai: { enabled: false },
});
