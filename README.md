# sehmistan-bot

A Discord music and voice utility bot powered by `discord.js`, `yt-dlp`, `ffmpeg`, and Bun.

## Features

- Play YouTube songs and playlists
- Search YouTube with a dropdown picker
- Queue, skip, stop, seek, and radio-style queue expansion
- A live `/np` panel with playback buttons, and 16 over-the-top audio filters (missile test, anime girl, bass boost, earthquake, nightcore, chipmunk, demon, 8D, drunk, underwater…)
- Join sounds: everyone can pick a short YouTube clip the bot plays when they join voice
- `/quiz`: a guess-the-song game with multiple-choice buttons, from a playlist or a theme
- `/mahkeme`: put a friend on trial, with a demon for a judge and the voice channel as the jury
- `/bomba`: hot potato with a ticking bomb; whoever holds it when it blows is thrown out of voice
- `/haber`: your headline as 2000s Turkish breaking news, with a jingle and a live report from the scene by Leyla, a Turkish woman's voice by [FreyaTTS](https://github.com/freyavoiceai/FreyaTTS) that also runs locally
- A Turkish voice: `/say` also speaks out loud, as a demon or with any other `/filter` effect. Speech is generated locally, so the text is never sent to a speech service
- Two women's voices in `/say`, by [VOICEVOX](https://voicevox.hiroshiba.jp): an anime girl who talks (VOICEVOX:春日部つむぎ) and a "missile test" singer who turns the text into a march (VOICEVOX:波音リツ). Both have a Japanese accent
- Voice moderation helpers: `/bam`, `/bambam`, `/takewalk`, `/lottery`
- Utility commands: `/help`, `/perms`, `/clean`, `/say`, `/kufur`

## Setup

### 1. Create a Discord application

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create a new application.
2. **General Information**: copy the **Application ID** (`CLIENT_ID`).
3. **Bot**: click **Reset Token** and copy the token (`DISCORD_TOKEN`). Keep it secret.
4. **OAuth2 → URL Generator**: select the `bot` and `applications.commands` scopes, plus the permissions View Channels, Send Messages, Manage Messages, Connect, Speak, and Move Members. Open the generated URL once per server to invite the bot.
5. In Discord, enable **Settings → Advanced → Developer Mode**, then right-click each server → **Copy Server ID** (`GUILD_IDS`).

### 2. Configure `.env`

Copy the example file and fill in the values from step 1:

```bash
cp .env.example .env
```

