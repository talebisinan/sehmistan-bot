import type { StringSelectMenuInteraction } from "discord.js";
import type { StringSelectHandler } from "../core/interactions";
import type { MusicServiceRegistry } from "../services/MusicServiceRegistry";
import type { NowPlayingPanelService } from "../services/NowPlayingPanelService";
import type { VoiceGuard } from "../services/VoiceGuard";
import { isAudioFilter } from "../shared/audioFilters";
import { PANEL_IDS, renderPanel } from "../shared/nowPlayingPanel";

/** The 🎚️ filter picker on the now-playing panel. */
export class NowPlayingFilterSelectHandler implements StringSelectHandler {
  constructor(
    private readonly registry: MusicServiceRegistry,
    private readonly panels: NowPlayingPanelService,
    private readonly voice: VoiceGuard,
  ) {}

  matches(customId: string): boolean {
    return customId === PANEL_IDS.filter;
  }

  async handle(interaction: StringSelectMenuInteraction): Promise<void> {
    const guildId = interaction.guildId!;
    const music = this.registry.forGuild(guildId);
    if (!(await this.voice.requireListener(interaction, music.getVoiceChannelId()))) return;

    const filter = interaction.values[0];
    if (!filter || !isAudioFilter(filter)) return;

    await interaction.deferUpdate();
    music.setFilter(filter);

    if (this.panels.isPanel(guildId, interaction.message.id)) {
      await this.panels.refresh(guildId);
    } else {
      await interaction.editReply(renderPanel(music));
    }
  }
}
