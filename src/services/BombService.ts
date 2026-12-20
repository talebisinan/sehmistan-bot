import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
  type VoiceBasedChannel,
} from "discord.js";
import {
  BOMB_MAX_PLAYERS,
  BOMB_MIN_PLAYERS,
  bombButtonId,
  passTargets,
  pickFuseSec,
} from "../shared/bomb";
import { EMBED_COLOR } from "../shared/constants";
import { sleep } from "../shared/format";
import { shuffled } from "../shared/quiz";
import { bombAudio } from "../shared/soundEffects";
import { toSpeakable } from "../shared/speech";
import { silence } from "../shared/synth";
import { clipAccess } from "./clipAccess";
import type { MusicServiceRegistry } from "./MusicServiceRegistry";
import { mentionNames, type SpeechService } from "./SpeechService";

/** Long enough to hear yourself explode before you're gone. */
const KICK_DELAY_MS = 900;

interface Game {
  id: string;
  interaction: ChatInputCommandInteraction;
  channel: VoiceBasedChannel;
  players: Map<string, GuildMember>;
  phase: "starting" | "live" | "over";
  holder: string;
  previous: string | null;
  passes: number;
  /** The latest message update, so the final one is never overtaken by it. */
  lastUpdate: Promise<unknown>;
}

/**
 * Runs `/bomba` games, one per guild: everyone in the voice channel plays, and
 * passes a ticking bomb around until it explodes and throws its holder out of
 * voice. Music waits while the bomb ticks.
 */
export class BombService {
  private readonly games = new Map<string, Game>();

  constructor(
    private readonly registry: MusicServiceRegistry,
    private readonly speech: SpeechService,
    private readonly fuseSec: () => number = pickFuseSec,
  ) {}

  /** Why a game can't start in `channel` right now, or null. */
  refusal(channel: VoiceBasedChannel): string | null {
    if (this.games.has(channel.guild.id)) return "💣 Zaten bir bomba var, bir tane yeter!";
    if (humans(channel).length < BOMB_MIN_PLAYERS) return "🦗 Tek başına bomba oynanmaz. Kanala birini çağır.";
    return this.blocked(channel);
  }

  /** Answers `interaction`, calling everyone in `channel` to play; the game runs in the background. */
  async start(interaction: ChatInputCommandInteraction, channel: VoiceBasedChannel): Promise<void> {
    const players = shuffled(humans(channel)).slice(0, BOMB_MAX_PLAYERS);
    const game: Game = {
      id: interaction.id,
      interaction,
      channel,
      players: new Map(players.map((player) => [player.id, player])),
      phase: "starting",
      holder: players[0]!.id,
      previous: null,
      passes: 0,
      lastUpdate: Promise.resolve(),
    };
    this.games.set(channel.guild.id, game);
    try {
      // Nobody signed up, so make sure they all notice.
      await interaction.reply({
        content: `${players.join(" ")} bomba geliyor!`,
        allowedMentions: { users: players.map((player) => player.id) },
        ...this.renderStart(),
      });
    } catch (error) {
      this.games.delete(channel.guild.id);
      throw error;
    }
    void this.run(game);
  }

  async pass(interaction: ButtonInteraction, gameId: string, targetId: string): Promise<void> {
    const game = this.games.get(interaction.guildId!);
    const whisper = async (content: string) => {
      await interaction.reply({ content, flags: MessageFlags.Ephemeral });
    };
    if (!game || game.id !== gameId || game.phase !== "live") return whisper("⌛ Geç kaldın.");
    if (!game.players.has(interaction.user.id)) return whisper("👀 Bu oyunda yoksun, izle ve gül.");
    if (interaction.user.id !== game.holder) return whisper("😌 Bomba sende değil, rahat ol.");
    if (!game.channel.members.has(interaction.user.id)) return whisper(`🐔 Kaçtın! Atmak için <#${game.channel.id}> kanalına dön.`);
    if (!this.targets(game).includes(targetId)) {
      return whisper("❌ Ona atamazsın: ya kanaldan kaçtı ya da bomba ondan geldi.");
    }
    game.previous = game.holder;
    game.holder = targetId;
    game.passes++;
    await this.update(game, interaction, this.renderLive(game));
  }

