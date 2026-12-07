# --- deps: install node_modules (with build tools for native addons like @discordjs/opus) ---
FROM oven/bun:1-debian AS deps
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ libopus-dev \
    && rm -rf /var/lib/apt/lists/*

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# --- runtime ---
FROM oven/bun:1-debian
WORKDIR /app

# ffmpeg + opus for audio
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg libopus0 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# yt-dlp from the official release (distro packages lag behind YouTube changes),
# checksum-verified. It lives in a directory the bun user owns so the bot can
# self-update it (`yt-dlp -U`) at startup and daily: YouTube changes break old
# yt-dlp builds within weeks.
ADD https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux /opt/yt-dlp/yt-dlp_linux
ADD https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS /opt/yt-dlp/SHA2-256SUMS
RUN cd /opt/yt-dlp \
    && grep ' yt-dlp_linux$' SHA2-256SUMS | sha256sum -c - \
    && rm SHA2-256SUMS \
    && mv yt-dlp_linux yt-dlp \
    && chmod a+rx yt-dlp \
    && chown -R bun:bun /opt/yt-dlp
ENV PATH="/opt/yt-dlp:${PATH}"

COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src

# Saved state (join sounds). docker-compose mounts a named volume here; creating
# it in the image first makes the volume start out owned by the bun user.
RUN mkdir -p /app/data && chown bun:bun /app/data

ENV NODE_ENV=production \
    YTDLP_JS_RUNTIMES=bun \
    YTDLP_AUTO_UPDATE=true

USER bun
CMD ["bun", "run", "src/index.ts"]
