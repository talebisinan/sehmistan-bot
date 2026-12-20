import { afterAll, describe, expect, spyOn, test } from "bun:test";
import type { ChatInputCommandInteraction, GuildMember } from "discord.js";
import { HaberCommand } from "../src/commands/HaberCommand";
import type { CommandContext } from "../src/core/SlashCommand";
import { LeylaClient } from "../src/services/LeylaClient";
import type { MusicServiceRegistry } from "../src/services/MusicServiceRegistry";
import { SpeechService } from "../src/services/SpeechService";
import { NEWS_TITLES, newsReport } from "../src/shared/news";

test("the headline goes inside the report, with punctuation", () => {
  expect(newsReport("Ahmet oyunu sattı")).toBe("Evet, şu anda olay yerindeyim. Ahmet oyunu sattı! Gelişmeler az sonra.");
  expect(newsReport("Gerçekten mi?")).toContain("Gerçekten mi? Gelişmeler");
});

test("/haber has either title, at random", async () => {
  const titles = new Set<string>();
  const interaction = {
    options: { getString: () => "deneme" },
    reply: async ({ embeds }: any) => void titles.add(embeds[0].data.title),
    followUp: async () => {},
  } as unknown as ChatInputCommandInteraction;
  const member = { voice: { channel: null } } as unknown as GuildMember;
  const command = new HaberCommand({} as SpeechService);
  for (let i = 0; i < 60; i++) await command.execute({ interaction, member } as CommandContext);
  expect([...titles].sort()).toEqual([...NEWS_TITLES].sort());
});

describe("Leyla", () => {
  const server = Bun.serve({
    port: 0,
    fetch: async (request) =>
      (await request.text()) === "bozuk" ? new Response("nothing to say", { status: 400 }) : new Response(Buffer.alloc(40_000)),
  });
  afterAll(() => server.stop(true));
  const leyla = new LeylaClient(server.url.origin);

  test("speaks, or says why not", async () => {
    expect((await leyla.speak("merhaba")).length).toBe(40_000);
    expect(leyla.speak("bozuk")).rejects.toThrow("400");
  });

  test("when she can't, the bot's own voice reports", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    const service = new SpeechService({} as MusicServiceRegistry, "/nowhere", null, leyla);
    const own: string[] = [];
    (service as any).synthesizeWithPiper = async (text: string) => {
      own.push(text);
      throw new Error("stop here: no ffmpeg in tests");
    };
    expect(service.synthesizeReport("bozuk")).rejects.toThrow("stop here");
    await Bun.sleep(50);
    expect(own).toEqual(["bozuk"]);
    error.mockRestore();
  });
});
