import { describe, expect, test } from "bun:test";
import { MusicService, type QueueItem } from "../src/services/MusicService";
import type { PlayableTrackResolver } from "../src/services/PlayableTrackResolver";
import type { YtdlpService } from "../src/services/YtdlpService";

/**
 * Queue operations without voice: the queue is seeded directly, since playing
 * real audio needs Discord, yt-dlp and ffmpeg.
 */
function serviceWithQueue(titles: string[]) {
  const service = new MusicService(
    {} as PlayableTrackResolver,
    {} as YtdlpService,
  );
  const internals = service as unknown as {
    queue: QueueItem[];
    requeueForLoop(song: QueueItem, wasSkip: boolean): void;
  };
  internals.queue = titles.map((title) => song(title));
  return { service, internals };
}

function song(title: string): QueueItem {
  return { url: `https://www.youtube.com/watch?v=${title}`, title, requestedBy: "tester" };
}

const titles = (service: MusicService) => service.getQueue().map((item) => item.title);

describe("MusicService.remove", () => {
  test("removes by 1-based position", () => {
    const { service } = serviceWithQueue(["a", "b", "c"]);
    expect(service.remove(2)?.title).toBe("b");
    expect(titles(service)).toEqual(["a", "c"]);
  });

  test.each([0, 4, -1, 1.5])("returns null for position %p", (position) => {
    const { service } = serviceWithQueue(["a", "b", "c"]);
    expect(service.remove(position)).toBeNull();
    expect(titles(service)).toEqual(["a", "b", "c"]);
  });
});

describe("MusicService.shuffle", () => {
  test("keeps exactly the same songs", () => {
    const original = Array.from({ length: 30 }, (_, i) => `s${i}`);
    const { service } = serviceWithQueue(original);
    expect(service.shuffle()).toBe(30);
    expect(titles(service).sort()).toEqual([...original].sort());
  });
});

describe("loop modes", () => {
  test("off: a finished song is gone", () => {
    const { service, internals } = serviceWithQueue(["next"]);
    internals.requeueForLoop(song("done"), false);
    expect(titles(service)).toEqual(["next"]);
  });

  test("track: a finished song plays again", () => {
    const { service, internals } = serviceWithQueue(["next"]);
    service.setLoopMode("track");
    internals.requeueForLoop(song("done"), false);
    expect(titles(service)).toEqual(["done", "next"]);
  });

  test("track: skipping moves on", () => {
    const { service, internals } = serviceWithQueue(["next"]);
    service.setLoopMode("track");
    internals.requeueForLoop(song("done"), true);
    expect(titles(service)).toEqual(["next"]);
  });

  test("queue: finished and skipped songs go to the back", () => {
    const { service, internals } = serviceWithQueue(["next"]);
    service.setLoopMode("queue");
    internals.requeueForLoop(song("done"), false);
    internals.requeueForLoop(song("skipped"), true);
    expect(titles(service)).toEqual(["next", "done", "skipped"]);
  });

  test("disconnect resets the loop mode", () => {
    const { service } = serviceWithQueue([]);
    service.setLoopMode("queue");
    service.disconnect();
    expect(service.getLoopMode()).toBe("off");
  });
});

describe("controls with nothing playing", () => {
  test("pause, resume and skip report false", () => {
    const { service } = serviceWithQueue(["a"]);
    expect(service.pause()).toBe(false);
    expect(service.resume()).toBe(false);
    expect(service.skip()).toBe(false);
    expect(service.getPositionSec()).toBeNull();
  });
});
