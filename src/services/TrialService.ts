import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionsBitField,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
  type VoiceBasedChannel,
} from "discord.js";
import { EMBED_COLOR } from "../shared/constants";
import { abortableSleep } from "../shared/format";
import { gavel } from "../shared/soundEffects";
import { toSpeakable } from "../shared/speech";
import { countVotes, isConvicted, pickSentence, trialButtonId, type Sentence, type Vote } from "../shared/trial";
import type { MusicServiceRegistry } from "./MusicServiceRegistry";
import { mentionNames, type SpeechService } from "./SpeechService";
import type { WalkService } from "./WalkService";

const Flags = PermissionsBitField.Flags;
const VOTE_MS = 30_000;
/** Nobody is tried twice in a row. */
export const RETRIAL_MS = 5 * 60_000;
const EXILE_STOPS = 3;

interface Trial {
  id: string;
  interaction: ChatInputCommandInteraction;
  channel: VoiceBasedChannel;
  accused: GuildMember;
  crime: string;
  votes: Map<string, Vote>;
  /** Aborted once everyone has voted. */
  end: AbortController;
  over: boolean;
}

/**
 * Runs `/mahkeme` trials, one per guild: the judge reads the charge, the voice
 * channel votes for 30 seconds, and a conviction is carried out on the spot.
 */
export class TrialService {
  private readonly trials = new Map<string, Trial>();
  private readonly lastTried = new Map<string, number>();

  constructor(
    private readonly registry: MusicServiceRegistry,
    private readonly speech: SpeechService,
    private readonly walk: WalkService,
    private readonly voteMs = VOTE_MS,
  ) {}

  /** Why `accused` can't be tried right now, or null. */
  refusal(accused: GuildMember, channel: VoiceBasedChannel): string | null {
    const guildId = channel.guild.id;
    if (accused.user.bot) return "🤖 Botların dokunulmazlığı var.";
    if (accused.voice.channelId !== channel.id) return `❌ Sanık <#${channel.id}> kanalında değil. Gıyabında yargılama yok!`;
    if (this.trials.has(guildId)) return "⚖️ Mahkeme şu anda başka bir davaya bakıyor.";
    if (this.registry.forGuild(guildId).isLocked()) return "❌ Şu anda bir oyun oynanıyor, mahkeme beklesin.";
    const readyAt = (this.lastTried.get(`${guildId}:${accused.id}`) ?? -Infinity) + RETRIAL_MS;
    if (Date.now() < readyAt) {
      return `⚖️ Bu kişi daha yeni yargılandı. Yeni dava <t:${Math.ceil(readyAt / 1000)}:R> açılabilir.`;
    }
    return null;
  }

  /** Opens the trial and answers `interaction`; the rest runs in the background. */
  async start(
    interaction: ChatInputCommandInteraction,
    channel: VoiceBasedChannel,
    accused: GuildMember,
    crime: string,
  ): Promise<void> {
    const guildId = channel.guild.id;
    const trial: Trial = {
      id: interaction.id,
      interaction,
      channel,
      accused,
      crime,
      votes: new Map(),
      end: new AbortController(),
      over: false,
    };
    this.trials.set(guildId, trial);
    try {
      await interaction.reply({
        content: `${accused}, mahkemeye çağrıldın!`,
        allowedMentions: { users: [accused.id] },
        ...this.renderVoting(trial),
      });
    } catch (error) {
      this.trials.delete(guildId);
      throw error;
    }
    this.lastTried.set(`${guildId}:${accused.id}`, Date.now());
    void this.run(trial);
  }

  async vote(interaction: ButtonInteraction, trialId: string, vote: Vote): Promise<void> {
    const trial = this.trials.get(interaction.guildId!);
    const whisper = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
    if (!trial || trial.id !== trialId || trial.over) {
      await whisper("⌛ Bu dava kapandı.");
      return;
    }
    if (!trial.channel.members.has(interaction.user.id)) {
      await whisper(`❌ Jüride olmak için <#${trial.channel.id}> kanalına gel.`);
      return;
    }

    trial.votes.set(interaction.user.id, vote);
    await interaction.update(this.renderVoting(trial));
    const jury = trial.channel.members.filter((member) => !member.user.bot);
    if (jury.every((member) => trial.votes.has(member.id))) trial.end.abort();
  }

