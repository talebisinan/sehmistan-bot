/** Pure `/mahkeme` rules and lines. No Discord or I/O. */

export const TRIAL_PREFIX = "mahkeme:";
export const CRIME_MAX_CHARS = 150;

export type Vote = "guilty" | "innocent";

/** One angry person can't convict anyone: it takes a majority of at least two. */
export const MIN_GUILTY_VOTES = 2;

export function countVotes(votes: ReadonlyMap<string, Vote>): { guilty: string[]; innocent: string[] } {
  const by = (vote: Vote) => [...votes].filter(([, v]) => v === vote).map(([userId]) => userId);
  return { guilty: by("guilty"), innocent: by("innocent") };
}

/** A tie goes to the accused. */
export function isConvicted(votes: ReadonlyMap<string, Vote>): boolean {
  const { guilty, innocent } = countVotes(votes);
  return guilty.length >= MIN_GUILTY_VOTES && guilty.length > innocent.length;
}

export interface Sentence {
  kind: "exile" | "prison" | "shame";
  /** Read out by the judge and shown in the verdict. */
  text: string;
}

const EXILE: Sentence = { kind: "exile", text: "Üç durak sürgün!" };
const PRISON: Sentence = { kind: "prison", text: "Ses kanalından derhal ihraç!" };
const SHAMES = [
  "Herkesin önünde yüksek sesle özür dileyecek!",
  "Bir şarkının nakaratını sonuna kadar söyleyecek!",
  "Beş dakika boyunca herkese efendim diye hitap edecek!",
  "Kanaldaki herkese tek tek iltifat edecek!",
  "Bir sonraki oyunda herkese çay ısmarlayacak!",
];

/** Exile and prison only when the bot is able to carry them out. */
export function pickSentence(can: { exile: boolean; prison: boolean }, random: () => number = Math.random): Sentence {
  const shame: Sentence = { kind: "shame", text: SHAMES[Math.floor(random() * SHAMES.length)]! };
  const options = [...(can.exile ? [EXILE] : []), ...(can.prison ? [PRISON] : []), shame];
  return options[Math.floor(random() * options.length)]!;
}

/** `mahkeme:<trial>:<vote>` — the trial ID makes old buttons harmless. */
export function trialButtonId(trialId: string, vote: Vote): string {
  return `${TRIAL_PREFIX}${trialId}:${vote}`;
}

export function parseTrialButtonId(customId: string): { trialId: string; vote: Vote } | null {
  const match = /^mahkeme:(\d+):(guilty|innocent)$/.exec(customId);
  return match ? { trialId: match[1]!, vote: match[2] as Vote } : null;
}
