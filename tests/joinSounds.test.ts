import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PermissionsBitField, type VoiceBasedChannel, type VoiceState } from "discord.js";
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { buildClipFilter } from "../src/services/ClipExtractor";
import { JoinSoundService } from "../src/services/JoinSoundService";
import { JoinSoundStore, type JoinSoundInfo } from "../src/services/JoinSoundStore";
import type { MusicServiceRegistry } from "../src/services/MusicServiceRegistry";

const info: JoinSoundInfo = {
  url: "https://www.youtube.com/watch?v=x",
  title: "Airhorn",
  startSec: 3,
  durationSec: 4,
  setAt: "2026-12-07T00:00:00.000Z",
};

let dir: string;
beforeEach(async () => (dir = await mkdtemp(join(tmpdir(), "joinsound-test-"))));
afterEach(async () => rm(dir, { recursive: true, force: true }));

describe("JoinSoundStore", () => {
  test("set, get, survive a reload, remove", async () => {
    const store = new JoinSoundStore(dir);
    await store.set("1", "2", info, Buffer.from("pcm"));
    expect(await store.get("1", "2")).toEqual(info);
    expect((await store.getClip("1", "2"))?.toString()).toBe("pcm");

    const reloaded = new JoinSoundStore(dir);
    expect(await reloaded.get("1", "2")).toEqual(info);

    expect(await reloaded.remove("1", "2")).toBe(true);
    expect(await reloaded.remove("1", "2")).toBe(false);
    expect(await reloaded.getClip("1", "2")).toBeNull();
  });

  test("concurrent writes all land in the index", async () => {
    const store = new JoinSoundStore(dir);
    await Promise.all(["10", "11", "12"].map((user) => store.set("1", user, info, Buffer.from(user))));
    const index = JSON.parse(await readFile(join(dir, "joinsounds", "index.json"), "utf8"));
    expect(Object.keys(index["1"]).sort()).toEqual(["10", "11", "12"]);
  });

  test("rejects IDs that aren't Discord snowflakes", async () => {
    const store = new JoinSoundStore(dir);
    await expect(store.set("1", "../../etc", info, Buffer.from("x"))).rejects.toThrow("Invalid Discord ID");
  });
});

describe("JoinSoundService", () => {
  function setup(
    options: { botChannel?: string | null; locked?: boolean; joinable?: boolean; full?: boolean } = {},
  ) {
    const clips: Array<{ channel: string; leaveAfter?: boolean }> = [];
    const music = {
      isLocked: () => options.locked ?? false,
      getVoiceChannelId: () => options.botChannel ?? null,
      playClip: async (channel: VoiceBasedChannel, _pcm: Buffer, opts: { leaveAfter?: boolean }) => {
        clips.push({ channel: channel.id, leaveAfter: opts.leaveAfter });
      },
    };
    const registry = { forGuild: () => music } as unknown as MusicServiceRegistry;
    const store = new JoinSoundStore(dir);
    const service = new JoinSoundService(store, registry, 30_000, 0);
    const channel = {
      id: "vc1",
      guild: { id: "1", members: { me: {} } },
      members: { has: () => true },
      joinable: options.joinable ?? true,
      full: options.full ?? false,
      // Speak yes, Move Members no: a full channel stays closed.
      permissionsFor: () => ({ has: (flag: bigint) => flag !== PermissionsBitField.Flags.MoveMembers }),
    } as unknown as VoiceBasedChannel;
    return { clips, store, service, channel };
  }

  test("won't try to join a channel it can't see or that is full", async () => {
    for (const options of [{ joinable: false }, { full: true }]) {
      const { clips, store, service, channel } = setup(options);
      await store.set("1", "2", info, Buffer.from("pcm"));
      expect(await service.play(channel, "2")).toBe("no-permission");
      expect(clips).toEqual([]);
    }
  });

  test("already in the channel: plays even if it's full now", async () => {
    const { clips, store, service, channel } = setup({ botChannel: "vc1", full: true });
    await store.set("1", "2", info, Buffer.from("pcm"));
    expect(await service.play(channel, "2")).toBe("played");
    expect(clips).toHaveLength(1);
  });

  const voiceState = (channel: VoiceBasedChannel | null, bot = false) =>
    ({
      channelId: channel?.id ?? null,
      channel,
      guild: { id: "1" },
      member: { id: "2", user: { bot, tag: "tester" } },
    }) as unknown as VoiceState;

  test("hops in and leaves after when the bot is idle", async () => {
    const { clips, store, service, channel } = setup();
    await store.set("1", "2", info, Buffer.from("pcm"));
    expect(await service.play(channel, "2")).toBe("played");
    expect(clips).toEqual([{ channel: "vc1", leaveAfter: true }]);
  });

  test("plays over music in the same channel without leaving", async () => {
    const { clips, store, service, channel } = setup({ botChannel: "vc1" });
    await store.set("1", "2", info, Buffer.from("pcm"));
    expect(await service.play(channel, "2")).toBe("played");
    expect(clips[0]?.leaveAfter).toBe(false);
  });

  test("stays quiet when the bot is in another channel or a quiz runs", async () => {
    for (const options of [{ botChannel: "vc2" }, { locked: true }]) {
      const { clips, store, service, channel } = setup(options);
      await store.set("1", "2", info, Buffer.from("pcm"));
      expect(await service.play(channel, "2")).toBe("busy");
      expect(clips).toEqual([]);
    }
  });

  test("no join sound set", async () => {
    const { service, channel } = setup();
    expect(await service.play(channel, "2")).toBe("none");
  });

  test("only fresh joins by humans trigger it, once per cooldown", async () => {
    const { clips, store, service, channel } = setup();
    await store.set("1", "2", info, Buffer.from("pcm"));
    const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

    service.handleVoiceStateUpdate(voiceState(channel), voiceState(channel)); // mute toggle
    service.handleVoiceStateUpdate(voiceState({ id: "vc0" } as VoiceBasedChannel), voiceState(channel)); // move
    service.handleVoiceStateUpdate(voiceState(null, true), voiceState(channel, true)); // a bot
    await flush();
    expect(clips).toHaveLength(0);

    service.handleVoiceStateUpdate(voiceState(null), voiceState(channel));
    await flush();
    service.handleVoiceStateUpdate(voiceState(null), voiceState(channel)); // within cooldown
    await flush();
    expect(clips).toHaveLength(1);
  });
});

test("clip filter cuts, normalises and fades", () => {
  expect(buildClipFilter({ startSec: 83, durationSec: 5 })).toBe(
    "atrim=start=83:duration=5,asetpts=PTS-STARTPTS,loudnorm=I=-16:TP=-1.5:LRA=11," +
      "afade=t=in:d=0.05,afade=t=out:st=4.75:d=0.25",
  );
  // The fade never takes more than half of a very short clip.
  expect(buildClipFilter({ startSec: 0, durationSec: 0.4, fadeOutSec: 1 })).toContain("afade=t=out:st=0.2:d=0.2");
});
