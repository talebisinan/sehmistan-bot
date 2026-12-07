import { EmbedBuilder, MessageFlags, PermissionsBitField, SlashCommandBuilder } from "discord.js";
import type { CommandContext, SlashCommand } from "../core/SlashCommand";
import type { ClipExtractor } from "../services/ClipExtractor";
import type { JoinSoundService } from "../services/JoinSoundService";
import type { JoinSoundStore } from "../services/JoinSoundStore";
import type { YtdlpService } from "../services/YtdlpService";
import { EMBED_COLOR } from "../shared/constants";
import { formatDuration, parseSeekPosition } from "../shared/format";

export const JOIN_SOUND_MAX_SEC = 5;

/** `/joinsound set|remove|preview` — a short intro the bot plays when you join voice. */
export class JoinSoundCommand implements SlashCommand {
  readonly data = new SlashCommandBuilder()
    .setName("joinsound")
    .setDescription("Your own intro clip, played when you join voice")
    .addSubcommand((sub) =>
      sub
        .setName("set")
        .setDescription(`Cut up to ${JOIN_SOUND_MAX_SEC} seconds from a YouTube video as your join sound`)
        .addStringOption((option) =>
          option.setName("url").setDescription("YouTube link (or a search)").setRequired(true),
        )
        .addStringOption((option) =>
          option.setName("start").setDescription("Where the clip starts, e.g. 1:23 or 83 (default 0:00)"),
        )
        .addNumberOption((option) =>
          option
            .setName("length")
            .setDescription(`Seconds, up to ${JOIN_SOUND_MAX_SEC} (default ${JOIN_SOUND_MAX_SEC})`)
            .setMinValue(0.5)
            .setMaxValue(JOIN_SOUND_MAX_SEC),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("remove")
        .setDescription("Remove your join sound (or someone else's, with Manage Server)")
        .addUserOption((option) => option.setName("user").setDescription("Whose join sound to remove")),
    )
    .addSubcommand((sub) =>
      sub.setName("preview").setDescription("Play your join sound in your voice channel now"),
    );

  constructor(
    private readonly store: JoinSoundStore,
    private readonly joinSounds: JoinSoundService,
    private readonly clips: ClipExtractor,
    private readonly ytdlp: YtdlpService,
  ) {}

  async execute(ctx: CommandContext): Promise<void> {
    switch (ctx.interaction.options.getSubcommand()) {
      case "set":
        return this.set(ctx);
      case "remove":
        return this.remove(ctx);
      case "preview":
        return this.preview(ctx);
    }
  }

  private async set({ interaction, member }: CommandContext): Promise<void> {
    const input = interaction.options.getString("url", true);
    const startInput = interaction.options.getString("start") ?? "0";
    const length = interaction.options.getNumber("length") ?? JOIN_SOUND_MAX_SEC;

    const startSec = parseSeekPosition(startInput);
    if (startSec < 0) {
      await interaction.reply({
        content: "❌ Start must look like `1:23`, `1:02:03` or `83`.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    const track = await this.ytdlp.resolveTrack(input);
    if (track.durationSec > 0 && startSec >= track.durationSec) {
      throw new Error(
        `That video is only ${formatDuration(track.durationSec)} long — pick an earlier start.`,
      );
    }
    const durationSec = track.durationSec > 0 ? Math.min(length, track.durationSec - startSec) : length;

    const pcm = await this.clips.extract(track.url, { startSec, durationSec });
    await this.store.set(interaction.guildId!, member.id, {
      url: track.url,
      title: track.title,
      startSec,
      durationSec,
      setAt: new Date().toISOString(),
    }, pcm);

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle("🔔 Join sound set")
      .setDescription(
        `**${member.displayName}** now enters to **[${track.title}](${track.url})**\n` +
          `\`${formatDuration(startSec)}\` for ${durationSec.toFixed(1).replace(/\.0$/, "")}s`,
      )
      .setFooter({ text: "Hear it with /joinsound preview" });
    await interaction.editReply({ embeds: [embed] });
  }

  private async remove({ interaction, member }: CommandContext): Promise<void> {
    const target = interaction.options.getUser("user") ?? member.user;
    const isSelf = target.id === member.id;
    if (!isSelf && !member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      await interaction.reply({
        content: "❌ You need **Manage Server** to remove someone else's join sound.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const removed = await this.store.remove(interaction.guildId!, target.id);
    await interaction.reply({
      content: removed
        ? `🔕 Removed ${isSelf ? "your" : `${target.username}'s`} join sound.`
        : `📭 ${isSelf ? "You don't" : `${target.username} doesn't`} have a join sound.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  private async preview({ interaction, member }: CommandContext): Promise<void> {
    const channel = member.voice.channel;
    if (!channel) {
      await interaction.reply({ content: "❌ Join a voice channel first.", flags: MessageFlags.Ephemeral });
      return;
    }

    const info = await this.store.get(interaction.guildId!, member.id);
    if (!info) {
      await interaction.reply({
        content: "📭 You don't have a join sound yet. Set one with `/joinsound set`.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await this.joinSounds.play(channel, member.id);
    const messages = {
      played: `🔔 Played **${info.title}**.`,
      none: "📭 Your join sound's file is missing — set it again with `/joinsound set`.",
      busy: "🔇 I'm busy in another channel (or a quiz is running), so I can't play it right now.",
      "no-permission": `❌ I can't get into **${channel.name}**: I need View Channel, Connect and Speak there (and it can't be full).`,
    } as const;
    await interaction.editReply(messages[result]);
  }
}
