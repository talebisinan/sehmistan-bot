import { MessageFlags, SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import type { VoiceGuard } from "../services/VoiceGuard";

/** `/pause` — pause the current song. */
export class PauseCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("pause")
    .setDescription("Pause the current song");

  constructor(private readonly voice: VoiceGuard) {}

  async execute({ interaction, member, music }: CommandContext): Promise<void> {
    if (!(await this.voice.requireVoiceChannel(interaction, member))) return;

    if (music.pause()) {
      await interaction.reply("⏸️ Paused. Use `/resume` to continue.");
      return;
    }

    await interaction.reply({
      content: music.isPaused()
        ? "⏸️ Already paused. Use `/resume` to continue."
        : "❌ Nothing is playing!",
      flags: MessageFlags.Ephemeral,
    });
  }
}
