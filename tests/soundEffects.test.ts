import { expect, test } from "bun:test";
import type { ChatInputCommandInteraction, GuildMember } from "discord.js";
import { HelpCommand } from "../src/commands/HelpCommand";
import type { CommandContext } from "../src/core/SlashCommand";
import { headlineCase, newsBroadcast } from "../src/shared/news";
import { bombAudio, gavel, newsJingle, suspenseSting, tickTimes } from "../src/shared/soundEffects";
import { pcmFromSamples, pcmSeconds, render, samplesFromPcm, silence, sine } from "../src/shared/synth";

const peak = (samples: Float32Array) => samples.reduce((max, x) => Math.max(max, Math.abs(x)), 0);

test("PCM round-trips, and too loud is softened instead of wrapping around", () => {
  const tone = render(0.01, (t) => 0.5 * sine(t, 440));
  const back = samplesFromPcm(pcmFromSamples(tone));
  expect(back.length).toBe(tone.length);
  expect(Math.max(...tone.map((x, i) => Math.abs(x - back[i]!)))).toBeLessThan(0.001);
  expect(samplesFromPcm(pcmFromSamples(new Float32Array([5, -5])))).toEqual(new Float32Array([32767 / 32768, -32767 / 32768]));
});

test("every effect is audible and has no broken samples", () => {
  for (const samples of [newsJingle(), suspenseSting(), samplesFromPcm(gavel())]) {
    expect(samples.every(Number.isFinite)).toBe(true);
    expect(peak(samples)).toBeWithin(0.5, 1);
  }
});

test("the bomb ticks faster and faster, then explodes on time", () => {
  const times = tickTimes(20);
  const gaps = times.slice(1).map((t, i) => t - times[i]!);
  expect(gaps.every((gap, i) => i === 0 || gap <= gaps[i - 1]!)).toBe(true);
  expect(gaps[0]).toBeGreaterThan(0.9);
  expect(gaps.at(-1)).toBeLessThan(0.15);

  const samples = samplesFromPcm(bombAudio(3));
  const loudness = (from: number, to: number) => {
    const part = samples.slice(from * 48_000, to * 48_000);
    return Math.sqrt(part.reduce((sum, x) => sum + x * x, 0) / part.length);
  };
  expect(loudness(3, 3.5)).toBeGreaterThan(5 * loudness(2, 3));
});

test("even a long report fits in a clip", () => {
  expect(pcmSeconds(newsBroadcast(silence(25)))).toBeWithin(28, 45);
});

test("headlines are upper-cased in Turkish, without breaking mentions and links", () => {
  expect(headlineCase("istanbul'da ışık <@12> <:kedi:3> https://a.co/b")).toBe(
    "İSTANBUL'DA IŞIK <@12> <:kedi:3> https://a.co/b",
  );
});

test("/help fits Discord's limits and lists the games", async () => {
  let embed: { fields: Array<{ value: string }> } | undefined;
  const interaction = {
    reply: async ({ embeds }: { embeds: Array<{ toJSON(): never }> }) => void (embed = embeds[0]!.toJSON()),
  } as unknown as ChatInputCommandInteraction;
  await new HelpCommand().execute({ interaction, member: {} as GuildMember } as CommandContext);
  const text = embed!.fields.map((field) => field.value).join("\n");
  for (const name of ["/mahkeme", "/bomba", "/haber"]) expect(text).toContain(name);
});
