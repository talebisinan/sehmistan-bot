import { MessageFlags, SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import type { TrialService } from "../services/TrialService";
import type { VoiceGuard } from "../services/VoiceGuard";
import { CRIME_MAX_CHARS } from "../shared/trial";

/** `/mahkeme <kisi> <suc>` — put someone on trial, with the voice channel as the jury. */
export class MahkemeCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("mahkeme")
    .setDescription("Ses kanalındaki birini yargıla: jüri oylar, hakim cezayı keser")
    .addUserOption((option) =>
      option.setName("kisi").setDescription("Sanık (senin ses kanalında olmalı)").setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName("suc")
        .setDescription("Suçu ne? Örn: son lahmacunu yemek")
        .setMaxLength(CRIME_MAX_CHARS)
        .setRequired(true),
    );

  constructor(
    private readonly voice: VoiceGuard,
    private readonly trials: TrialService,
  ) {}

  async execute({ interaction, member }: CommandContext): Promise<void> {
    const channel = await this.voice.requireVoiceChannel(interaction, member);
    if (!channel) return;

    const user = interaction.options.getUser("kisi", true);
    const accused = await channel.guild.members.fetch(user.id).catch(() => null);
    const refusal = accused ? this.trials.refusal(accused, channel) : "❌ Bu kişi sunucuda değil.";
    if (!accused || refusal) {
      await interaction.reply({ content: refusal!, flags: MessageFlags.Ephemeral });
      return;
    }
    await this.trials.start(interaction, channel, accused, interaction.options.getString("suc", true));
  }
}
