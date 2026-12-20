import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import { VOICEVOX_CREDIT } from "../services/VoicevoxClient";
import { EMBED_COLOR } from "../shared/constants";

/** `/help` — list all available commands. */
export class HelpCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("help")
    .setDescription("Show all available bot commands");

  async execute({ interaction }: CommandContext): Promise<void> {
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle("🎵 Bot Commands")
      .addFields(
        {
          name: "🎶 Playback",
          value: [
            "`/p <query> [filter]` — Play a song by name or YouTube URL",
            "`/pl <query> [filter]` — Search YouTube and pick from 5 results",
            "`/radio [query] [filter]` — Start a YouTube radio mix (seeds from current song if no query given)",
            "`/s` — Skip the current song",
            "`/pause` / `/resume` — Pause or resume the current song",
            "`/stop` — Stop playback and clear the entire queue",
            "`/seek <position>` — Seek within the current song (e.g. `1:30` or `90`)",
            "`/loop <mode>` — Loop the current song, the whole queue, or turn it off",
            "`/filter <effect>` — 16 over-the-top effects: missile test, anime girl, earthquake, chipmunk, demon, drunk… or off",
          ].join("\n"),
        },
        {
          name: "📋 Queue",
          value: [
            "`/np` — Live now-playing panel with ⏯ ⏭ 🔀 🔁 ⏹ buttons and a filter picker",
            "`/q` — Show the queue, with a dropdown to jump to any song",
            "`/shuffle` — Shuffle the upcoming songs",
            "`/remove <position>` — Remove a song by its `/q` number",
          ].join("\n"),
        },
        {
          name: "🎭 Games and chaos",
          value: [
            "`/mahkeme <kisi> <suc>` — Put someone in your voice channel on trial; the channel votes, the judge sentences",
            "`/bomba` — Hot potato for everyone in your voice channel: whoever holds the bomb when it blows is thrown out",
            "`/haber <haber>` — Your headline as 2000s Turkish breaking news, out loud if you're in voice",
            "`/quiz start <songs> [rounds]` — Guess-the-song quiz from a playlist or a theme (`/quiz stop` ends it)",
            "`/lottery` — Pick a random person from your current voice channel",
          ].join("\n"),
        },
        {
          name: "🧹 Utility",
          value: [
            "`/clean [amount]` — Bulk-delete recent messages (default 10, max 100)",
            "`/say <text> <filter> [times]` — Say it in chat, and out loud with that effect if you're in voice",
            "`/bam` — Disconnect other apps from your current voice channel",
            "`/bambam` — Disconnect everyone from your current voice channel",
            "`/takewalk <user>` — Take someone in your voice channel on a 5-stop tour",
            "`/joinsound set <url> [start] [length]` — Your own intro clip when you join voice (`remove`, `preview`)",
            "`/perms` — Show required permissions for bot commands",
            "`/kufur` — Rastgele bir Türkçe küfür söyler",
            "`/help` — Show this message",
          ].join("\n"),
        },
      )
      .setFooter({
        text: `Tip: /radio with no argument seeds from whatever is currently playing.\nAnime girl and missile test voices in /say: ${VOICEVOX_CREDIT}`,
      });

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }
}
