# --- deps: install node_modules (with build tools for native addons like @discordjs/opus) ---
FROM oven/bun:1-debian AS deps
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ libopus-dev \
    && rm -rf /var/lib/apt/lists/*

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# --- piper: local text-to-speech for /say, with its Turkish voice ---
# Versions and checksums are pinned: the build fails if a download ever changes.
FROM oven/bun:1-debian AS piper
ADD --checksum=sha256:a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992 \
    https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz /tmp/piper.tar.gz
RUN tar -xzf /tmp/piper.tar.gz -C /opt
# dfki voice, CC BY-NC-SA 4.0 (non-commercial): https://github.com/marytts/dfki-ot-data
ADD --checksum=sha256:2844717f524ab965d3fe86e60562cbb601d3e456836efcc2196cc3a14112a8fb \
    https://huggingface.co/rhasspy/piper-voices/resolve/3aa81dc90fa03bbac332095ba85e1f705d495d13/tr/tr_TR/dfki/medium/tr_TR-dfki-medium.onnx /opt/piper/voice.onnx
ADD --checksum=sha256:13ebd7810f1b61b5027583cf3131a0a233b6ea81c38f2200ebc4ff41c3cca039 \
    https://huggingface.co/rhasspy/piper-voices/resolve/3aa81dc90fa03bbac332095ba85e1f705d495d13/tr/tr_TR/dfki/medium/tr_TR-dfki-medium.onnx.json /opt/piper/voice.onnx.json
RUN chmod -R a+rX /opt/piper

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

COPY --from=piper /opt/piper /opt/piper
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src

# Saved state (join sounds). docker-compose mounts a named volume here; creating
# it in the image first makes the volume start out owned by the bun user.
RUN mkdir -p /app/data && chown bun:bun /app/data

ENV NODE_ENV=production \
    PIPER_DIR=/opt/piper \
    YTDLP_JS_RUNTIMES=bun \
    YTDLP_AUTO_UPDATE=true

USER bun
CMD ["bun", "run", "src/index.ts"]
