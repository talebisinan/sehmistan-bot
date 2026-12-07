import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type VoiceBasedChannel,
} from "discord.js";
import { EMBED_COLOR } from "../shared/constants";
import {
  buildChoices,
  cleanTitle,
  formatScoreboard,
  pickClipStart,
  QUIZ_CHOICES,
  QUIZ_CLIP_SEC,
  quizButtonId,
  scoreRound,
  shuffled,
  titleKey,
  type QuizAnswer,
} from "../shared/quiz";
import { extractVideoId, isYouTubePlaylistUrl } from "../shared/youtube";
import type { ClipExtractor } from "./ClipExtractor";
import type { MusicServiceRegistry } from "./MusicServiceRegistry";
import type { YtdlpService, YtdlpTrack } from "./YtdlpService";

export const QUIZ_MIN_ROUNDS = 3;
export const QUIZ_MAX_ROUNDS = 15;
export const QUIZ_DEFAULT_ROUNDS = 10;
/** Pause on the answer between rounds. */
const REVEAL_MS = 5_000;
/** Songs shorter than this are usually intros/skits, longer ones mixes. */
const MIN_SONG_SEC = 60;
const MAX_SONG_SEC = 15 * 60;
const LETTERS = ["A", "B", "C", "D"];

interface Round {
  number: number;
  track: YtdlpTrack;
  choices: string[];
  correctIndex: number;
  answers: Map<string, QuizAnswer>;
  startedAt: number;
  /** Aborted to end the round early (everyone answered, or /quiz stop). */
  end: AbortController;
  over: boolean;
  messageId: string | null;
  renderPending: boolean;
}

interface Game {
  channel: VoiceBasedChannel;
  /** Round messages are follow-ups to the /quiz start interaction. */
  interaction: ChatInputCommandInteraction;
  roundTracks: YtdlpTrack[];
  /** Unused songs, to stand in for a round whose clip can't be cut. */
  spares: YtdlpTrack[];
  poolTitles: string[];
  scores: Map<string, number>;
  round: Round | null;
  stop: AbortController;
}

/**
 * Runs `/quiz` games, one per guild: each round plays a 15 s clip in voice and
 * posts four title buttons; the round ends when the clip does or everyone in
 * the channel has answered. Music is locked for the duration.
 */
export class QuizService {
  private readonly games = new Map<string, Game>();

  constructor(
    private readonly registry: MusicServiceRegistry,
    private readonly ytdlp: YtdlpService,
    private readonly clips: ClipExtractor,
  ) {}

  isRunning(guildId: string): boolean {
    return this.games.has(guildId);
  }

