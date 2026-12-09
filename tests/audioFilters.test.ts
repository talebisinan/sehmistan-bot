import { describe, expect, test } from "bun:test";
import { MusicService, buildFfmpegArgs } from "../src/services/MusicService";
import type { PlayableTrackResolver } from "../src/services/PlayableTrackResolver";
import type { YtdlpService } from "../src/services/YtdlpService";
import {
  AUDIO_FILTERS,
  AUDIO_FILTER_NAMES,
  buildFilterChain,
  buildSpeechChain,
  isAudioFilter,
  pcmByteOffset,
} from "../src/shared/audioFilters";

describe("buildFilterChain", () => {
  test("no seek and no filter means no -af at all", () => {
    expect(buildFilterChain("off", 0)).toBeNull();
  });

  test("seeks with atrim before the effect", () => {
    expect(buildFilterChain("8d", 30)).toStartWith("atrim=start=30,asetpts=PTS-STARTPTS,aformat=");
  });

  test("every filter but off has a chain", () => {
    for (const name of AUDIO_FILTER_NAMES) {
      if (name !== "off") expect(buildFilterChain(name)).toBeTruthy();
    }
  });

  test("isAudioFilter", () => {
    expect(isAudioFilter("nightcore")).toBe(true);
    expect(isAudioFilter("toString")).toBe(false);
  });
});

describe("buildFfmpegArgs", () => {
  test("plain decode has no filter", () => {
    expect(buildFfmpegArgs(0, "pipe:1")).toEqual([
      "-i", "pipe:0", "-f", "s16le", "-ar", "48000", "-ac", "2", "-loglevel", "error", "pipe:1",
    ]);
  });

  test("raw input declares the PCM format before -i", () => {
    const args = buildFfmpegArgs(0, "pipe:1", "bassboost", true);
    expect(args.slice(0, 8)).toEqual(["-f", "s16le", "-ar", "48000", "-ac", "2", "-i", "pipe:0"]);
    expect(args).toContain("-af");
  });
});

test("pcmByteOffset aligns to whole sample frames", () => {
  expect(pcmByteOffset(1)).toBe(192_000);
  expect(pcmByteOffset(0.00001) % 4).toBe(0);
  expect(pcmByteOffset(-5)).toBe(0);
});

describe("MusicService filters", () => {
  const service = () => new MusicService({} as PlayableTrackResolver, {} as YtdlpService);

  test("setFilter with nothing playing just stores it and notifies", () => {
    const music = service();
    let changes = 0;
    music.onChange(() => changes++);
    music.setFilter("vaporwave");
    expect(music.getFilter()).toBe("vaporwave");
    expect(changes).toBe(1);
    music.setFilter("vaporwave");
    expect(changes).toBe(1);
  });

  test("position scales with the filter's speed", () => {
    const music = service();
    const internals = music as unknown as {
      currentSong: unknown;
      currentResource: { playbackDuration: number };
      currentOffsetSec: number;
      currentSpeed: number;
    };
    internals.currentSong = { url: "u", title: "t", requestedBy: "x" };
    internals.currentResource = { playbackDuration: 8_000 };
    internals.currentOffsetSec = 10;
    internals.currentSpeed = 1.25;
    expect(music.getPositionSec()).toBe(20);
  });

  test("a lock makes play refuse", async () => {
    const music = service();
    music.lock("quiz running");
    await expect(music.play({} as never, "x")).rejects.toThrow("quiz running");
    music.unlock();
    expect(music.isLocked()).toBe(false);
  });
});

describe("the filter list", () => {
  test("fits Discord's 25 choices and has a description for each", () => {
    expect(AUDIO_FILTER_NAMES.length).toBeLessThanOrEqual(25);
    for (const name of AUDIO_FILTER_NAMES) {
      expect(AUDIO_FILTERS[name].description.length).toBeWithin(1, 101);
    }
  });

  test("every effect ends in the limiter, however extreme it is", () => {
    for (const name of AUDIO_FILTER_NAMES) {
      if (name !== "off") expect(AUDIO_FILTERS[name].af).toEndWith("alimiter=limit=0.9:level=false");
    }
  });
});

test("the bot's voice uses a filter's speech chain when it has one, else the music chain", () => {
  expect(buildSpeechChain("army")).toBe(AUDIO_FILTERS.army.speechAf!);
  expect(buildSpeechChain("army")).not.toBe(AUDIO_FILTERS.army.af);
  expect(buildSpeechChain("army")).toEndWith("alimiter=limit=0.9:level=false");
  expect(buildSpeechChain("demon")).toBe(AUDIO_FILTERS.demon.af);
  expect(buildSpeechChain("off")).toBeNull();
});
