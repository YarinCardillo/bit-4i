# The office as a container: docs/start.md, "On a server". The pages are built here, once; the running image holds only
# the production packages. my-office/ and data/ live in the one volume mounted at /state.
FROM node:24.24.0-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24.24.0-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
COPY --from=build /app/dist dist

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
