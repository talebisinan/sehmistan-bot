import type {
  ChatInputCommandInteraction,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from "discord.js";
import type { SlashCommand } from "../core/SlashCommand";
import type { MusicServiceRegistry } from "../services/MusicServiceRegistry";
import type { VoiceGuard } from "../services/VoiceGuard";

/**
 * Indexes the slash commands by name and dispatches interactions to them.
 * Resolving the guild member and the guild's music service lives here once;
 * thrown errors are reported to the user by {@link Bot}.
 */
export class CommandRegistry {
  private readonly commands = new Map<string, SlashCommand>();

  constructor(
    commands: SlashCommand[],
    private readonly voice: VoiceGuard,
    private readonly music: MusicServiceRegistry,
  ) {
    for (const command of commands) {
      this.commands.set(command.data.name, command);
    }
  }

  /** JSON bodies for slash-command registration with Discord. */
  toJSON(): RESTPostAPIChatInputApplicationCommandsJSONBody[] {
    return [...this.commands.values()].map((command) => command.data.toJSON());
  }

  async dispatch(interaction: ChatInputCommandInteraction): Promise<void> {
    const command = this.commands.get(interaction.commandName);
    if (!command) return;

    const member = await this.voice.resolveMember(interaction);
    if (!member) return;

    const music = this.music.forGuild(interaction.guildId!);
    await command.execute({ interaction, member, music });
  }
}
