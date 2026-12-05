import { SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import type { LoopMode } from "../services/MusicService";
import type { VoiceGuard } from "../services/VoiceGuard";

const LOOP_MESSAGES: Record<LoopMode, string> = {
  off: "➡️ Loop is off.",
  track: "🔂 Looping the current song. `/s` still skips to the next one.",
  queue: "🔁 Looping the queue: finished songs go back to the end.",
};

/** `/loop <mode>` — loop the current song, the whole queue, or nothing. */
export class LoopCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("loop")
    .setDescription("Loop the current song or the whole queue")
    .addStringOption((option) =>
      option
        .setName("mode")
        .setDescription("What to loop")
        .setRequired(true)
        .addChoices(
          { name: "Off", value: "off" },
          { name: "Current song", value: "track" },
          { name: "Whole queue", value: "queue" },
        ),
    );

  constructor(private readonly voice: VoiceGuard) {}

  async execute({ interaction, member, music }: CommandContext): Promise<void> {
    if (!(await this.voice.requireVoiceChannel(interaction, member))) return;

    const mode = interaction.options.getString("mode", true) as LoopMode;
    music.setLoopMode(mode);
    await interaction.reply(LOOP_MESSAGES[mode]);
  }
}