  private async run(trial: Trial): Promise<void> {
    const { channel, accused, interaction } = trial;
    const names = mentionNames(channel.guild);
    const name = toSpeakable(accused.displayName, names) || "Meçhul şahıs";
    const crime = toSpeakable(trial.crime, names) || "Açıklanamayacak kadar ağır";
    try {
      const opening = this.say(trial, `Mahkeme başlamıştır! Sanık: ${name}. Suçu: ${crime}. Jüri, kararını ver!`);
      await abortableSleep(this.voteMs, trial.end.signal);
      trial.over = true;
      await opening;

      const sentence = isConvicted(trial.votes) ? pickSentence(this.powers(channel)) : null;
      await interaction.editReply(this.renderVerdict(trial, sentence));
      await this.say(
        trial,
        sentence
          ? `Karar! Sanık ${name}, suçlu bulunmuştur. Cezası: ${sentence.text}`
          : `Karar! Sanık ${name}, beraat etmiştir. Bu seferlik yırttın!`,
      );
      if (sentence) await this.carryOut(trial, sentence);
    } catch (error) {
      console.error(`❌ Trial in guild ${channel.guild.id} crashed:`, error);
      await this.post(trial, "❌ Mahkeme salonunda elektrikler gitti. Dava düştü.");
    } finally {
      trial.over = true;
      this.trials.delete(channel.guild.id);
    }
  }

  /** The judge, with his gavel. The trial goes on without him when he can't talk. */
  private async say(trial: Trial, line: string): Promise<void> {
    try {
      await this.speech.perform(trial.channel, async () =>
        Buffer.concat([gavel(), await this.speech.synthesize(line, "demon")]),
      );
    } catch (error) {
      console.error("❌ The judge lost his voice:", error);
    }
  }

  /** Which sentences the bot has the permissions for. */
  private powers(channel: VoiceBasedChannel): { exile: boolean; prison: boolean } {
    const me = channel.guild.members.me;
    const canMove = (where: VoiceBasedChannel) =>
      me !== null && (where.permissionsFor(me)?.has([Flags.ViewChannel, Flags.MoveMembers]) ?? false);
    const prison = canMove(channel);
    const exile =
      prison &&
      this.walk
        .getWalkableChannels(channel)
        .some((stop) => canMove(stop) && stop.permissionsFor(me!)?.has(Flags.Connect));
    return { exile, prison };
  }

  private async carryOut(trial: Trial, sentence: Sentence): Promise<void> {
    const { accused, channel } = trial;
    if (sentence.kind === "shame") return;
    if (accused.voice.channelId !== channel.id) {
      await this.post(trial, `🏃 ${accused} firar etti! Aranıyor.`);
      return;
    }
    try {
      const reason = `/mahkeme by ${trial.interaction.user.tag}`;
      if (sentence.kind === "prison") {
        await accused.voice.disconnect(reason);
        await this.post(trial, `⛓️ ${accused} ses kanalından atıldı. Adalet yerini buldu.`);
      } else {
        const visited = await this.walk.takeOnWalk(accused, channel, EXILE_STOPS, reason, { follow: false });
        await this.post(trial, `🚶 ${accused} sürgünden döndü. Güzergâh: ${visited.join(" → ")}`);
      }
    } catch (error) {
      console.warn("⚠️ Couldn't carry out the sentence:", error);
      await this.post(trial, `🤷 ${accused} için ceza tam olarak infaz edilemedi.`);
    }
  }

  private renderVoting(trial: Trial) {
    const voted = trial.votes.size;
    return {
      embeds: [
        this.embed(trial, "⚖️ Mahkeme başladı!").setFooter({
          text: voted > 0 ? `🗳️ ${voted} oy kullanıldı` : `Jüri ses kanalındaki herkes. ${this.voteMs / 1000} saniyeniz var!`,
        }),
      ],
      components: [this.buttons(trial)],
    };
  }

  private renderVerdict(trial: Trial, sentence: Sentence | null) {
    const { guilty, innocent } = countVotes(trial.votes);
    const list = (ids: string[]) => (ids.length > 0 ? ids.map((id) => `<@${id}>`).join("\n").slice(0, 1024) : "—");
    const embed = this.embed(trial, sentence ? "🔨 Karar: SUÇLU!" : "🕊️ Karar: BERAAT!").addFields(
      { name: `⛓️ Suçlu (${guilty.length})`, value: list(guilty), inline: true },
      { name: `🕊️ Masum (${innocent.length})`, value: list(innocent), inline: true },
    );
    if (sentence) embed.addFields({ name: "Ceza", value: `**${sentence.text}**` });
    return { embeds: [embed], components: [this.buttons(trial, true)] };
  }

  private embed(trial: Trial, title: string): EmbedBuilder {
    return new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(title)
      .setDescription(`**Sanık:** ${trial.accused}\n**Davacı:** ${trial.interaction.user}\n**Suçu:** ${trial.crime}`);
  }

  private buttons(trial: Trial, disabled = false) {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(trialButtonId(trial.id, "guilty"))
        .setLabel("Suçlu")
        .setEmoji("⛓️")
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(trialButtonId(trial.id, "innocent"))
        .setLabel("Masum")
        .setEmoji("🕊️")
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled),
    );
  }

  private async post(trial: Trial, content: string): Promise<void> {
    await trial.interaction
      .followUp({ content, allowedMentions: { parse: [] } })
      .catch((error) => console.warn("⚠️ Couldn't post to the trial:", error));
  }
}
