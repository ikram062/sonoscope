# Server + Python stems in one container (the server spawns the Python tools).
# Built for a Hugging Face Docker Space (port 7860, runs as user 1000); works on any Docker host.
FROM python:3.12-slim-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates libsndfile1 \
 && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && rm -rf /var/lib/apt/lists/*

RUN useradd -m -u 1000 user
ENV HOME=/home/user PORT=7860 STEMS_PYTHON=/app/stems/.venv/bin/python
WORKDIR /app
RUN chown user:user /app
USER user

# Python first (slow, rarely changes). CPU-only torch: the default Linux wheel pulls ~3 GB of CUDA.
COPY --chown=user stems/requirements.txt stems/requirements.txt
RUN python -m venv stems/.venv \
 && stems/.venv/bin/pip install --no-cache-dir torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cpu \
 && stems/.venv/bin/pip install --no-cache-dir -r stems/requirements.txt

COPY --chown=user server/package*.json server/
RUN cd server && npm ci

COPY --chown=user stems stems
COPY --chown=user server server
RUN cd server && npx prisma generate --config prisma7.config.ts

EXPOSE 7860
WORKDIR /app/server
CMD ["npx", "tsx", "src/server.ts"]
