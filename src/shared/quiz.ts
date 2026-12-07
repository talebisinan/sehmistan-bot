/** Pure music-quiz logic: titles, clip timing, choices, scoring. No Discord or I/O. */

export const QUIZ_CLIP_SEC = 15;
export const QUIZ_CHOICES = 4;
export const QUIZ_PREFIX = "quiz:";

type Random = () => number;

/** Unbracketed noise at the end of a title: "Song - Official Music Video". */
const TRAILING_NOISE =
  /\s[-–—]\s(official\s+)?(music\s+|lyric\s+)?(video|audio|lyrics?|visuali[sz]er|klip)\s*$/i;

/**
 * Makes a YouTube title readable as an answer: drops `(Official Video)`,
 * `[HD]`, `| Lyrics` and friends, keeping "Artist - Song".
 */
export function cleanTitle(title: string): string {
  const cleaned = title
    .replace(/\([^)]*\)|\[[^\]]*\]|【[^】]*】/g, " ")
    .replace(/\s[|｜].*$/, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(TRAILING_NOISE, "")
    .replace(/[\s\-–—:,]+$/, "")
    .trim();
  return cleaned || title.trim();
}

/**
 * Key for spotting the same song uploaded twice: case, accents and spacing
 * ignored ("ŞIMARIK" and "Şımarık" match, despite Turkish dotless ı).
 */
export function titleKey(title: string): string {
  return cleanTitle(title)
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * Where to start a round's clip: somewhere 25–60% into the song (usually past
 * the intro, often the chorus), always leaving room for the whole clip.
 */
export function pickClipStart(durationSec: number, clipSec = QUIZ_CLIP_SEC, random: Random = Math.random): number {
  if (durationSec <= 0) return 30; // unknown length
  const latest = durationSec - clipSec - 2;
  if (latest <= 0) return 0;
  const from = durationSec * 0.25;
  const to = Math.min(durationSec * 0.6, latest);
  if (to <= from) return Math.max(0, Math.floor(Math.min(from, latest)));
  return Math.floor(from + random() * (to - from));
}

export function shuffled<T>(items: readonly T[], random: Random = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

/**
 * The answer plus up to three other titles from the pool, shuffled. Returns
 * the cleaned titles and where the right one ended up.
 */
export function buildChoices(
  answer: string,
  pool: readonly string[],
  random: Random = Math.random,
): { choices: string[]; correctIndex: number } {
  const answerKey = titleKey(answer);
  const seen = new Set([answerKey]);
  const distractors: string[] = [];
  for (const title of shuffled(pool, random)) {
    const key = titleKey(title);
    if (seen.has(key)) continue;
    seen.add(key);
    distractors.push(cleanTitle(title));
    if (distractors.length === QUIZ_CHOICES - 1) break;
  }
  const choices = shuffled([cleanTitle(answer), ...distractors], random);
  return { choices, correctIndex: choices.indexOf(cleanTitle(answer)) };
}

export interface QuizAnswer {
  choice: number;
  /** Milliseconds after the round started. */
  ms: number;
}

/** One answer per player; the fastest correct answer gets a bonus point. */
export function scoreRound(
  answers: ReadonlyMap<string, QuizAnswer>,
  correctIndex: number,
): Map<string, number> {
  const correct = [...answers.entries()]
    .filter(([, answer]) => answer.choice === correctIndex)
    .sort((a, b) => a[1].ms - b[1].ms);
  return new Map(correct.map(([userId], i) => [userId, i === 0 ? 2 : 1]));
}

/** Players by score, highest first; ties keep the order they first scored. */
export function rankScores(scores: ReadonlyMap<string, number>): Array<[string, number]> {
  return [...scores.entries()].sort((a, b) => b[1] - a[1]);
}

const MEDALS = ["🥇", "🥈", "🥉"];

export function formatScoreboard(scores: ReadonlyMap<string, number>, limit = 10): string {
  const ranked = rankScores(scores);
  if (ranked.length === 0) return "Nobody scored. 🦗";
  return ranked
    .slice(0, limit)
    .map(([userId, points], i) => `${MEDALS[i] ?? `**${i + 1}.**`} <@${userId}> — **${points}** pt${points === 1 ? "" : "s"}`)
    .join("\n");
}

/** `quiz:<round>:<choice>` — the round number makes stale buttons harmless. */
export function quizButtonId(round: number, choice: number): string {
  return `${QUIZ_PREFIX}${round}:${choice}`;
}

export function parseQuizButtonId(customId: string): { round: number; choice: number } | null {
  const match = /^quiz:(\d+):(\d+)$/.exec(customId);
  return match ? { round: Number(match[1]), choice: Number(match[2]) } : null;
}
