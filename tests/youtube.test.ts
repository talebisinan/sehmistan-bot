import { describe, expect, test } from "bun:test";
import {
  extractVideoId,
  isYouTubePlaylistUrl,
  isYouTubeUrl,
  looksLikeUrl,
} from "../src/shared/youtube";

describe("isYouTubeUrl", () => {
  test.each([
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com/watch?v=dQw4w9WgXcQ",
    "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ",
    "youtu.be/dQw4w9WgXcQ",
    "www.youtube.com/watch?v=dQw4w9WgXcQ",
  ])("accepts %p", (input) => {
    expect(isYouTubeUrl(input)).toBe(true);
  });

  test.each([
    "never gonna give you up",
    "youtube.com tutorial",
    "https://notyoutube.com/watch?v=x",
    "https://youtube.com.evil.example/watch?v=x",
    "https://soundcloud.com/artist/track",
    "lofi",
  ])("rejects %p", (input) => {
    expect(isYouTubeUrl(input)).toBe(false);
  });
});

describe("isYouTubePlaylistUrl", () => {
  test("accepts a playlist page", () => {
    expect(isYouTubePlaylistUrl("https://www.youtube.com/playlist?list=PL123")).toBe(true);
  });

  test("rejects a video that carries a list parameter", () => {
    expect(isYouTubePlaylistUrl("https://www.youtube.com/watch?v=abc&list=PL123")).toBe(false);
  });

  test("rejects a playlist path without list id", () => {
    expect(isYouTubePlaylistUrl("https://www.youtube.com/playlist")).toBe(false);
  });
});

describe("extractVideoId", () => {
  test.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42", "dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ?t=42", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/shorts/abc123", "abc123"],
    ["https://www.youtube.com/live/xyz789?feature=share", "xyz789"],
    ["https://www.youtube.com/embed/emb456", "emb456"],
  ])("%p → %p", (input, expected) => {
    expect(extractVideoId(input)).toBe(expected);
  });

  test.each(["https://www.youtube.com/playlist?list=PL1", "https://example.com/watch?v=x", "nope"])(
    "returns null for %p",
    (input) => {
      expect(extractVideoId(input)).toBeNull();
    },
  );
});

describe("looksLikeUrl", () => {
  test("plain searches are not URLs", () => {
    expect(looksLikeUrl("daft punk around the world")).toBe(false);
  });

  test("other sites are URLs", () => {
    expect(looksLikeUrl("https://soundcloud.com/a/b")).toBe(true);
  });
});
