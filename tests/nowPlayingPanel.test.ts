import { describe, expect, test } from "bun:test";
import type { ChatInputCommandInteraction } from "discord.js";
import { MusicService, type QueueItem } from "../src/services/MusicService";
import type { MusicServiceRegistry } from "../src/services/MusicServiceRegistry";
import { NowPlayingPanelService } from "../src/services/NowPlayingPanelService";
import type { PlayableTrackResolver } from "../src/services/PlayableTrackResolver";
import type { YtdlpService } from "../src/services/YtdlpService";
import {
  nextLoopMode,
  panelFingerprint,
  PANEL_IDS,
  renderPanel,
} from "../src/shared/nowPlayingPanel";

function song(title: string, durationSec = 200): QueueItem {
  return { url: `https://www.youtube.com/watch?v=${title}`, title, requestedBy: "tester", durationSec };
}

/** A MusicService with a song "playing" 50 s in, without voice. */
function playingService(queue: string[] = []) {
  const music = new MusicService({} as PlayableTrackResolver, {} as YtdlpService);
  const internals = music as unknown as Record<string, unknown>;
  internals.queue = queue.map((title) => song(title));
  internals.currentSong = song("current");
  internals.currentResource = { playbackDuration: 50_000 };
  internals.isPlaying = true;
  internals.connection = { joinConfig: { channelId: "vc1" } };
  return music;
}

const buttonsOf = (payload: ReturnType<typeof renderPanel>) =>
  payload.components[0]!.toJSON().components as Array<{ custom_id: string; disabled?: boolean; label?: string }>;

describe("renderPanel", () => {
  test("shows the song, position and next up", () => {
    const embed = renderPanel(playingService(["next", "later"])).embeds[0]!.toJSON();
    expect(embed.title).toBe("▶️ Now Playing");
    expect(embed.description).toContain("current");
    expect(embed.description).toContain("`0:50`");
    expect(embed.fields?.find((f) => f.name === "Up next")?.value).toContain("…and 1 more");
  });

  test("buttons are enabled while playing; shuffle needs two songs queued", () => {
    const one = buttonsOf(renderPanel(playingService(["a"])));
    expect(one.find((b) => b.custom_id === PANEL_IDS.skip)?.disabled).toBe(false);
    expect(one.find((b) => b.custom_id === PANEL_IDS.shuffle)?.disabled).toBe(true);
    const two = buttonsOf(renderPanel(playingService(["a", "b"])));
    expect(two.find((b) => b.custom_id === PANEL_IDS.shuffle)?.disabled).toBe(false);
  });

  test("ended disables everything", () => {
    const payload = renderPanel(playingService(), "ended");
    expect(payload.embeds[0]!.toJSON().title).toBe("👋 Left voice");
    expect(buttonsOf(payload).every((b) => b.disabled)).toBe(true);
  });

  test("the filter picker marks the current filter", () => {
    const music = playingService();
    (music as unknown as { filter: string }).filter = "nightcore";
    const select = renderPanel(music).components[1]!.toJSON().components[0] as {
      options: Array<{ value: string; default?: boolean }>;
    };
    expect(select.options.find((o) => o.default)?.value).toBe("nightcore");
  });

  test("fingerprint is stable and notices changes", () => {
    const music = playingService(["a"]);
    expect(panelFingerprint(renderPanel(music))).toBe(panelFingerprint(renderPanel(music)));
    const before = panelFingerprint(renderPanel(music));
    music.setLoopMode("queue");
    expect(panelFingerprint(renderPanel(music))).not.toBe(before);
  });
});

test("loop button cycles off → queue → song → off", () => {
  expect(nextLoopMode("off")).toBe("queue");
  expect(nextLoopMode("queue")).toBe("track");
  expect(nextLoopMode("track")).toBe("off");
});

describe("NowPlayingPanelService", () => {
  function fakeMessage(id: string) {
    const message = {
      id,
      edits: 0,
      deleted: false,
      edit: async () => void message.edits++,
      delete: async () => void (message.deleted = true),
    };
    return message;
  }

  function setup() {
    const music = playingService(["a"]);
    const registry = { forGuild: () => music } as unknown as MusicServiceRegistry;
    const service = new NowPlayingPanelService(registry);
    const show = async (message: ReturnType<typeof fakeMessage>) =>
      service.show({
        guildId: "g1",
        reply: async () => ({ resource: { message } }),
      } as unknown as ChatInputCommandInteraction);
    return { music, service, show };
  }

  test("a new panel deletes the old one", async () => {
    const { service, show } = setup();
    const first = fakeMessage("m1");
    const second = fakeMessage("m2");
    await show(first);
    await show(second);
    expect(first.deleted).toBe(true);
    expect(service.isPanel("g1", "m2")).toBe(true);
    service.clear();
  });

  test("edits only when something changed, and freezes after leaving voice", async () => {
    const { music, service, show } = setup();
    const message = fakeMessage("m1");
    await show(message);

    await service.refresh("g1");
    expect(message.edits).toBe(0);

    music.setLoopMode("track");
    await service.refresh("g1");
    expect(message.edits).toBe(1);

    (music as unknown as { connection: null }).connection = null;
    await service.refresh("g1");
    expect(message.edits).toBe(2);
    expect(service.isPanel("g1", "m1")).toBe(false);
  });
});

test("/np with the bot out of voice answers privately instead of posting a panel", async () => {
  const music = new MusicService({} as PlayableTrackResolver, {} as YtdlpService);
  const service = new NowPlayingPanelService({ forGuild: () => music } as unknown as MusicServiceRegistry);
  let reply: { content?: string; flags?: unknown } = {};
  await service.show({
    guildId: "g1",
    reply: async (payload: typeof reply) => void (reply = payload),
  } as unknown as ChatInputCommandInteraction);
  expect(reply.content).toContain("Nothing is playing");
  expect(service.isPanel("g1", "anything")).toBe(false);
});
