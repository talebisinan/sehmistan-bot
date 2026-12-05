import { beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { VoiceState } from "discord.js";
import { AutoLeaveService } from "../src/services/AutoLeaveService";
import type { MusicServiceRegistry } from "../src/services/MusicServiceRegistry";
import { sleep } from "../src/shared/format";

const DELAY_MS = 20;

/** A guild whose bot sits in a channel with the given members. */
function fakeGuild(members: Array<{ bot: boolean }> | null) {
  const guild = {
    id: "g1",
    name: "Test Guild",
    members: {
      me: {
        voice: {
          channel: members
            ? { members: members.map((m) => ({ user: { bot: m.bot } })) }
            : null,
        },
      },
    },
  };
  return guild;
}

function setMembers(guild: ReturnType<typeof fakeGuild>, members: Array<{ bot: boolean }>) {
  guild.members.me.voice.channel = { members: members.map((m) => ({ user: { bot: m.bot } })) };
}

function voiceUpdate(guild: ReturnType<typeof fakeGuild>, from: string | null, to: string | null) {
  return [
    { channelId: from, guild } as unknown as VoiceState,
    { channelId: to, guild } as unknown as VoiceState,
  ] as const;
}

describe("AutoLeaveService", () => {
  let disconnect: ReturnType<typeof mock>;
  let service: AutoLeaveService;

  beforeEach(() => {
    spyOn(console, "log").mockImplementation(() => {});
    disconnect = mock(() => {});
    const registry = { forGuild: () => ({ disconnect }) } as unknown as MusicServiceRegistry;
    service = new AutoLeaveService(registry, DELAY_MS);
  });

  test("leaves after the delay once only bots remain", async () => {
    const guild = fakeGuild([{ bot: true }]);
    service.handleVoiceStateUpdate(...voiceUpdate(guild, "vc", null));
    expect(disconnect).not.toHaveBeenCalled();
    await sleep(DELAY_MS * 3);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  test("stays if someone comes back before the delay", async () => {
    const guild = fakeGuild([{ bot: true }]);
    service.handleVoiceStateUpdate(...voiceUpdate(guild, "vc", null));
    setMembers(guild, [{ bot: true }, { bot: false }]);
    service.handleVoiceStateUpdate(...voiceUpdate(guild, null, "vc"));
    await sleep(DELAY_MS * 3);
    expect(disconnect).not.toHaveBeenCalled();
  });

  test("ignores mute/deafen updates (same channel)", async () => {
    const guild = fakeGuild([{ bot: true }]);
    service.handleVoiceStateUpdate(...voiceUpdate(guild, "vc", "vc"));
    await sleep(DELAY_MS * 3);
    expect(disconnect).not.toHaveBeenCalled();
  });

  test("does nothing when the bot is not in voice", async () => {
    const guild = fakeGuild(null);
    service.handleVoiceStateUpdate(...voiceUpdate(guild, "vc", null));
    await sleep(DELAY_MS * 3);
    expect(disconnect).not.toHaveBeenCalled();
  });

  test("clear() cancels pending leaves", async () => {
    const guild = fakeGuild([{ bot: true }]);
    service.handleVoiceStateUpdate(...voiceUpdate(guild, "vc", null));
    service.clear();
    await sleep(DELAY_MS * 3);
    expect(disconnect).not.toHaveBeenCalled();
  });
});
