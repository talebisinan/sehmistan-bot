import { describe, expect, test } from "bun:test";
import type { VoiceBasedChannel } from "discord.js";
import { PlayCommand } from "../src/commands/PlayCommand";
import { MusicService, type QueueItem } from "../src/services/MusicService";
import type { PlayableTrackResolver } from "../src/services/PlayableTrackResolver";
import type { VoiceGuard } from "../src/services/VoiceGuard";
import type { YtdlpService } from "../src/services/YtdlpService";
import { musicSearchId, parseMusicSearchId } from "../src/shared/musicSearch";

function setup() {
  const resolver = {
    resolveCollection: async (q: string) =>
      q === "list" ? { tracks: ["a", "b"].map((t) => ({ url: t, title: t, durationSec: 60 })) } : null,
    resolveTrack: async (q: string) => ({ url: q, title: q, durationSec: 60 }),
  } as unknown as PlayableTrackResolver;
  const music = new MusicService(resolver, {} as YtdlpService);
  const internals = music as unknown as { ensurePlayback(): Promise<void>; currentSong: QueueItem | null };
  internals.ensurePlayback = async () => {};
  return { music, internals, channel: {} as VoiceBasedChannel };
}

describe("a filter for one song", () => {
  test("sticks to that song; songs without one stay normal", async () => {
    const { music, channel } = setup();
    await music.play(channel, "x", "me", "demon");
    await music.play(channel, "y", "me");
    await music.play(channel, "list", "me", "missile");
    expect(music.getQueue().map((s) => s.filter)).toEqual(["demon", undefined, "missile", "missile"]);
    expect(music.getFilter()).toBe("off");
  });

  test("is what counts while it plays, and /filter overrides it", () => {
    const { music, internals } = setup();
    internals.currentSong = { url: "x", title: "x", requestedBy: "me", filter: "demon" };
    expect(music.getFilter()).toBe("demon");
    music.setFilter("off");
    expect(music.getFilter()).toBe("off");
    music.setFilter("cave");
    internals.currentSong = { url: "y", title: "y", requestedBy: "me" };
    expect(music.getFilter()).toBe("cave");
  });
});

test("/p asks for a filter but doesn't require it", () => {
  const options = new PlayCommand({} as VoiceGuard).data.toJSON().options!;
  expect(options.map((o) => [o.name, o.required ?? false])).toEqual([["query", true], ["filter", false]]);
});

test("/pl dropdown IDs carry the filter", () => {
  expect(parseMusicSearchId(musicSearchId())).toEqual({});
  expect(parseMusicSearchId(musicSearchId("8d"))).toEqual({ filter: "8d" });
  expect(parseMusicSearchId("music-search:nonsense")).toEqual({});
  expect(parseMusicSearchId("np:filter")).toBeNull();
});
