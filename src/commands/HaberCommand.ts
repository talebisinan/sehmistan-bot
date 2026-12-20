import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import type { GuildMember } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import { mentionNames, SPEECH_NOTES, type SpeechService } from "../services/SpeechService";
import { EMBED_COLOR } from "../shared/constants";
import { HEADLINE_MAX_CHARS, headlineCase, NEWS_TITLES, newsBroadcast, newsReport } from "../shared/news";
import { toSpeakable } from "../shared/speech";

/** `/haber <haber>` — a headline as 2000s Turkish breaking news, out loud when the caller is in voice. */
export class HaberCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("haber")
    .setDescription("Flaş flaş flaş! Yazdığını son dakika haberi olarak duyurur")
    .addStringOption((option) =>
      option
        .setName("haber")
        .setDescription("Manşet. Örn: Ahmet yine oyunu sattı")
        .setMaxLength(HEADLINE_MAX_CHARS)
        .setRequired(true),
    );

  constructor(private readonly speech: SpeechService) {}

  async execute({ interaction, member }: CommandContext): Promise<void> {
    const headline = interaction.options.getString("haber", true);
    const title = NEWS_TITLES[Math.floor(Math.random() * NEWS_TITLES.length)]!;

    await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(EMBED_COLOR)
          .setAuthor({ name: "📺 ŞEHMİSTAN TV • CANLI" })
          .setTitle(title)
          .setDescription(`# ${headlineCase(headline)}\n🎤 Leyla olay yerinden bildiriyor`)
          .setTimestamp(),
      ],
    });

    const note = await this.broadcast(member, headline);
    if (note) await interaction.followUp({ content: note, flags: MessageFlags.Ephemeral });
  }

  /** Puts it on air in the member's voice channel; returns a note when it couldn't. */
  private async broadcast(member: GuildMember, headline: string): Promise<string | null> {
    const channel = member.voice.channel;
    if (!channel) return "💡 Join a voice channel and I'll read the news out loud too.";
    const text = toSpeakable(headline, mentionNames(member.guild));
    if (!text) return "🔇 Not spoken: there are no words in it.";

    try {
      const result = await this.speech.perform(channel, async () =>
        newsBroadcast(await this.speech.synthesizeReport(newsReport(text))),
      );
      return result === "spoken" ? null : SPEECH_NOTES[result];
    } catch (error) {
      console.error("❌ /haber broadcast failed:", error);
      return "🔇 Not spoken: something went wrong with my voice.";
    }
  }
}
