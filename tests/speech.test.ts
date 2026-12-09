import { describe, expect, test } from "bun:test";
import type { VoiceBasedChannel } from "discord.js";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { SayCommand } from "../src/commands/SayCommand";
import type { MusicServiceRegistry } from "../src/services/MusicServiceRegistry";
import { SpeechService } from "../src/services/SpeechService";
import { SPEECH_MAX_CHARS, toSpeakable, truncateSpeech } from "../src/shared/speech";

const names = {
  user: (id: string) => (id === "1" ? "Sinan" : undefined),
  role: () => "Admins",
  channel: () => "genel",
};

describe("toSpeakable", () => {
  test.each([
    ["selam <@1> ve <@!1>", "selam Sinan ve Sinan"],
    ["<@&5> <#6> buraya", "Admins genel buraya"],
    ["çok <:komik_surat:123> iyi", "çok komik surat iyi"],
    ["bak https://example.com/a?b=c şuna", "bak link şuna"],
    ["**kalın** ||gizli|| `kod`", "kalın gizli kod"],
    ["bir\niki\n\nüç", "bir iki üç"],
    ["<@999>", ""],
    ["... 🔥 !!!", ""],
  ])("%p → %p", (input, expected) => {
    expect(toSpeakable(input, names)).toBe(expected);
  });
});

test("truncateSpeech cuts between words", () => {
  expect(truncateSpeech("kısa")).toEqual({ text: "kısa", cut: false });
  const long = truncateSpeech("kelime ".repeat(200).trim());
  expect(long.cut).toBe(true);
  expect(long.text.length).toBeLessThanOrEqual(SPEECH_MAX_CHARS);
  expect(long.text).toEndWith("kelime");
  expect(truncateSpeech("a".repeat(1000)).text).toHaveLength(SPEECH_MAX_CHARS);
});

describe("SpeechService.speak", () => {
  function setup(options: { botChannel?: string | null; locked?: boolean } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "piper-test-"));
    writeFileSync(join(dir, "voice.onnx"), "");
    let played = 0;
    const music = {
      isLocked: () => options.locked ?? false,
      getVoiceChannelId: () => options.botChannel ?? null,
      playClip: async () => void played++,
    };
    const service = new SpeechService({ forGuild: () => music } as unknown as MusicServiceRegistry, dir);
    service.synthesize = async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return Buffer.alloc(8);
    };
    const channel = { id: "vc1", guild: { id: "1" } } as unknown as VoiceBasedChannel;
    return { service, channel, played: () => played };
  }

  test("speaks over music in the same channel", async () => {
    const { service, channel, played } = setup({ botChannel: "vc1" });
    expect(await service.speak(channel, "selam", "demon")).toBe("spoken");
    expect(played()).toBe(1);
  });

  test("stays quiet elsewhere or during a quiz", async () => {
    for (const options of [{ botChannel: "vc2" }, { botChannel: "vc1", locked: true }]) {
      const { service, channel, played } = setup(options);
      expect(await service.speak(channel, "selam", "demon")).toBe("busy");
      expect(played()).toBe(0);
    }
  });

  test("one sentence at a time, then free again", async () => {
    const { service, channel } = setup({ botChannel: "vc1" });
    const first = service.speak(channel, "bir", "demon");
    expect(await service.speak(channel, "iki", "demon")).toBe("talking");
    expect(await first).toBe("spoken");
    expect(await service.speak(channel, "üç", "demon")).toBe("spoken");
  });

  test("no engine installed", async () => {
    const service = new SpeechService({} as MusicServiceRegistry, null);
    expect(await service.speak({} as VoiceBasedChannel, "selam", "demon")).toBe("unavailable");
  });
});

test("/say shows text and filter together, demon first and no karaoke", () => {
  const options = new SayCommand({} as SpeechService).data.toJSON().options as Array<{
    name: string;
    required?: boolean;
    choices?: Array<{ value: string }>;
  }>;
  expect(options.filter((o) => o.required).map((o) => o.name)).toEqual(["text", "filter"]);
  const values = options[1]!.choices!.map((choice) => choice.value);
  expect(values[0]).toBe("demon");
  expect(values).toContain("missile");
  expect(values).toContain("off");
  expect(values).not.toContain("karaoke");
  expect(new Set(values).size).toBe(values.length);
});
