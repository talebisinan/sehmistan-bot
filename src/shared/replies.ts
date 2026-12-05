import { MessageFlags } from "discord.js";
import type {
  ChatInputCommandInteraction,
  MessageComponentInteraction,
  ModalSubmitInteraction,
} from "discord.js";

export type RepliableInteraction =
  | ChatInputCommandInteraction
  | MessageComponentInteraction
  | ModalSubmitInteraction;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

/**
 * Logs the error and tells the user, choosing the right response method for
 * the interaction's state (fresh, deferred, or already answered). Never throws:
 * a failure to report (expired token, deleted message) is only logged, so it
 * can't turn into an unhandled rejection.
 */
export async function replyWithError(
  interaction: RepliableInteraction,
  error: unknown,
  context: string,
): Promise<void> {
  console.error(`${context}:`, error);
  const content = `❌ Error: ${errorMessage(error)}`;

  try {
    if (interaction.replied) {
      await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
    } else if (interaction.deferred) {
      await interaction.editReply({ content, components: [] });
    } else {
      await interaction.reply({ content, flags: MessageFlags.Ephemeral });
    }
  } catch (replyError) {
    console.error(`${context}: could not report the error to the user:`, replyError);
  }
}