  /** Builds the song pool, answers `interaction`, and starts the game in the background. */
  async start(
    interaction: ChatInputCommandInteraction,
    channel: VoiceBasedChannel,
    source: string,
    rounds: number,
  ): Promise<void> {
    const guildId = channel.guild.id;
    const music = this.registry.forGuild(guildId);
    if (this.games.has(guildId)) throw new Error("A quiz is already running here. `/quiz stop` ends it.");
    if (music.isBusy()) throw new Error("Music is playing — `/stop` it first, then start the quiz.");
    const botChannel = music.getVoiceChannelId();
    if (botChannel && botChannel !== channel.id) throw new Error(`I'm in <#${botChannel}> right now.`);

    const game: Game = {
      channel,
      interaction,
      roundTracks: [],
      spares: [],
      poolTitles: [],
      scores: new Map(),
      round: null,
      stop: new AbortController(),
    };
    // Claimed before the slow pool lookup so a second /quiz start can't race in.
    this.games.set(guildId, game);
    music.lock("🎯 A music quiz is running — `/quiz stop` ends it.");

    try {
      await interaction.deferReply();
      const pool = shuffled(await this.buildPool(source));
      const count = Math.min(rounds, pool.length);
      game.roundTracks = pool.slice(0, count);
      game.spares = pool.slice(count);
      game.poolTitles = pool.map((track) => track.title);

      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(EMBED_COLOR)
            .setTitle("🎯 Music Quiz")
            .setDescription(
              `**${count} rounds** from a pool of ${pool.length} songs. Get in <#${channel.id}>!\n\n` +
                `Each round plays ${QUIZ_CLIP_SEC} seconds of a song: pick its title. ` +
                "A right answer is **1 point**, the fastest right answer **2**.",
            )
            .setFooter({ text: "/quiz stop ends it early" }),
        ],
      });
    } catch (error) {
      this.finish(guildId);
      throw error;
    }

    void this.run(guildId, game);
  }

  /** Ends the guild's quiz after the current round; false when none runs. */
  stop(guildId: string): boolean {
    const game = this.games.get(guildId);
    if (!game) return false;
    game.stop.abort();
    game.round?.end.abort();
    return true;
  }

  /** The quiz's voice channel, for permission checks. */
  channelOf(guildId: string): VoiceBasedChannel | null {
    return this.games.get(guildId)?.channel ?? null;
  }

  async answer(interaction: ButtonInteraction, roundNumber: number, choice: number): Promise<void> {
    const game = this.games.get(interaction.guildId!);
    const round = game?.round;
    const reply = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

    if (!game || !round || round.number !== roundNumber || round.over) {
      await reply("⌛ That round is over.");
      return;
    }
    if (!game.channel.members.has(interaction.user.id)) {
      await reply(`🎧 Join <#${game.channel.id}> to play — you have to hear it!`);
      return;
    }
    const previous = round.answers.get(interaction.user.id);
    if (previous) {
      await reply(`🔒 You already picked **${LETTERS[previous.choice]}**.`);
      return;
    }
    if (choice < 0 || choice >= round.choices.length) return;

    round.answers.set(interaction.user.id, { choice, ms: Date.now() - round.startedAt });
    await reply(`🔒 Locked in **${LETTERS[choice]} · ${round.choices[choice]}**`);

    if (round.answers.size >= this.listeners(game).length) round.end.abort();
    else this.scheduleRoundRender(game, round);
  }

  private async run(guildId: string, game: Game): Promise<void> {
    const music = this.registry.forGuild(guildId);
    const total = game.roundTracks.length;
    const clipFor = new Map<number, Promise<Buffer | null>>();
    const prefetch = (i: number) => {
      const track = game.roundTracks[i];
      if (track && !clipFor.has(i)) clipFor.set(i, this.cutClip(track));
    };

    try {
      prefetch(0);
      prefetch(1);
      for (let i = 0; i < total && !game.stop.signal.aborted; i++) {
        if (this.listeners(game).length === 0) {
          await this.post(game, "👋 Everyone left the voice channel — ending the quiz.");
          break;
        }

        let track = game.roundTracks[i]!;
        let clip = await clipFor.get(i)!;
        // Clip failed (blocked or removed video): try a couple of stand-ins.
        for (let tries = 0; !clip && tries < 2 && game.spares.length > 0; tries++) {
          track = game.spares.shift()!;
          clip = await this.cutClip(track);
        }
        prefetch(i + 2);
        if (!clip || game.stop.signal.aborted) continue;

        await this.playRound(game, music, i + 1, total, track, clip);
        await abortableSleep(REVEAL_MS, game.stop.signal);
      }

      await this.post(game, {
        embeds: [
          new EmbedBuilder()
            .setColor(EMBED_COLOR)
            .setTitle(game.stop.signal.aborted ? "🛑 Quiz stopped" : "🏁 Quiz over!")
            .setDescription(formatScoreboard(game.scores)),
        ],
      });
    } catch (error) {
      console.error(`❌ Quiz in guild ${guildId} crashed:`, error);
      await this.post(game, `❌ The quiz broke: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.finish(guildId);
    }
  }

  private async playRound(
    game: Game,
    music: ReturnType<MusicServiceRegistry["forGuild"]>,
    number: number,
    total: number,
    track: YtdlpTrack,
    clip: Buffer,
  ): Promise<void> {
    const { choices, correctIndex } = buildChoices(track.title, game.poolTitles);
    const round: Round = {
      number,
      track,
      choices,
      correctIndex,
      answers: new Map(),
      startedAt: Date.now(),
      end: new AbortController(),
      over: false,
      messageId: null,
      renderPending: false,
    };
    game.round = round;

    const message = await game.interaction.followUp(this.renderRound(round, total));
    round.messageId = message.id;
    round.startedAt = Date.now();
    await music.playClip(game.channel, clip, { signal: round.end.signal });
    round.over = true;

    const points = scoreRound(round.answers, correctIndex);
    for (const [userId, gained] of points) game.scores.set(userId, (game.scores.get(userId) ?? 0) + gained);
    await this.editRound(game, round, this.renderReveal(round, total, points));
  }

  private renderRound(round: Round, total: number) {
    const answered = round.answers.size;
    return {
      embeds: [
        new EmbedBuilder()
          .setColor(EMBED_COLOR)
          .setTitle(`🎧 Round ${round.number}/${total}`)
          .setDescription("Which song is this?")
          .setFooter({ text: answered > 0 ? `🔒 ${answered} answered` : `${QUIZ_CLIP_SEC} seconds — go!` }),
      ],
      components: [this.choiceRow(round)],
    };
  }

  private renderReveal(round: Round, total: number, points: Map<string, number>) {
    const results = [...round.answers.entries()]
      .sort((a, b) => a[1].ms - b[1].ms)
      .map(([userId, answer]) => {
        const gained = points.get(userId);
        const time = `${(answer.ms / 1000).toFixed(1)}s`;
        return gained ? `✅ <@${userId}> **+${gained}** (${time})` : `❌ <@${userId}> (${LETTERS[answer.choice]})`;
      });

    return {
      embeds: [
        new EmbedBuilder()
          .setColor(EMBED_COLOR)
          .setTitle(`🎧 Round ${round.number}/${total}`)
          .setDescription(
            `It was **[${cleanTitle(round.track.title)}](${round.track.url})**\n\n` +
              (results.length > 0 ? results.join("\n") : "Nobody answered. 🦗"),
          ),
      ],
      components: [this.choiceRow(round, true)],
    };
  }

  private choiceRow(round: Round, reveal = false) {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      round.choices.map((title, i) =>
        new ButtonBuilder()
          .setCustomId(quizButtonId(round.number, i))
          .setLabel(`${LETTERS[i]} · ${title}`.slice(0, 80))
          .setStyle(reveal && i === round.correctIndex ? ButtonStyle.Success : ButtonStyle.Secondary)
          .setDisabled(reveal),
      ),
    );
  }

  /** Updates the "N answered" count at most once a second. */
  private scheduleRoundRender(game: Game, round: Round): void {
    if (round.renderPending) return;
    round.renderPending = true;
    setTimeout(() => {
      round.renderPending = false;
      if (!round.over) void this.editRound(game, round, this.renderRound(round, game.roundTracks.length));
    }, 1_000);
  }

  private async editRound(
    game: Game,
    round: Round,
    payload: ReturnType<QuizService["renderRound"]>,
  ): Promise<void> {
    if (!round.messageId) return;
    await game.interaction.webhook
      .editMessage(round.messageId, payload)
      .catch((error) => console.warn("⚠️ Couldn't update the quiz round message:", error));
  }

  private async post(game: Game, content: Parameters<ChatInputCommandInteraction["followUp"]>[0]) {
    await game.interaction.followUp(content).catch((error) => console.warn("⚠️ Couldn't post to the quiz:", error));
  }

  private listeners(game: Game) {
    return [...game.channel.members.values()].filter((member) => !member.user.bot);
  }

  private async cutClip(track: YtdlpTrack): Promise<Buffer | null> {
    try {
      return await this.clips.extract(track.url, {
        startSec: pickClipStart(track.durationSec),
        durationSec: QUIZ_CLIP_SEC,
        fadeOutSec: 1,
      });
    } catch (error) {
      console.warn(`⚠️ Quiz: couldn't cut a clip from "${track.title}":`, error);
      return null;
    }
  }

  /**
   * Songs to quiz on: a YouTube playlist's songs, or for anything else the
   * YouTube radio mix of the first result (so "90s rock" gives 90s rock).
   */
  private async buildPool(source: string): Promise<YtdlpTrack[]> {
    let tracks: YtdlpTrack[];
    if (isYouTubePlaylistUrl(source)) {
      tracks = await this.ytdlp.fetchPlaylist(source, 100);
    } else {
      const seed = await this.ytdlp.resolveTrack(source);
      const videoId = extractVideoId(seed.url);
      if (!videoId) throw new Error("Couldn't find a YouTube song for that.");
      tracks = [seed, ...(await this.ytdlp.fetchRadioTracks(videoId, 50))];
    }

    const seen = new Set<string>();
    const pool = tracks.filter((track) => {
      const key = titleKey(track.title);
      const lengthOk = track.durationSec === 0 || (track.durationSec >= MIN_SONG_SEC && track.durationSec <= MAX_SONG_SEC);
      if (!key || seen.has(key) || !lengthOk) return false;
      seen.add(key);
      return true;
    });

    if (pool.length < QUIZ_CHOICES) {
      throw new Error(`Found only ${pool.length} usable songs; a quiz needs at least ${QUIZ_CHOICES}. Try a bigger playlist.`);
    }
    return pool;
  }

  private finish(guildId: string): void {
    const game = this.games.get(guildId);
    if (game?.round) game.round.over = true;
    this.games.delete(guildId);
    this.registry.forGuild(guildId).unlock();
  }
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}
