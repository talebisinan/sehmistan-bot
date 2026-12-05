import { MessageFlags, SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import type { VoiceGuard } from "../services/VoiceGuard";

/** `/shuffle` — shuffle the upcoming queue. */
export class ShuffleCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("shuffle")
    .setDescription("Shuffle the upcoming songs in the queue");

  constructor(private readonly voice: VoiceGuard) {}

  async execute({ interaction, member, music }: CommandContext): Promise<void> {
    if (!(await this.voice.requireVoiceChannel(interaction, member))) return;

    if (music.getQueueLength() < 2) {
      await interaction.reply({
        content: "❌ Need at least 2 songs in the queue to shuffle.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const count = music.shuffle();
    await interaction.reply(`🔀 Shuffled ${count} songs.`);
  }
}
