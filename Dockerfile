FROM node:24-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci
COPY server/ ./
RUN DATABASE_URL=postgresql://build:build@localhost:5432/sonoscope \
    ./node_modules/.bin/prisma generate --config prisma7.config.ts

WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgomp1 openssl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 sonoscope

WORKDIR /app/stems
RUN pip install --no-cache-dir --timeout 60 --index-url https://download.pytorch.org/whl/cpu \
    torch==2.5.1 torchaudio==2.5.1
COPY stems/requirements.txt ./
RUN pip install --no-cache-dir --timeout 60 -r requirements.txt

# The audio shutdown test uses pgrep to check for orphaned workers.
RUN apt-get update && apt-get install -y --no-install-recommends procps \
    && rm -rf /var/lib/apt/lists/*

COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /app/server /app/server
COPY --from=build /app/web/dist /app/web/dist
COPY stems/ /app/stems/

ENV NODE_ENV=production \
    STEMS_PYTHON=/usr/local/bin/python \
    SONOSCOPE_WEB_DIST=/app/web/dist
WORKDIR /app/server
USER sonoscope
EXPOSE 3000
CMD ["./node_modules/.bin/tsx", "src/server.ts"]
