# Optional container image for the Shepherd relay. Mount the config at
# /config/config.json (listen.host must be 0.0.0.0 inside the container).
FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
# Pure JS: ws's native peers are never installed and no install scripts run.
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY src ./src
COPY LICENSE NOTICE ./
USER node
EXPOSE 7440
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:7440/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "--no-warnings", "src/main.ts", "--config", "/config/config.json"]
