import { afterEach, describe, expect, test } from "bun:test";
import type { MusicServiceRegistry } from "../src/services/MusicServiceRegistry";
import { SpeechService } from "../src/services/SpeechService";
import { pcmFromWav, VoicevoxClient } from "../src/services/VoicevoxClient";
import { numberToTurkish, turkishToKana } from "../src/shared/turkishToKana";

describe("turkishToKana", () => {
  test.each([
    ["merhaba dünya", "メルハバ'/デュンヤ'"],
    ["İyi", "イイ'"],
    ["IŞIK", "ウシュ'_ク"],
    ["köfte, nasıl?", "キョ_フテ'、ナス'ル？"],
    ["teşekkürler!", "テシェッキュッレ'ル"],
    ["değil dağ", "デイ'ル/ダ'ア"],
    ["istanbul'da", "イ_スタンブルダ'"],
    ["🔥 ...", ""],
  ])("%p → %p", (input, expected) => {
    expect(turkishToKana(input)).toBe(expected);
  });

  test.each([
    ["0", "sıfır"],
    ["7", "yedi"],
    ["100", "yüz"],
    ["1453", "bin dört yüz elli üç"],
    ["2026", "iki bin yirmi altı"],
    ["3000000", "üç milyon"],
    ["05321234567", "sıfır beş üç iki bir iki üç dört beş altı yedi"],
  ])("number %p → %p", (digits, expected) => {
    expect(numberToTurkish(digits)).toBe(expected);
  });
});

/** A 48 kHz stereo 16-bit WAV with an extra chunk before the audio. */
function wav(samples: Buffer, bytesPerSec = 192_000): Buffer {
  const head = Buffer.alloc(54);
  head.write("RIFF", 0); head.write("WAVE", 8);
  head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt32LE(bytesPerSec, 28);
  head.write("LIST", 36); head.writeUInt32LE(2, 40);
  head.write("data", 46); head.writeUInt32LE(samples.length, 50);
  return Buffer.concat([head, samples]);
}

test("pcmFromWav finds the audio and checks the format", () => {
  expect(pcmFromWav(wav(Buffer.from("abcd"))).toString()).toBe("abcd");
  expect(() => pcmFromWav(wav(Buffer.from("abcd"), 48_000))).toThrow("unexpected audio format");
  expect(() => pcmFromWav(Buffer.from("not audio"))).toThrow("WAV");
});

describe("VoicevoxClient", () => {
  let server: ReturnType<typeof Bun.serve> | undefined;
  afterEach(() => void server?.stop(true));

  function engine(status = 200) {
    const seen: URL[] = [];
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const url = new URL(request.url);
        seen.push(url);
        if (status !== 200) return new Response("broken", { status });
        return url.pathname === "/synthesis" ? new Response(new Uint8Array(wav(Buffer.from("abcd")))) : Response.json([]);
      },
    });
    return { seen, client: new VoicevoxClient(`http://127.0.0.1:${server.port}`) };
  }

  test("spells Turkish out, but reads Japanese as it is", async () => {
    const { seen, client } = engine();
    expect((await client.synthesize("selam")).toString()).toBe("abcd");
    await client.synthesize("こんにちは");
    const asked = seen.filter((url) => url.pathname === "/accent_phrases").map((url) => url.searchParams);
    expect(asked.map((p) => [p.get("text"), p.get("is_kana")])).toEqual([["セラ'ム", "true"], ["こんにちは", "false"]]);
  });

  test("reports engine errors", async () => {
    const { client } = engine(500);
    await expect(client.synthesize("selam")).rejects.toThrow("VOICEVOX answered 500: broken");
  });

  test("only the anime voice uses it", async () => {
    const { seen, client } = engine();
    const speech = new SpeechService({} as MusicServiceRegistry, null, client);
    expect((await speech.synthesize("selam", "anime")).toString()).toBe("abcd");
    const before = seen.length;
    await expect(speech.synthesize("selam", "demon")).rejects.toThrow("No speech engine");
    expect(seen.length).toBe(before);
  });
});
