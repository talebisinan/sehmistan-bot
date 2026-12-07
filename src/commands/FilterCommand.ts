import { SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import type { VoiceGuard } from "../services/VoiceGuard";
import { AUDIO_FILTER_NAMES, AUDIO_FILTERS, type AudioFilter } from "../shared/audioFilters";

/** `/filter <effect>` — bass boost, nightcore, vaporwave, 8D, or off. */
export class FilterCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("filter")
    .setDescription("Put an audio effect on the music (until /filter off or the bot leaves)")
    .addStringOption((option) =>
      option
        .setName("effect")
        .setDescription("Which effect")
        .setRequired(true)
        .addChoices(
          ...AUDIO_FILTER_NAMES.map((name) => ({ name: AUDIO_FILTERS[name].label, value: name })),
        ),
    );

  constructor(private readonly voice: VoiceGuard) {}

  async execute({ interaction, member, music }: CommandContext): Promise<void> {
    if (!(await this.voice.requireVoiceChannel(interaction, member))) return;

    const filter = interaction.options.getString("effect", true) as AudioFilter;
    music.setFilter(filter);

    const playing = music.getCurrentSong() !== null;
    await interaction.reply(
      filter === "off"
        ? "🎚️ Filter off."
        : `🎚️ Filter: **${AUDIO_FILTERS[filter].label}**${playing ? "" : " (applies to the next song)"}.`,
    );
  }
}
