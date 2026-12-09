import { describe, expect, test } from "bun:test";
import { addVibrato, toFrames, VoicevoxClient } from "../src/services/VoicevoxClient";
import { composeMarch, composeMarchWithin, MARCH_INTRO_SEC } from "../src/shared/marchSong";
import { turkishToSyllables } from "../src/shared/turkishToKana";

const TEXT = "Arkadaşlar toplanın, Şehmistan geliyor! Bu gece hep beraber şarkı söyleyelim.";

test("syllables: one per Turkish vowel, with the consonants around it", () => {
  const syllables = turkishToSyllables("merhaba tren, hmm");
  expect(syllables.map((s) => [...s.before, s.core, ...s.after].join(""))).toEqual(["メル", "ハ", "バ", "トレン", "フンム"]);
  expect(syllables.map((s) => s.endsWord)).toEqual([false, false, true, true, true]);
  expect(syllables.map((s) => s.endsClause)).toEqual([false, false, false, true, true]);
});

describe("composeMarch", () => {
  const song = composeMarch(turkishToSyllables(TEXT))!;

  test("every syllable starts on the beat grid", () => {
    let sec = 0;
    const starts: number[] = [];
    for (const note of song.notes) {
      if (note.key !== null) starts.push(sec);
      sec += note.sec;
    }
    expect(starts[0]).toBe(MARCH_INTRO_SEC);
    expect(song.finaleSec * 4).toBe(Math.round(song.finaleSec * 4));
    expect(starts.some((start) => Math.abs(start - song.finaleSec) < 1e-6)).toBe(true);
  });

  test("stays in a woman's range with no empty or negative notes", () => {
    for (const note of song.notes) {
      expect(note.sec).toBeGreaterThan(0.03);
      if (note.key !== null) expect(note.key).toBeWithin(69, 78);
      expect(note.key === null).toBe(note.kana === "");
    }
  });

  test("nothing to sing", () => expect(composeMarch([])).toBeNull());

  test("long text is cut between words and keeps its finale", () => {
    const long = turkishToSyllables(`${TEXT} `.repeat(10));
    const cut = composeMarchWithin(long, 35)!;
    expect(cut.totalSec).toBeLessThanOrEqual(35);
    expect(cut.totalSec).toBeGreaterThan(28);
    expect(cut.totalSec - cut.finaleSec).toBeCloseTo(2.3, 1);
  });
});

test("frames add up without drifting", () => {
  const frames = toFrames(Array.from({ length: 400 }, () => ({ key: 69, sec: 0.085, kana: "ア" })));
  expect(frames.reduce((sum, f) => sum + f.frame_length, 0)).toBe(Math.round(400 * 0.085 * 93.75));
});

test("vibrato only touches held notes", () => {
  const f0 = new Array<number>(120).fill(440);
  addVibrato(f0, [{ key: 69, frame_length: 15, lyric: "ア" }, { key: 69, frame_length: 100, lyric: "ア" }, { key: null, frame_length: 5, lyric: "" }]);
  expect(f0.slice(0, 15).every((hz) => hz === 440)).toBe(true);
  expect(Math.max(...f0)).toBeWithin(445, 455);
  expect(f0.slice(115).every((hz) => hz === 440)).toBe(true);
});

test("the client sings through the teacher, then the Queen", async () => {
  const seen: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url);
      seen.push(url.pathname + url.search);
      if (url.pathname === "/sing_frame_audio_query") {
        const { notes } = (await request.json()) as { notes: Array<{ frame_length: number }> };
        return Response.json({ f0: new Array(notes.reduce((n, note) => n + note.frame_length, 0)).fill(440) });
      }
      const wav = Buffer.alloc(48);
      wav.write("RIFF", 0); wav.write("fmt ", 12); wav.writeUInt32LE(16, 16); wav.writeUInt32LE(192_000, 28);
      wav.write("data", 36); wav.writeUInt32LE(4, 40); wav.write("abcd", 44);
      return new Response(new Uint8Array(wav));
    },
  });
  try {
    const client = new VoicevoxClient(`http://127.0.0.1:${server.port}`);
    expect((await client.sing(TEXT, 35)).pcm.toString()).toBe("abcd");
    expect(seen).toEqual(["/sing_frame_audio_query?speaker=6000", "/frame_synthesis?speaker=3065"]);
    await expect(client.sing("🔥", 35)).rejects.toThrow("Nothing in the text can be sung");
  } finally {
    server.stop(true);
  }
});

test("fü is sung with a sound the engine knows", () => {
  expect(turkishToSyllables("füze")[0]!.core).toBe("ヒュ");
});
