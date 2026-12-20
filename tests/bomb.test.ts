import { describe, expect, test } from "bun:test";
import { Collection, type ButtonInteraction, type ChatInputCommandInteraction, type VoiceBasedChannel } from "discord.js";
import { BombService } from "../src/services/BombService";
import type { MusicServiceRegistry } from "../src/services/MusicServiceRegistry";
import type { SpeechService } from "../src/services/SpeechService";
import { bombButtonId, parseBombButtonId, passTargets } from "../src/shared/bomb";

test("no passing straight back, unless there's nobody else", () => {
  expect(passTargets(["a", "b", "c"], "a", "b")).toEqual(["c"]);
  expect(passTargets(["a", "b"], "a", "b")).toEqual(["b"]);
  expect(passTargets(["a"], "a", null)).toEqual([]);
});

test("button IDs round-trip", () => {
  expect(parseBombButtonId(bombButtonId("1", "5"))).toEqual({ gameId: "1", targetId: "5" });
  expect(parseBombButtonId("bomba:1:join")).toBeNull();
});

describe("BombService", () => {
  function setup(ids = ["1", "2", "3"]) {
    let locked = false;
    const kicked: string[] = [];
    const edits: any[] = [];
    const whispers: string[] = [];
    const replies: any[] = [];
    const music = {
      isLocked: () => locked,
      lock: () => void (locked = true),
      unlock: () => void (locked = false),
      getVoiceChannelId: () => "vc",
      playClip: async () => {},
    };
    const channel = {
      id: "vc",
      guild: { id: "g", members: { cache: new Map() }, roles: { cache: new Map() }, channels: { cache: new Map() } },
      members: new Collection<string, any>(),
    };
    channel.members.set("9", { id: "9", user: { bot: true } });
    for (const id of ids) {
      channel.members.set(id, {
        id,
        displayName: `Kisi${id}`,
        user: { bot: false },
        voice: { channelId: "vc", disconnect: async () => void kicked.push(id) },
        toString: () => `<@${id}>`,
      });
    }
    const service = new BombService(
      { forGuild: () => music } as unknown as MusicServiceRegistry,
      { isAvailable: () => false } as unknown as SpeechService,
      () => 0.15,
    );
    const interaction = {
      id: "77",
      user: { id: "1" },
      reply: async (payload: unknown) => void replies.push(payload),
      editReply: async (payload: unknown) => void edits.push(payload),
    } as unknown as ChatInputCommandInteraction;
    const pass = (userId: string, targetId: string) =>
      service.pass(
        {
          guildId: "g",
          user: { id: userId },
          reply: async ({ content }: { content: string }) => void whispers.push(content),
          update: async (payload: unknown) => void edits.push(payload),
        } as unknown as ButtonInteraction,
        "77",
        targetId,
      );
    const vc = channel as unknown as VoiceBasedChannel;
    const holder = () => /<@(\d+)>/.exec(edits.at(-1).embeds[0].data.description)![1]!;
    const start = () => service.start(interaction, vc);
    return { service, vc, start, pass, replies, holder, edits, whispers, kicked, isLocked: () => locked };
  }

  test("a full game: everyone plays right away, and only the last holder is thrown out", async () => {
    const t = setup();
    expect(t.service.refusal(t.vc)).toBeNull();
    await t.start();
    // Everyone is pinged, except the bot.
    expect([...t.replies[0].allowedMentions.users].sort()).toEqual(["1", "2", "3"]);
    expect(t.service.refusal(t.vc)).toContain("Zaten bir bomba var");
    await Bun.sleep(20);
    expect(t.isLocked()).toBe(true);

    const first = t.holder();
    const [second, third] = ["1", "2", "3"].filter((id) => id !== first) as [string, string];
    await t.pass(second, third);
    expect(t.whispers.at(-1)).toContain("sende değil");
    await t.pass("stranger", third);
    expect(t.whispers.at(-1)).toContain("Bu oyunda yoksun");
    await t.pass(first, second);
    expect(t.holder()).toBe(second);
    await t.pass(second, first);
    expect(t.whispers.at(-1)).toContain("Ona atamazsın");
    await t.pass(second, third);

    await Bun.sleep(1_200);
    expect(t.kicked).toEqual([third]);
    expect(t.edits.at(-1).embeds[0].data.description).toContain("2 kez");
    expect(t.isLocked()).toBe(false);
    expect(t.service.refusal(t.vc)).toBeNull();
  });

  test("it takes two people; bots don't count", () => {
    const t = setup(["1"]);
    expect(t.service.refusal(t.vc)).toContain("Tek başına");
  });
});
