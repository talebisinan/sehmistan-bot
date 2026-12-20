import type { ButtonInteraction } from "discord.js";
import type { ButtonHandler } from "../core/interactions";
import type { TrialService } from "../services/TrialService";
import { parseTrialButtonId, TRIAL_PREFIX } from "../shared/trial";

/** Guilty/innocent votes in a `/mahkeme` trial. */
export class TrialVoteButtonHandler implements ButtonHandler {
  constructor(private readonly trials: TrialService) {}

  matches(customId: string): boolean {
    return customId.startsWith(TRIAL_PREFIX);
  }

  async handle(interaction: ButtonInteraction): Promise<void> {
    const parsed = parseTrialButtonId(interaction.customId);
    if (!parsed) return;
    await this.trials.vote(interaction, parsed.trialId, parsed.vote);
  }
}
