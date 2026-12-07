import type { ButtonInteraction } from "discord.js";
import type { ButtonHandler } from "../core/interactions";
import type { MusicServiceRegistry } from "../services/MusicServiceRegistry";
import type { NowPlayingPanelService } from "../services/NowPlayingPanelService";
import type { VoiceGuard } from "../services/VoiceGuard";
import { nextLoopMode, PANEL_IDS, PANEL_PREFIX, renderPanel } from "../shared/nowPlayingPanel";

/** ⏯ ⏭ 🔀 🔁 ⏹ on the now-playing panel. */
export class NowPlayingButtonHandler implements ButtonHandler {
  constructor(
    private readonly registry: MusicServiceRegistry,
    private readonly panels: NowPlayingPanelService,
    private readonly voice: VoiceGuard,
  ) {}

  matches(customId: string): boolean {
    return customId.startsWith(PANEL_PREFIX);
  }

  async handle(interaction: ButtonInteraction): Promise<void> {
    const guildId = interaction.guildId!;
    const music = this.registry.forGuild(guildId);
    if (!(await this.voice.requireListener(interaction, music.getVoiceChannelId()))) return;

    await interaction.deferUpdate();

    switch (interaction.customId) {
      case PANEL_IDS.toggle:
        if (music.isPaused()) music.resume();
        else music.pause();
        break;
      case PANEL_IDS.skip:
        music.skip();
        break;
      case PANEL_IDS.shuffle:
        music.shuffle();
        break;
      case PANEL_IDS.loop:
        music.setLoopMode(nextLoopMode(music.getLoopMode()));
        break;
      case PANEL_IDS.stop:
        music.stop();
        break;
    }

    // An older panel someone still clicks gets updated in place; the live one
    // is re-rendered by the panel service.
    if (this.panels.isPanel(guildId, interaction.message.id)) {
      await this.panels.refresh(guildId);
    } else {
      await interaction.editReply(renderPanel(music));
    }
  }
}
