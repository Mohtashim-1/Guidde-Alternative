# Built from the repo root so the image can include db/migrations:
#   docker build -f web/Dockerfile .        (docker compose does this)
FROM node:22-bookworm-slim AS deps
WORKDIR /app/web
ENV PUPPETEER_SKIP_DOWNLOAD=1
COPY web/package.json web/package-lock.json ./
RUN npm ci

FROM deps AS build
COPY web/ ./
RUN npm run build

FROM node:22-bookworm-slim
# DejaVu: PDF export font with wide Unicode coverage.
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PORT=3100 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1 \
    PDF_FONT_PATH=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf \
    MIGRATIONS_DIR=/app/db/migrations
WORKDIR /app/web
COPY --from=build /app/web/.next/standalone ./
COPY --from=build /app/web/.next/static ./.next/static
# pdfkit loads its built-in font metrics from disk at runtime; ship the whole package.
COPY --from=build /app/web/node_modules/pdfkit ./node_modules/pdfkit
# scripts/migrate.mjs runs outside the bundle (postgres.js has no dependencies).
COPY --from=build /app/web/node_modules/postgres ./node_modules/postgres
COPY web/scripts ./scripts
COPY db/migrations /app/db/migrations
USER node
EXPOSE 3100
CMD ["sh", "-c", "node scripts/migrate.mjs && exec node server.js"]
