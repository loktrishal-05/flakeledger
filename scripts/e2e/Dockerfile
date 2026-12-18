FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends git bash \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY bin/ bin/
COPY src/ src/
COPY fixture/ fixture/
COPY test/fixtures/mcp-echo.ts test/fixtures/
COPY scripts/completions/ scripts/completions/
COPY scripts/e2e/scenarios.ts scripts/e2e/
USER node
CMD ["node", "scripts/e2e/scenarios.ts"]
