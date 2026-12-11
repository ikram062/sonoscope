# Server + Python stems in one container (the server spawns the Python tools).
FROM python:3.12-slim-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates libsndfile1 \
 && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && rm -rf /var/lib/apt/lists/*

RUN useradd -m -u 1000 user
ENV HOME=/home/user PORT=3000 STEMS_PYTHON=/app/stems/.venv/bin/python
WORKDIR /app
RUN chown user:user /app
USER user
RUN mkdir -p $HOME/.cache

# Python first (slow, rarely changes). CPU-only torch: the default Linux wheel pulls ~3 GB of CUDA.
COPY --chown=user stems/requirements.txt stems/requirements.txt
RUN python -m venv stems/.venv \
 && stems/.venv/bin/pip install --no-cache-dir torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cpu \
 && stems/.venv/bin/pip install --no-cache-dir -r stems/requirements.txt

COPY --chown=user server/package*.json server/
RUN cd server && npm ci

COPY --chown=user stems stems
COPY --chown=user server server
# The Prisma config reads DATABASE_URL even to generate the client, so give it a dummy one at build time.
RUN cd server && DATABASE_URL=postgresql://build:build@localhost/build npx prisma generate --config prisma7.config.ts

EXPOSE 3000
WORKDIR /app/server
# Apply any new migrations, then start. Safe to repeat: already-applied ones are skipped.
CMD ["sh", "-c", "npx prisma migrate deploy --config prisma7.config.ts && npx tsx src/server.ts"]
