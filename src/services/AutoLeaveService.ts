import { getVoiceConnection, VoiceConnectionStatus } from "@discordjs/voice";
import type { Guild, VoiceState } from "discord.js";
import type { MusicServiceRegistry } from "./MusicServiceRegistry";

export const AUTO_LEAVE_DELAY_MS = 30_000;

/**
 * Leaves voice once no humans are left in the bot's channel for
 * {@link AUTO_LEAVE_DELAY_MS}, so it doesn't keep streaming to nobody. Covers
 * both music playback and the connection a `/takewalk` leaves behind.
 */
export class AutoLeaveService {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly music: MusicServiceRegistry,
    private readonly delayMs = AUTO_LEAVE_DELAY_MS,
  ) {}

  handleVoiceStateUpdate(oldState: VoiceState, newState: VoiceState): void {
    // Only changes to who is in which channel matter, not mute/deafen toggles.
    if (oldState.channelId === newState.channelId) return;
    this.check(newState.guild);
  }

  /** Cancels all pending leaves (used on shutdown). */
  clear(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  private check(guild: Guild): void {
    if (this.isAlone(guild)) {
      if (this.timers.has(guild.id)) return;
      const timer = setTimeout(() => this.leaveIfStillAlone(guild), this.delayMs);
      this.timers.set(guild.id, timer);
    } else {
      this.cancel(guild.id);
    }
  }

  private isAlone(guild: Guild): boolean {
    const channel = guild.members.me?.voice.channel;
    if (!channel) return false;
    return !channel.members.some((member) => !member.user.bot);
  }

  private leaveIfStillAlone(guild: Guild): void {
    this.timers.delete(guild.id);
    if (!this.isAlone(guild)) return;

    console.log(`👋 Everyone left voice in ${guild.name} — leaving`);
    this.music.forGuild(guild.id).disconnect();

    const connection = getVoiceConnection(guild.id);
    if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) {
      connection.destroy();
    }
  }

  private cancel(guildId: string): void {
    const timer = this.timers.get(guildId);
    if (!timer) return;
    clearTimeout(timer);
    this.timers.delete(guildId);
  }
}
