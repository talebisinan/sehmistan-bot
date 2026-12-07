import { describe, expect, test } from "bun:test";
import type { ButtonInteraction } from "discord.js";
import type { MusicServiceRegistry } from "../src/services/MusicServiceRegistry";
import { QuizService } from "../src/services/QuizService";
import type { ClipExtractor } from "../src/services/ClipExtractor";
import type { YtdlpService } from "../src/services/YtdlpService";
import {
  buildChoices,
  cleanTitle,
  formatScoreboard,
  parseQuizButtonId,
  pickClipStart,
  quizButtonId,
  scoreRound,
  titleKey,
} from "../src/shared/quiz";

describe("cleanTitle", () => {
  test.each([
    ["Tarkan - Şımarık (Official Video)", "Tarkan - Şımarık"],
    ["Daft Punk - One More Time [Official Video]", "Daft Punk - One More Time"],
    ["Queen – Bohemian Rhapsody (Remastered 2011) | Lyrics", "Queen – Bohemian Rhapsody"],
    ["Sezen Aksu - Firuze - Official Music Video", "Sezen Aksu - Firuze"],
    ["Artist - Song - Lyric Video", "Artist - Song"],
    ["Song Title", "Song Title"],
    ["(Official Video)", "(Official Video)"],
  ])("%p → %p", (input, expected) => {
    expect(cleanTitle(input)).toBe(expected);
  });

  test("titleKey matches re-uploads of the same song", () => {
    expect(titleKey("Tarkan - Şımarık (Official Video)")).toBe(titleKey("TARKAN - ŞIMARIK [HD]"));
  });
});

describe("pickClipStart", () => {
  test("lands 25–60% in and leaves room for the clip", () => {
    for (const r of [0, 0.5, 0.999]) {
      const start = pickClipStart(200, 15, () => r);
      expect(start).toBeGreaterThanOrEqual(50);
      expect(start).toBeLessThanOrEqual(120);
    }
  });

  test("short and unknown-length songs", () => {
    expect(pickClipStart(16, 15)).toBe(0);
    expect(pickClipStart(0, 15)).toBe(30);
    // Short enough that 60% would overrun the end.
    expect(pickClipStart(30, 15, () => 0.999) + 15).toBeLessThanOrEqual(30);
  });
});

describe("buildChoices", () => {
  const pool = ["A - One (Official Video)", "B - Two", "C - Three", "D - Four", "E - Five"];

  test("four distinct cleaned titles including the answer", () => {
    const { choices, correctIndex } = buildChoices(pool[0]!, pool);
    expect(choices).toHaveLength(4);
    expect(new Set(choices).size).toBe(4);
    expect(choices[correctIndex]).toBe("A - One");
  });

  test("never offers a re-upload of the answer as a wrong choice", () => {
    const { choices } = buildChoices("A - One", ["A - ONE [HD]", "B - Two", "C - Three", "D - Four"]);
    expect(choices.filter((c) => titleKey(c) === titleKey("A - One"))).toHaveLength(1);
  });
});

describe("scoring", () => {
  test("fastest right answer gets 2, other right answers 1, wrong 0", () => {
    const answers = new Map([
      ["slow", { choice: 1, ms: 9000 }],
      ["wrong", { choice: 0, ms: 1000 }],
      ["fast", { choice: 1, ms: 3000 }],
    ]);
    expect(scoreRound(answers, 1)).toEqual(new Map([["fast", 2], ["slow", 1]]));
  });

  test("scoreboard ranks with medals", () => {
    const board = formatScoreboard(new Map([["a", 1], ["b", 5], ["c", 3]]));
    expect(board.split("\n")).toEqual([
      "🥇 <@b> — **5** pts",
      "🥈 <@c> — **3** pts",
      "🥉 <@a> — **1** pt",
    ]);
    expect(formatScoreboard(new Map())).toContain("Nobody");
  });

  test("button IDs round-trip", () => {
    expect(parseQuizButtonId(quizButtonId(3, 2))).toEqual({ round: 3, choice: 2 });
    expect(parseQuizButtonId("quiz:x:1")).toBeNull();
  });
});

describe("QuizService rounds", () => {
  /** A quiz with one round open, two listeners in voice, and no Discord. */
  function openRound() {
    const music = { unlock: () => {} };
    const service = new QuizService(
      { forGuild: () => music } as unknown as MusicServiceRegistry,
      {} as YtdlpService,
      {} as ClipExtractor,
    );
    const listeners = new Map([
      ["u1", { user: { bot: false } }],
      ["u2", { user: { bot: false } }],
      ["bot", { user: { bot: true } }],
    ]);
    const round = {
      number: 1,
      choices: ["A", "B", "C", "D"],
      correctIndex: 2,
      answers: new Map(),
      startedAt: Date.now(),
      end: new AbortController(),
      over: false,
      messageId: null,
      renderPending: false,
    };
    const game = {
      channel: { id: "vc1", members: listeners },
      roundTracks: [{}],
      round,
      stop: new AbortController(),
    };
    (service as unknown as { games: Map<string, unknown> }).games.set("g1", game);

    const replies: string[] = [];
    const click = (userId: string, roundNumber: number, choice: number) =>
      service.answer(
        {
          guildId: "g1",
          user: { id: userId },
          reply: async ({ content }: { content: string }) => void replies.push(content),
        } as unknown as ButtonInteraction,
        roundNumber,
        choice,
      );
    return { service, round, replies, click };
  }

  test("one answer per player; the round ends once every listener answered", async () => {
    const { round, replies, click } = openRound();
    await click("u1", 1, 2);
    await click("u1", 1, 0);
    expect(round.answers.get("u1")?.choice).toBe(2);
    expect(replies[1]).toContain("already picked **C**");
    expect(round.end.signal.aborted).toBe(false);

    await click("u2", 1, 1);
    expect(round.end.signal.aborted).toBe(true);
  });

  test("stale rounds and people outside voice can't answer", async () => {
    const { round, replies, click } = openRound();
    await click("u1", 0, 2);
    await click("stranger", 1, 2);
    expect(round.answers.size).toBe(0);
    expect(replies[0]).toContain("round is over");
    expect(replies[1]).toContain("Join <#vc1>");
  });

  test("stop ends the round and the game", () => {
    const { service, round } = openRound();
    expect(service.stop("g1")).toBe(true);
    expect(round.end.signal.aborted).toBe(true);
    expect(service.stop("nope")).toBe(false);
  });
});
