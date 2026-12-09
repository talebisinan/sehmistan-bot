import { MessageFlags, PermissionsBitField, SlashCommandBuilder } from "discord.js";
import type { GuildMember, PermissionResolvable } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import type { SpeechResult, SpeechService } from "../services/SpeechService";
import { AUDIO_FILTER_NAMES, AUDIO_FILTERS, type AudioFilter } from "../shared/audioFilters";
import { sleep } from "../shared/format";
import { SONG_MAX_CHARS, SPEECH_MAX_CHARS, toSpeakable, truncateSpeech } from "../shared/speech";

const Flags = PermissionsBitField.Flags;
const DEFAULT_TIMES = 1;
const MAX_TIMES = 30;
const SEND_DELAY_MS = 1_000;

/** Listed first, as it's his own voice. */
const SIGNATURE_VOICE: AudioFilter = "demon";
const TEXT_ONLY = "none";
/** Every filter doubles as a voice, except karaoke: it removes voices. */
const VOICES: AudioFilter[] = [
  SIGNATURE_VOICE,
  ...AUDIO_FILTER_NAMES.filter((name) => !["karaoke", "off", SIGNATURE_VOICE].includes(name)),
];

const SPEECH_NOTES: Record<Exclude<SpeechResult, "spoken">, string> = {
  busy: "🔇 Not spoken: I'm busy in another voice channel, or a quiz is running.",
  "no-permission": "🔇 Not spoken: I can't join or speak in your voice channel.",
  talking: "🔇 Not spoken: I was still saying the last one.",
  unavailable: "🔇 Not spoken: no speech engine is installed here.",
};

/**
 * `/say <text> <filter> [times]` — make the bot say text in the current
 * channel, and out loud with that `/filter` effect when the caller is in voice.
 * `filter` is required so Discord always shows it next to the text.
 */
export class SayCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("say")
    .setDescription("Make the bot say text in this channel, and out loud if you're in voice")
    .addStringOption((option) =>
      option
        .setName("text")
        .setDescription("Text to send")
        .setMaxLength(1800)
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName("filter")
        .setDescription("How it sounds out loud in your voice channel")
        .setRequired(true)
        .addChoices(
          ...VOICES.map((name) => ({ name: AUDIO_FILTERS[name].label, value: name as string })),
          { name: "🗣️ Normal voice", value: "off" },
          { name: "🔇 Text only", value: TEXT_ONLY },
        ),
    )
    .addIntegerOption((option) =>
      option
        .setName("times")
        .setDescription(`How many times to send it (1–${MAX_TIMES}, default ${DEFAULT_TIMES}); spoken once`)
        .setMinValue(1)
        .setMaxValue(MAX_TIMES),
    );

  constructor(private readonly speech: SpeechService) {}

  async execute({ interaction, member }: CommandContext): Promise<void> {
    const channel = interaction.channel;
    if (!channel?.isTextBased() || !("send" in channel)) {
      await interaction.reply({
        content: "❌ Cannot send messages in this channel.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const botMember = await interaction.guild!.members.fetchMe();
    const permissions = botMember.permissionsIn(interaction.channelId);
    const requiredPermissions: Array<[PermissionResolvable, string]> = [
      [Flags.ViewChannel, "View Channel"],
      [Flags.SendMessages, "Send Messages"],
    ];

    if (channel.isThread()) {
      requiredPermissions.push([
        Flags.SendMessagesInThreads,
        "Send Messages in Threads",
      ]);
    }

    const missing = requiredPermissions
      .filter(([permission]) => !permissions.has(permission))
      .map(([, label]) => `\`${label}\``);

    if (missing.length > 0) {
      await interaction.reply({
        content: `❌ I need ${missing.join(", ")} permission${missing.length === 1 ? "" : "s"} in this channel.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const text = interaction.options.getString("text", true);
    const voice = interaction.options.getString("filter", true);
    const times = interaction.options.getInteger("times") ?? DEFAULT_TIMES;

    await interaction.reply({
      content: `▶️ Sending message ${times} time${times === 1 ? "" : "s"}, once per second.`,
      flags: MessageFlags.Ephemeral,
    });

    // Spoken alongside the messages, and never allowed to break them.
    const speaking = voice === TEXT_ONLY ? null : this.speak(member, text, voice as AudioFilter);

    for (let i = 0; i < times; i++) {
      if (i > 0) await sleep(SEND_DELAY_MS);
      // Never ping: otherwise anyone could make the bot mass-mention @everyone.
      await channel.send({ content: text, allowedMentions: { parse: [] } });
    }

    const note = await speaking;
    await interaction.followUp({
      content: [`✅ Done sending ${times} message${times === 1 ? "" : "s"}.`, note].filter(Boolean).join("\n"),
      flags: MessageFlags.Ephemeral,
    });
  }

  /** Says `text` in the member's voice channel; returns a note when it couldn't (fully). */
  private async speak(member: GuildMember, text: string, voice: AudioFilter): Promise<string | null> {
    try {
      const channel = member.voice.channel;
      if (!channel) return "💡 Join a voice channel and I'll say it out loud too.";

      const { guild } = member;
      const spoken = toSpeakable(text, {
        user: (id) => guild.members.cache.get(id)?.displayName,
        role: (id) => guild.roles.cache.get(id)?.name,
        channel: (id) => guild.channels.cache.get(id)?.name,
      });
      if (!spoken) return "🔇 Not spoken: there are no words in it.";

      const limit = voice === "missile" ? SONG_MAX_CHARS : SPEECH_MAX_CHARS;
      const speech = truncateSpeech(spoken, limit);
      const result = await this.speech.speak(channel, speech.text, voice);
      if (result !== "spoken") return SPEECH_NOTES[result];
      return speech.cut ? `✂️ I only said the first ${limit} characters out loud.` : null;
    } catch (error) {
      console.error("❌ /say speech failed:", error);
      return "🔇 Not spoken: something went wrong with my voice.";
    }
  }
}
