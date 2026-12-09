import { EmbedBuilder } from "discord.js";
import type { StringSelectMenuInteraction } from "discord.js";
import type { StringSelectHandler } from "../core/interactions";
import type { MusicServiceRegistry } from "../services/MusicServiceRegistry";
import type { VoiceGuard } from "../services/VoiceGuard";
import { EMBED_COLOR } from "../shared/constants";
import { parseMusicSearchId } from "../shared/musicSearch";

/** Plays the track chosen from a `/pl` results dropdown. */
export class MusicSearchSelectHandler implements StringSelectHandler {
  constructor(
    private readonly registry: MusicServiceRegistry,
    private readonly voice: VoiceGuard,
  ) {}

  matches(customId: string): boolean {
    return parseMusicSearchId(customId) !== null;
  }

  async handle(interaction: StringSelectMenuInteraction): Promise<void> {
    const member = await this.voice.resolveMember(interaction);
    if (!member) return;

    const voiceChannel = await this.voice.requireVoiceChannel(
      interaction,
      member,
    );
    if (!voiceChannel) return;

    const url = interaction.values[0];
    if (!url) return;

    const requestedBy = member.user.username;
    const music = this.registry.forGuild(interaction.guildId!);

    await interaction.deferUpdate();

    const { title, duration } = await music.play(
      voiceChannel,
      url,
      requestedBy,
      parseMusicSearchId(interaction.customId)?.filter,
    );
    const queueLength = music.getQueueLength();
    const isNowPlaying = queueLength === 0;

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(isNowPlaying ? "▶️ Now Playing" : "➕ Added to Queue")
      .setDescription(`**${title}**`)
      .setFooter({ text: `Requested by ${requestedBy}` });

    if (duration) {
      embed.addFields({ name: "⏱️ Duration", value: duration, inline: true });
    }
    if (queueLength > 0) {
      embed.addFields({
        name: "📝 Queue Position",
        value: `#${queueLength + 1}`,
        inline: true,
      });
    }

    await interaction.editReply({ embeds: [embed], components: [] });
  }
}