| Variable | Required | Description |
|---|---|---|
| `DISCORD_TOKEN` | yes | Bot token |
| `CLIENT_ID` | yes | Application ID |
| `GUILD_IDS` | yes | Comma-separated server IDs to register slash commands in (`GUILD_ID` also works for a single server) |
| `YTDLP_COOKIES_FILE` | no | Netscape-format cookies file for age/sign-in-restricted videos |
| `YTDLP_COOKIES_BROWSER` | no | Browser to read cookies from, optionally with a profile path (e.g. `firefox` or `firefox:/cookies/firefox`); ignored when `YTDLP_COOKIES_FILE` is set. In Docker, see [YouTube cookies](#youtube-cookies) |
| `YTDLP_JS_RUNTIMES` | no | JS runtime(s) passed to yt-dlp's `--js-runtimes` (the Docker image sets `bun`) |
| `YTDLP_YOUTUBE_PLAYER_CLIENT` | no | Override the YouTube player client(s) yt-dlp uses; by default yt-dlp picks |
| `YTDLP_AUTO_UPDATE` | no | `true` runs `yt-dlp -U` at startup and every 24h (on by default in the Docker image) |
| `DATA_DIR` | no | Where join sounds are saved (default `./data`). In Docker this is `/app/data`, kept in the `bot-data` volume |
| `PIPER_DIR` | no | Folder with the [Piper](https://github.com/rhasspy/piper) speech engine and a `voice.onnx`, for `/say` out loud (built into the Docker image; without it `/say` is text only) |
| `VOICEVOX_URL` | no | A [VOICEVOX](https://voicevox.hiroshiba.jp) engine for the anime girl and missile test voices of `/say` (docker-compose runs one; without it they fall back to effects) |
| `LEYLA_URL` | no | Leyla, the reporter of `/haber` (docker-compose builds and runs her from `leyla/`; without her the bot's own voice reads the news) |

`.env` is git-ignored and excluded from the Docker image.

### 3a. Run with Docker (recommended)

The only prerequisite is [Docker](https://www.docker.com/). Bun, ffmpeg, opus, and yt-dlp are all bundled into the image.

```bash
docker compose up -d --build   # build and start in the background
docker compose logs -f         # follow logs
docker compose restart         # apply .env changes
docker compose down            # stop
```

The container reads `.env` from the project root and restarts automatically unless stopped. On startup the logs should show `Logged in as ...` and one `Slash commands registered` line per guild.

#### YouTube cookies

Without cookies, YouTube hides age-restricted videos **and search results** (searches come back empty), and streams take longer to start. Two ways to add them:

- **From Firefox (recommended, nothing to renew):** `cp docker-compose.override.example.yml docker-compose.override.yml`, put your Firefox profile path in it, and run `docker compose up -d`. The container reads Firefox's cookie database read-only, so the cookies stay as fresh as your browser session. Chrome-based browsers don't work this way: on Linux they encrypt cookies with the desktop keyring, which the container can't reach.
- **From a cookies file:** export a Netscape-format `youtube-cookies.txt` into the project root (git-ignored), uncomment the cookies line under `volumes` in `docker-compose.yml`, and set `YTDLP_COOKIES_FILE=/cookies/youtube-cookies.txt`. Exported cookies expire, so you'll have to re-export them now and then.

Use an age-verified YouTube account, ideally not your main Google account: YouTube may flag accounts used by bots. On startup the logs say whether cookies are configured.

The container updates yt-dlp itself at startup and every 24 hours, so YouTube breakages usually fix themselves; `docker compose restart` forces an update check.

### 3b. Run locally

Install [Bun](https://bun.sh/), `ffmpeg`, `yt-dlp`, and the Opus libraries:

```bash
# Debian/Ubuntu
sudo apt install -y ffmpeg libopus0 libopus-dev yt-dlp

# Fedora
sudo dnf install -y ffmpeg opus opus-devel yt-dlp

# Windows
winget install Oven-sh.Bun Gyan.FFmpeg yt-dlp.yt-dlp
```

Then install dependencies and start the bot. Bun loads `.env` automatically.

```bash
bun install
bun run start   # or `bun run dev` for watch mode
```

### Development

```bash
bun run typecheck   # tsc --noEmit
bun test            # unit tests in tests/
```

CI (`.github/workflows/ci.yml`) runs both plus a Docker build on every push to `main` and on pull requests. Dependabot opens weekly update PRs for packages, the base image, and GitHub Actions.

### Troubleshooting

- **`apt-get update` fails during `docker compose build` with `Not live until ...`**: the system clock is behind. Sync it (on Windows: Settings → Time & language → Date & time → Sync now), then restart Docker (`wsl --shutdown` on Windows) and rebuild.
- **Slash commands don't appear**: check that the bot was invited with the `applications.commands` scope and that the server ID is in `GUILD_IDS`.
- **No audio or permission errors**: run `/perms` in Discord.

## Commands

| Command | Description |
|---|---|
| `/p <query> [filter]` | Play a YouTube search result, URL, or playlist URL |
| `/pl <query> [filter]` | Search YouTube and choose from a dropdown |
| `/radio [query] [filter]` | Queue related tracks from the current song or query |
| `/q` | Show the queue, with a dropdown to jump to any song |
| `/np` | Show the current song with a progress bar |
| `/pause` / `/resume` | Pause or resume playback |
| `/shuffle` | Shuffle the upcoming songs |
| `/remove <position>` | Remove a song by its `/q` number |
| `/loop <mode>` | Loop the current song, the whole queue, or turn looping off |
| `/s` | Skip current song |
| `/stop` | Stop playback and clear queue |
| `/seek <position>` | Seek to `mm:ss` or seconds |
| `/bam` | Disconnect bot/app accounts from your voice channel |
| `/bambam` | Disconnect everyone from your voice channel |
| `/takewalk` | Move a selected user through voice channels and back |
| `/lottery` | Pick a random non-bot user from your voice channel |
| `/mahkeme <kisi> <suc>` | Put someone in your voice channel on trial. The channel votes for 30 seconds; a conviction needs a majority and at least two guilty votes. The sentence is a walk, a kick from voice or something embarrassing |
| `/bomba` | Hot potato for everyone in your voice channel (2–20 people), starting right away. Nobody knows how long the fuse is |
| `/haber <haber>` | Breaking news in the current channel, and out loud if you are in voice |
| `/perms` | Show required permissions and current permission status |
| `/clean` | Bulk-delete recent bot messages |
| `/say <text> <filter> [times]` | Say it in the current channel, and out loud with that `/filter` effect if you are in voice |
| `/help` | Show command help |
| `/kufur` | Send a random Turkish swear word |

## Permissions

For music playback, the bot needs `View Channel`, `Connect`, and `Speak` in the voice channel.

For moderation commands like `/bam`, `/bambam`, and `/takewalk`, both the caller and bot need `Move Members` where applicable.

`/mahkeme` and `/bomba` can be started by anyone in the voice channel. A trial needs the jury to agree; a bomb game includes everyone there and always throws one person out. The bot needs `Move Members` to carry out the punishment; without it, sentences are only embarrassing and the bomb only goes boom.

Use `/perms` in Discord for a live permission check.
