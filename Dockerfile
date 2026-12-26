# One image for the server, the worker and the commands of the administrator. Node runs the TypeScript as it is, so
# nothing is compiled: only the widget and the panel, which go to the browser, are built.
#
# Behind a proxy with its own certificate: docker build --secret id=ca,src=company-ca.crt .

FROM node:26-bookworm-slim AS base
WORKDIR /app

# Only the manifests, so that the dependencies are installed again only when they change.
FROM base AS manifests
COPY . /all
RUN cd /all && mkdir /manifests && find . \( -name package.json -o -name package-lock.json \) -exec cp --parents {} /manifests \;

FROM base AS build
COPY --from=manifests /manifests ./
RUN --mount=type=secret,id=ca NODE_EXTRA_CA_CERTS=/run/secrets/ca npm ci --no-audit --no-fund
COPY . .
RUN npm run build:widget && npm run build:panel

FROM base AS dependencies
COPY --from=manifests /manifests ./
RUN --mount=type=secret,id=ca NODE_EXTRA_CA_CERTS=/run/secrets/ca npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM base AS app
ENV NODE_ENV=production PORT=3000 HEALTH_PORT=3000
# Owned by root and only read: the program cannot change its own code.
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY packages ./packages
COPY agents ./agents
COPY apps ./apps
COPY scenarios ./scenarios
# What `new` starts the folder of a business from.
COPY examples/phones/businesses ./examples/phones/businesses
COPY --from=build /app/apps/widget/dist ./apps/widget/dist
COPY --from=build /app/apps/panel/dist ./apps/panel/dist
USER node
EXPOSE 3000
# A worker answers on HEALTH_PORT, the server on PORT.
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "const e = process.env; fetch(`http://127.0.0.1:${e.ROLE === 'worker' ? e.HEALTH_PORT : e.PORT}/ready`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Not through npm: the signal to stop must reach the program.
CMD ["node", "apps/server/src/main.ts"]