  private async run(game: Game): Promise<void> {
    const { channel } = game;
    const music = this.registry.forGuild(channel.guild.id);
    music.lock("💣 Bomba oyunu sürüyor, patlamasını bekle!");
    try {
      const fuseSec = this.fuseSec();
      const audio = bombAudio(fuseSec);
      const intro = await this.voice(`Dikkat, bomba! İlk kurban: ${this.nameOf(game, game.holder)}. Kaçın!`);

      game.phase = "live";
      await this.show(game, this.renderLive(game));
      // Also gets the bot into the channel, so the fuse and its sound start together.
      await music.playClip(channel, intro ?? silence(0.2));
      const playing = music.playClip(channel, audio);
      await sleep(fuseSec * 1000);

      game.phase = "over";
      const loser = game.players.get(game.holder)!;
      const taunt = this.voice(`${this.nameOf(game, loser.id)} patladı! Başımız sağ olsun.`);
      await sleep(KICK_DELAY_MS);
      const fate = await this.throwOut(game, loser);
      await this.show(
        game,
        this.renderEnd("💥 BOOOM!", `**${loser} patladı!** ${fate}\n\nBomba ${game.passes} kez el değiştirdi.`),
      );
      await playing;
      const pcm = await taunt;
      if (pcm) await music.playClip(channel, pcm);
    } catch (error) {
      console.error(`❌ Bomb game in guild ${channel.guild.id} crashed:`, error);
      game.phase = "over";
      await this.show(game, this.renderEnd("💣 Oyun iptal", "❌ Bomba bozuk çıktı."));
    } finally {
      music.unlock();
      this.games.delete(channel.guild.id);
    }
  }

  private blocked(channel: VoiceBasedChannel): string | null {
    const access = clipAccess(this.registry, channel);
    if (access === "busy") return "❌ Başka bir kanalda meşgulüm ya da bir oyun sürüyor.";
    if (access === "no-permission") return "❌ Ses kanalına girip konuşamıyorum.";
    return null;
  }

  private async throwOut(game: Game, loser: GuildMember): Promise<string> {
    if (loser.voice.channelId !== game.channel.id) return "Zaten kaçmıştı, korkak. 🐔";
    try {
      await loser.voice.disconnect("/bomba: the bomb went off");
      return "Parçaları ses kanalının dışında bulundu.";
    } catch (error) {
      console.warn("⚠️ Couldn't disconnect the bomb's loser:", error);
      return "Ama mucizevi şekilde hâlâ kanalda. (`Move Members` iznim yok mu?)";
    }
  }

  /** A line in the bot's voice, or null when it can't speak: the game works without. */
  private async voice(line: string): Promise<Buffer | null> {
    if (!this.speech.isAvailable()) return null;
    try {
      return await this.speech.synthesize(line, "demon");
    } catch (error) {
      console.error("❌ /bomba speech failed:", error);
      return null;
    }
  }

  private nameOf(game: Game, userId: string): string {
    const name = game.players.get(userId)?.displayName ?? "";
    return toSpeakable(name, mentionNames(game.channel.guild)) || "Meçhul şahıs";
  }

  private targets(game: Game): string[] {
    const present = [...game.players.keys()].filter((id) => game.channel.members.has(id));
    return passTargets(present, game.holder, game.previous);
  }

  private renderStart() {
    return {
      embeds: [
        new EmbedBuilder()
          .setColor(EMBED_COLOR)
          .setTitle("💣 Bomba oyunu")
          .setDescription("Ses kanalındaki herkes oyunda! Bomba sendeyken birine at. Patladığında kimdeyse **ses kanalından atılır**."),
      ],
    };
  }

  private renderLive(game: Game) {
    const targets = new Set(this.targets(game));
    const buttons = [...game.players.values()].map((player) =>
      new ButtonBuilder()
        .setCustomId(bombButtonId(game.id, player.id))
        .setLabel(player.displayName.slice(0, 80))
        .setStyle(player.id === game.holder ? ButtonStyle.Danger : ButtonStyle.Secondary)
        .setDisabled(!targets.has(player.id)),
    );
    const rows: Array<ActionRowBuilder<ButtonBuilder>> = [];
    for (let i = 0; i < buttons.length; i += 5) {
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(i, i + 5)));
    }
    return {
      embeds: [
        new EmbedBuilder()
          .setColor(EMBED_COLOR)
          .setTitle("💣 Tik tak tik tak…")
          .setDescription(`# 💣 <@${game.holder}>\nÇabuk, birine at!`),
      ],
      components: rows,
    };
  }

  private renderEnd(title: string, text: string) {
    return {
      embeds: [new EmbedBuilder().setColor(EMBED_COLOR).setTitle(title).setDescription(text)],
      components: [],
    };
  }

  /** Answers a button press by redrawing the game message. */
  private async update(game: Game, interaction: ButtonInteraction, payload: ReturnType<BombService["renderLive"]>) {
    const update = interaction.update(payload);
    game.lastUpdate = update.catch(() => {});
    await update;
  }

  private async show(
    game: Game,
    payload: ReturnType<BombService["renderLive"]> | ReturnType<BombService["renderEnd"]>,
  ): Promise<void> {
    await game.lastUpdate;
    await game.interaction
      .editReply(payload)
      .catch((error) => console.warn("⚠️ Couldn't update the bomb message:", error));
  }
}

function humans(channel: VoiceBasedChannel): GuildMember[] {
  return [...channel.members.values()].filter((member) => !member.user.bot);
}
