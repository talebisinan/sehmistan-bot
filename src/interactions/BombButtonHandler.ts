import type { ButtonInteraction } from "discord.js";
import type { ButtonHandler } from "../core/interactions";
import type { BombService } from "../services/BombService";
import { BOMB_PREFIX, parseBombButtonId } from "../shared/bomb";

/** The buttons that pass the bomb in `/bomba`. */
export class BombButtonHandler implements ButtonHandler {
  constructor(private readonly bombs: BombService) {}

  matches(customId: string): boolean {
    return customId.startsWith(BOMB_PREFIX);
  }

  async handle(interaction: ButtonInteraction): Promise<void> {
    const parsed = parseBombButtonId(interaction.customId);
    if (!parsed) return;
    await this.bombs.pass(interaction, parsed.gameId, parsed.targetId);
  }
}
