import { SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import type { NowPlayingPanelService } from "../services/NowPlayingPanelService";

/**
 * `/np` — post the live now-playing panel: progress bar, playback buttons and
 * a filter picker, updating itself. Replaces the guild's previous panel.
 */
export class NowPlayingCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("np")
    .setDescription("Show a live now-playing panel with playback buttons");

  constructor(private readonly panels: NowPlayingPanelService) {}

  async execute({ interaction }: CommandContext): Promise<void> {
    await this.panels.show(interaction);
  }
}
