import type { ButtonInteraction } from "discord.js";
import type { ButtonHandler } from "../core/interactions";
import type { QuizService } from "../services/QuizService";
import { parseQuizButtonId, QUIZ_PREFIX } from "../shared/quiz";

/** A/B/C/D answers in a `/quiz` round. */
export class QuizAnswerButtonHandler implements ButtonHandler {
  constructor(private readonly quiz: QuizService) {}

  matches(customId: string): boolean {
    return customId.startsWith(QUIZ_PREFIX);
  }

  async handle(interaction: ButtonInteraction): Promise<void> {
    const parsed = parseQuizButtonId(interaction.customId);
    if (!parsed) return;
    await this.quiz.answer(interaction, parsed.round, parsed.choice);
  }
}
