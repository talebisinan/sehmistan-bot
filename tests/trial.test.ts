import { describe, expect, test } from "bun:test";
import { Collection, type ButtonInteraction, type ChatInputCommandInteraction, type GuildMember, type VoiceBasedChannel } from "discord.js";
import type { MusicServiceRegistry } from "../src/services/MusicServiceRegistry";
import type { SpeechService } from "../src/services/SpeechService";
import { TrialService } from "../src/services/TrialService";
import type { WalkService } from "../src/services/WalkService";
import { isConvicted, parseTrialButtonId, pickSentence, trialButtonId, type Vote } from "../src/shared/trial";

const votes = (...list: Vote[]) => new Map(list.map((vote, i) => [String(i), vote]));

test("a conviction takes a majority of at least two", () => {
  expect(isConvicted(votes())).toBe(false);
  expect(isConvicted(votes("guilty"))).toBe(false);
  expect(isConvicted(votes("guilty", "guilty"))).toBe(true);
  expect(isConvicted(votes("guilty", "guilty", "innocent"))).toBe(true);
  expect(isConvicted(votes("guilty", "guilty", "innocent", "innocent"))).toBe(false);
});

test("sentences the bot can't carry out are never given", () => {
  for (let r = 0; r < 1; r += 0.05) {
    expect(pickSentence({ exile: false, prison: false }, () => r).kind).toBe("shame");
    expect(pickSentence({ exile: false, prison: true }, () => r).kind).not.toBe("exile");
  }
});

test("button IDs round-trip", () => {
  expect(parseTrialButtonId(trialButtonId("42", "guilty"))).toEqual({ trialId: "42", vote: "guilty" });
  expect(parseTrialButtonId("mahkeme:42:maybe")).toBeNull();
});

describe("TrialService", () => {
  function setup({ locked = false } = {}) {
    const said: string[] = [];
    const posts: string[] = [];
    const edits: any[] = [];
    let kicks = 0;
    const channel = {
      id: "vc",
      guild: { id: "g", members: { me: {}, cache: new Map() }, roles: { cache: new Map() }, channels: { cache: new Map() } },
      permissionsFor: () => ({ has: () => true }),
      members: new Collection<string, any>(),
    };
    const person = (id: string, bot = false) => ({
      id,
      displayName: `Kisi${id}`,
      user: { bot },
      voice: { channelId: "vc", disconnect: async () => void kicks++ },
      toString: () => `<@${id}>`,
    });
    for (const id of ["1", "2", "3"]) channel.members.set(id, person(id));
    channel.members.set("9", person("9", true));

    const speech = {
      perform: async (_: unknown, produce: () => Promise<Buffer>) => (await produce(), "spoken"),
      synthesize: async (line: string) => (said.push(line), Buffer.alloc(4)),
    };
    const service = new TrialService(
      { forGuild: () => ({ isLocked: () => locked }) } as unknown as MusicServiceRegistry,
      speech as unknown as SpeechService,
      { getWalkableChannels: () => [] } as unknown as WalkService,
      60,
    );
    const interaction = {
      id: "77",
      user: { tag: "a", toString: () => "<@1>" },
      reply: async () => {},
      editReply: async (payload: unknown) => void edits.push(payload),
      followUp: async ({ content }: { content: string }) => void posts.push(content),
    } as unknown as ChatInputCommandInteraction;
    const vc = channel as unknown as VoiceBasedChannel;
    const accused = channel.members.get("2") as GuildMember;
    const whispers: string[] = [];
    const vote = (userId: string, choice: Vote, trialId = "77") =>
      service.vote(
        {
          guildId: "g",
          user: { id: userId },
          reply: async ({ content }: { content: string }) => void whispers.push(content),
          update: async () => {},
        } as unknown as ButtonInteraction,
        trialId,
        choice,
      );
    const title = () => edits.at(-1).embeds[0].data.title as string;
    return { service, interaction, vc, accused, channel, vote, whispers, said, posts, title, kicks: () => kicks };
  }

  test("a full trial: charge, votes, verdict, and no retrial straight away", async () => {
    const t = setup();
    expect(t.service.refusal(t.accused, t.vc)).toBeNull();
    await t.service.start(t.interaction, t.vc, t.accused, "çay içmemek");
    expect(t.service.refusal(t.accused, t.vc)).toContain("başka bir davaya");
    await t.vote("1", "guilty");
    await t.vote("2", "innocent");
    await t.vote("3", "guilty");
    await Bun.sleep(20); // sooner than the voting time: everyone has voted
    expect(t.said[0]).toContain("Sanık: Kisi2. Suçu: çay içmemek");
    expect(t.said[1]).toContain("suçlu bulunmuştur");
    expect(t.title()).toContain("SUÇLU");
    // Prison or something embarrassing: there's nowhere to exile anyone to.
    expect(t.posts.length).toBe(t.kicks());
    expect(t.service.refusal(t.accused, t.vc)).toContain("daha yeni yargılandı");
  });

  test("outsiders and old buttons don't count; without a majority it's an acquittal", async () => {
    const t = setup();
    await t.service.start(t.interaction, t.vc, t.accused, "x");
    await t.vote("stranger", "guilty");
    await t.vote("3", "guilty", "76");
    await t.vote("1", "guilty");
    expect(t.whispers).toHaveLength(2);
    await Bun.sleep(90);
    expect(t.title()).toContain("BERAAT");
    expect(t.kicks()).toBe(0);
  });

  test("bots, people elsewhere and running games are refused", () => {
    const t = setup();
    expect(t.service.refusal(t.channel.members.get("9"), t.vc)).toContain("Bot");
    const elsewhere = { ...t.channel.members.get("3"), voice: { channelId: null } } as GuildMember;
    expect(t.service.refusal(elsewhere, t.vc)).toContain("kanalında değil");
    const busy = setup({ locked: true });
    expect(busy.service.refusal(busy.accused, busy.vc)).toContain("oyun");
  });
});
