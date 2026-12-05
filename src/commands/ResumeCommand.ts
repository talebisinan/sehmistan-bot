import { MessageFlags, SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import type { VoiceGuard } from "../services/VoiceGuard";

/** `/resume` — resume a paused song. */
export class ResumeCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("resume")
    .setDescription("Resume the paused song");

  constructor(private readonly voice: VoiceGuard) {}

  async execute({ interaction, member, music }: CommandContext): Promise<void> {
    if (!(await this.voice.requireVoiceChannel(interaction, member))) return;

    if (music.resume()) {
      await interaction.reply("▶️ Resumed.");
      return;
    }

    await interaction.reply({
      content: music.getCurrentSong() ? "❌ It isn't paused." : "❌ Nothing is playing!",
      flags: MessageFlags.Ephemeral,
    });
  }
}
