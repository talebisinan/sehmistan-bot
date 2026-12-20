/**
 * Reads and validates the environment once at startup. Missing required
 * values stop the process with a clear message instead of failing later with
 * a confusing Discord error (or silently registering no commands).
 */
function loadConfig() {
  const token = process.env.DISCORD_TOKEN?.trim() ?? "";
  const clientId = process.env.CLIENT_ID?.trim() ?? "";
  const guildIds = (process.env.GUILD_IDS ?? process.env.GUILD_ID ?? "")
    .split(",")
    .map((guildId) => guildId.trim())
    .filter(Boolean);

  const missing = [
    !token && "DISCORD_TOKEN",
    !clientId && "CLIENT_ID",
    guildIds.length === 0 && "GUILD_IDS (e.g. GUILD_IDS=server_id_1,server_id_2)",
  ].filter(Boolean);

  if (missing.length > 0) {
    console.error(
      `❌ Missing required environment variable(s): ${missing.join(", ")}. See .env.example.`,
    );
    process.exit(1);
  }

  // Join sounds and other saved state. /app/data in Docker (a named volume).
  const dataDir = process.env.DATA_DIR?.trim() || "./data";

  // Speech engine for /say: a folder with Piper and voice.onnx (set in the Docker image).
  const piperDir = process.env.PIPER_DIR?.trim() || null;

  // VOICEVOX engine for the anime girl voice in /say (its own container in docker-compose.yml).
  const voicevoxUrl = process.env.VOICEVOX_URL?.trim().replace(/\/+$/, "") || null;

  // Leyla, the reporter of /haber (her own container in docker-compose.yml).
  const leylaUrl = process.env.LEYLA_URL?.trim().replace(/\/+$/, "") || null;

  return { token, clientId, guildIds, dataDir, piperDir, voicevoxUrl, leylaUrl };
}

export const config = loadConfig();
export type Config = typeof config;
