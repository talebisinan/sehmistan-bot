import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import type { LoopMode } from "../services/MusicService";
import { EMBED_COLOR } from "../shared/constants";
import { formatDuration, progressBar } from "../shared/format";

const LOOP_LABELS: Record<LoopMode, string> = {
  off: "Off",
  track: "🔂 Current song",
  queue: "🔁 Queue",
};

/** `/np` — show the current song with a progress bar and what's next. */
export class NowPlayingCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("np")
    .setDescription("Show the song that's playing now");

  async execute({ interaction, music }: CommandContext): Promise<void> {
    const song = music.getCurrentSong();
    if (!song) {
      await interaction.reply({
        content: "📭 Nothing is playing right now.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const position = music.getPositionSec() ?? 0;
    const duration = song.durationSec ?? 0;
    const timeline =
      duration > 0
        ? `\`${formatDuration(position)}\` ${progressBar(position, duration)} \`${formatDuration(duration)}\``
        : `\`${formatDuration(position)}\` (live or unknown length)`;

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(music.isPaused() ? "⏸️ Paused" : "▶️ Now Playing")
      .setDescription(`**[${song.title}](${song.url})**\n\n${timeline}`)
      .addFields(
        { name: "Requested by", value: song.requestedBy, inline: true },
        { name: "Loop", value: LOOP_LABELS[music.getLoopMode()], inline: true },
      );

    const next = music.getQueue()[0];
    if (next) {
      embed.addFields({
        name: "Up next",
        value: `${next.title}${next.duration ? ` \`${next.duration}\`` : ""}`.slice(0, 1024),
      });
    }

    await interaction.reply({ embeds: [embed] });
  }
}
