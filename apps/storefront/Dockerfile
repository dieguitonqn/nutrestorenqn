FROM node:22-alpine

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
WORKDIR /workspace

RUN corepack enable

COPY package.json pnpm-workspace.yaml ./
COPY apps/storefront/package.json apps/storefront/package.json
RUN pnpm install --filter @nutremax/storefront... --no-frozen-lockfile

COPY apps/storefront apps/storefront
WORKDIR /workspace/apps/storefront

EXPOSE 3000
CMD ["pnpm", "dev"]
