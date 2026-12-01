FROM node:22-alpine

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
WORKDIR /workspace

RUN corepack enable

COPY package.json pnpm-workspace.yaml ./
COPY apps/cms/package.json apps/cms/package.json
RUN pnpm install --filter @nutremax/cms... --no-frozen-lockfile

COPY apps/cms apps/cms
WORKDIR /workspace/apps/cms

EXPOSE 1337
CMD ["pnpm", "develop"]
