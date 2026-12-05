import { describe, expect, test } from "bun:test";
import {
  parseJsonLines,
  trackFromEntry,
  tracksFromResponse,
} from "../src/services/YtdlpService";

describe("trackFromEntry", () => {
  test("prefers webpage_url and reads metadata", () => {
    expect(
      trackFromEntry({
        id: "abc",
        url: "abc",
        webpage_url: "https://www.youtube.com/watch?v=abc",
        title: "Song",
        duration: 215.7,
        channel: "Artist",
      }),
    ).toEqual({
      url: "https://www.youtube.com/watch?v=abc",
      title: "Song",
      durationSec: 215,
      channelName: "Artist",
    });
  });

  test("builds a watch URL from a bare id (flat-playlist entries)", () => {
    expect(trackFromEntry({ id: "xyz", url: "xyz" })?.url).toBe(
      "https://www.youtube.com/watch?v=xyz",
    );
  });

  test("expands relative /watch URLs", () => {
    expect(trackFromEntry({ url: "/watch?v=rel" })?.url).toBe(
      "https://www.youtube.com/watch?v=rel",
    );
  });

  test("falls back to uploader and safe defaults", () => {
    const track = trackFromEntry({ id: "a", uploader: "Up", duration: "n/a" });
    expect(track?.title).toBe("Unknown");
    expect(track?.durationSec).toBe(0);
    expect(track?.channelName).toBe("Up");
  });

  test("skips channels and playlists (artist searches put the channel first)", () => {
    expect(
      trackFromEntry({
        ie_key: "YoutubeTab",
        id: "UC5Qi_WGoOM3mS_Myh0AaDAg",
        url: "https://www.youtube.com/channel/UC5Qi_WGoOM3mS_Myh0AaDAg",
        title: "Claudia Valentina",
      }),
    ).toBeNull();
    expect(trackFromEntry({ ie_key: "Youtube", id: "XUd0xmK7fvY" })?.url).toBe(
      "https://www.youtube.com/watch?v=XUd0xmK7fvY",
    );
  });

  test("returns null without any id or url", () => {
    expect(trackFromEntry({ title: "orphan" })).toBeNull();
  });
});

describe("tracksFromResponse", () => {
  test("reads search entries", () => {
    const tracks = tracksFromResponse({
      _type: "playlist",
      entries: [{ id: "a", title: "A" }, { title: "no id" }, { id: "b", title: "B" }],
    });
    expect(tracks.map((t) => t.title)).toEqual(["A", "B"]);
  });

  test("an empty search result is empty, not the playlist itself", () => {
    expect(tracksFromResponse({ _type: "playlist", id: "ytsearch", entries: [] })).toEqual([]);
  });

  test("a single video response becomes one track", () => {
    expect(tracksFromResponse({ id: "v", title: "Video" })).toHaveLength(1);
  });
});

describe("parseJsonLines", () => {
  test("skips noise and malformed lines", () => {
    const raw = ['{"id":"a"}', "WARNING: something", "{broken", '{"id":"b"}', ""].join("\n");
    expect(parseJsonLines(raw)).toEqual([{ id: "a" }, { id: "b" }]);
  });
});
