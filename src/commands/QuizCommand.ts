import { MessageFlags, PermissionsBitField, SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import {
  QUIZ_DEFAULT_ROUNDS,
  QUIZ_MAX_ROUNDS,
  QUIZ_MIN_ROUNDS,
  type QuizService,
} from "../services/QuizService";
import type { VoiceGuard } from "../services/VoiceGuard";

/** `/quiz start|stop` — guess-the-song with multiple-choice buttons. */
export class QuizCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("quiz")
    .setDescription("Guess-the-song quiz in your voice channel")
    .addSubcommand((sub) =>
      sub
        .setName("start")
        .setDescription("Start a music quiz in your voice channel")
        .addStringOption((option) =>
          option
            .setName("songs")
            .setDescription('A YouTube playlist link, or a theme/song to build a mix from (e.g. "2000s turkish pop")')
            .setRequired(true),
        )
        .addIntegerOption((option) =>
          option
            .setName("rounds")
            .setDescription(`How many rounds (default ${QUIZ_DEFAULT_ROUNDS})`)
            .setMinValue(QUIZ_MIN_ROUNDS)
            .setMaxValue(QUIZ_MAX_ROUNDS),
        ),
    )
    .addSubcommand((sub) => sub.setName("stop").setDescription("End the running quiz and show the scores"));

  constructor(
    private readonly voice: VoiceGuard,
    private readonly quiz: QuizService,
  ) {}

  async execute({ interaction, member }: CommandContext): Promise<void> {
    if (interaction.options.getSubcommand() === "stop") {
      const channel = this.quiz.channelOf(interaction.guildId!);
      const canStop =
        member.voice.channelId === channel?.id ||
        member.permissions.has(PermissionsBitField.Flags.ManageGuild);
      if (channel && !canStop) {
        await interaction.reply({
          content: `❌ Only players in <#${channel.id}> (or someone with Manage Server) can stop the quiz.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await interaction.reply(
        this.quiz.stop(interaction.guildId!)
          ? "🛑 Stopping the quiz after this round…"
          : { content: "📭 No quiz is running.", flags: MessageFlags.Ephemeral },
      );
      return;
    }

    const channel = await this.voice.requireVoiceChannel(interaction, member);
    if (!channel) return;

    await this.quiz.start(
      interaction,
      channel,
      interaction.options.getString("songs", true),
      interaction.options.getInteger("rounds") ?? QUIZ_DEFAULT_ROUNDS,
    );
  }
}
