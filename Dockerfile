# The office as a container: docs/start.md, "On a server". The pages are built here, once; the running image holds only
# the production packages. my-office/ and data/ live in the one volume mounted at /state.
FROM node:24.24.0-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24.24.0-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
WORKDIR /app
# --chmod: a clone made under a strict umask holds files that the user of the image could not read.
COPY --chmod=u=rwX,go=rX package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chmod=u=rwX,go=rX . .
COPY --chmod=u=rwX,go=rX --from=build /app/dist dist
# scripts/bit4i.mjs with its address and token, so that the token never leaves the container.
COPY --chmod=755 <<'EOF' /usr/local/bin/bit4i
#!/bin/sh
BIT4I_URL=http://127.0.0.1:8081 BIT4I_ADMIN_TOKEN="$(cat /state/data/admin-token)" exec node /app/scripts/bit4i.mjs "$@"
EOF

# The admin listener is bound to every address of the container so that a published port can reach it; compose.yaml
# publishes it on the loopback of the host only. Never publish it anywhere else.
ENV NODE_ENV=production BIT4I_STATE=/state BIT4I_HOST=0.0.0.0 BIT4I_ADMIN_HOST=0.0.0.0 BIT4I_LOG_IS_KEPT=1
RUN install -d -o node -g node /state
USER node
WORKDIR /state
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.BIT4I_PORT ?? 8080) + '/version.json').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "/app/scripts/start.mjs"]
