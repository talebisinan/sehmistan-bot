import { getVoiceConnection } from "@discordjs/voice";
import { PermissionsBitField, type VoiceBasedChannel, type VoiceState } from "discord.js";
import { sleep } from "../shared/format";
import type { JoinSoundStore } from "./JoinSoundStore";
import type { MusicServiceRegistry } from "./MusicServiceRegistry";

/** One intro per member per this long, so hopping in and out doesn't spam it. */
export const JOIN_SOUND_COOLDOWN_MS = 30_000;
/** Give the joiner's client a moment to connect, or they miss their own intro. */
const JOIN_SOUND_DELAY_MS = 1_000;

/**
 * Plays a member's join sound when they join a voice channel. If the bot is
 * already in that channel the clip plays over the music; if the bot isn't in
 * voice at all it hops in, plays it and leaves. Anywhere else, it stays quiet.
 */
export class JoinSoundService {
  private readonly lastPlayed = new Map<string, number>();

  constructor(
    private readonly store: JoinSoundStore,
    private readonly registry: MusicServiceRegistry,
    private readonly cooldownMs = JOIN_SOUND_COOLDOWN_MS,
    private readonly delayMs = JOIN_SOUND_DELAY_MS,
  ) {}

  handleVoiceStateUpdate(oldState: VoiceState, newState: VoiceState): void {
    // Fresh joins only: moves between channels (including /takewalk) don't count.
    if (oldState.channelId || !newState.channelId || !newState.channel) return;
    const member = newState.member;
    if (!member || member.user.bot) return;

    const key = `${newState.guild.id}:${member.id}`;
    const now = Date.now();
    if (now - (this.lastPlayed.get(key) ?? -Infinity) < this.cooldownMs) return;

    void this.play(newState.channel, member.id, () => this.lastPlayed.set(key, now)).catch((error) =>
      console.error(`❌ Join sound for ${member.user.tag} failed:`, error),
    );
  }

  /**
   * Plays `userId`'s join sound in `channel` if the bot may: returns why not
   * otherwise. `onPlay` runs just before it starts.
   */
  async play(
    channel: VoiceBasedChannel,
    userId: string,
    onPlay: () => void = () => {},
  ): Promise<"played" | "none" | "busy" | "no-permission"> {
    const pcm = await this.store.getClip(channel.guild.id, userId);
    if (!pcm) return "none";

    const music = this.registry.forGuild(channel.guild.id);
    if (!this.canPlayIn(channel)) return "busy";

    if (!this.canJoinAndSpeak(channel)) return "no-permission";

    await sleep(this.delayMs);
    // They may have left already, or the bot got busy meanwhile.
    if (!channel.members.has(userId) || !this.canPlayIn(channel)) return "busy";

    const joining = music.getVoiceChannelId() === null;
    onPlay();
    await music.playClip(channel, pcm, { leaveAfter: joining });
    return "played";
  }

  /**
   * Whether Discord will let the bot in and hear it. Without View Channel (a
   * private channel), or in a full one, a join request is silently ignored and
   * would only fail after the 45 s connection timeout.
   */
  private canJoinAndSpeak(channel: VoiceBasedChannel): boolean {
    // Already in this channel: nothing to join.
    if (this.registry.forGuild(channel.guild.id).getVoiceChannelId() === channel.id) return true;
    const me = channel.guild.members.me;
    const permissions = me ? channel.permissionsFor(me) : null;
    if (!channel.joinable || !permissions?.has(PermissionsBitField.Flags.Speak)) return false;
    return !channel.full || permissions.has(PermissionsBitField.Flags.MoveMembers);
  }

  private canPlayIn(channel: VoiceBasedChannel): boolean {
    const music = this.registry.forGuild(channel.guild.id);
    // A quiz owns the voice connection.
    if (music.isLocked()) return false;
    const botChannel = music.getVoiceChannelId();
    if (botChannel) return botChannel === channel.id;
    // Not in voice for music, but connected for something else (a /takewalk).
    return !getVoiceConnection(channel.guild.id);
  }
}
