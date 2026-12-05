import { MessageFlags, SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import type { VoiceGuard } from "../services/VoiceGuard";

/** `/remove <position>` — remove a song from the queue by its `/q` number. */
export class RemoveCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("remove")
    .setDescription("Remove a song from the queue")
    .addIntegerOption((option) =>
      option
        .setName("position")
        .setDescription("Queue position as shown in /q")
        .setMinValue(1)
        .setRequired(true),
    );

  constructor(private readonly voice: VoiceGuard) {}

  async execute({ interaction, member, music }: CommandContext): Promise<void> {
    if (!(await this.voice.requireVoiceChannel(interaction, member))) return;

    const position = interaction.options.getInteger("position", true);
    const removed = music.remove(position);

    if (!removed) {
      const length = music.getQueueLength();
      await interaction.reply({
        content:
          length === 0
            ? "❌ The queue is empty."
            : `❌ No song at position ${position}. The queue has ${length} song(s); see \`/q\`.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.reply(`🗑️ Removed **${removed.title}** (#${position}) from the queue.`);
  }
}
