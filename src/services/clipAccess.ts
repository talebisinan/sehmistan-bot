import { getVoiceConnection } from "@discordjs/voice";
import { PermissionsBitField, type VoiceBasedChannel } from "discord.js";
import type { MusicServiceRegistry } from "./MusicServiceRegistry";

export type ClipAccess = "ok" | "busy" | "no-permission";

/** Whether the bot may play a clip (join sound, speech) in `channel` right now. */
export function clipAccess(registry: MusicServiceRegistry, channel: VoiceBasedChannel): ClipAccess {
  const music = registry.forGuild(channel.guild.id);
  // A quiz owns the voice connection.
  if (music.isLocked()) return "busy";

  const botChannel = music.getVoiceChannelId();
  // Already in this channel: nothing to join.
  if (botChannel) return botChannel === channel.id ? "ok" : "busy";
  // Not in voice for music, but connected for something else (a /takewalk).
  if (getVoiceConnection(channel.guild.id)) return "busy";
  return canJoinAndSpeak(channel) ? "ok" : "no-permission";
}

/**
 * Whether Discord will let the bot in and hear it. Without View Channel (a
 * private channel), or in a full one, a join request is silently ignored and
 * would only fail after the 45 s connection timeout.
 */
function canJoinAndSpeak(channel: VoiceBasedChannel): boolean {
  const me = channel.guild.members.me;
  const permissions = me ? channel.permissionsFor(me) : null;
  if (!channel.joinable || !permissions?.has(PermissionsBitField.Flags.Speak)) return false;
  return !channel.full || permissions.has(PermissionsBitField.Flags.MoveMembers);
}
