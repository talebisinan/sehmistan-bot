import { MessageFlags, SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import type { BombService } from "../services/BombService";
import type { VoiceGuard } from "../services/VoiceGuard";

/** `/bomba` — hot potato for everyone in the voice channel; the loser is disconnected. */
export class BombaCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("bomba")
    .setDescription("Ses kanalındaki herkes oynar: bomba patladığında kimdeyse kanaldan atılır");

  constructor(
    private readonly voice: VoiceGuard,
    private readonly bombs: BombService,
  ) {}

  async execute({ interaction, member }: CommandContext): Promise<void> {
    const channel = await this.voice.requireVoiceChannel(interaction, member);
    if (!channel) return;

    const refusal = this.bombs.refusal(channel);
    if (refusal) {
      await interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });
      return;
    }
    await this.bombs.start(interaction, channel);
  }
}
