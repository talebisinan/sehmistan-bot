import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
} from "discord.js";
import type { LoopMode, MusicService } from "../services/MusicService";
import { AUDIO_FILTER_NAMES, AUDIO_FILTERS } from "./audioFilters";
import { EMBED_COLOR } from "./constants";
import { formatDuration, progressBar } from "./format";

export const PANEL_PREFIX = "np:";
export const PANEL_IDS = {
  toggle: "np:toggle",
  skip: "np:skip",
  shuffle: "np:shuffle",
  loop: "np:loop",
  stop: "np:stop",
  filter: "np:filter",
} as const;

export const LOOP_LABELS: Record<LoopMode, string> = {
  off: "Off",
  track: "🔂 Current song",
  queue: "🔁 Queue",
};

/** The 🔁 button cycles off → queue → song → off. */
export function nextLoopMode(mode: LoopMode): LoopMode {
  return mode === "off" ? "queue" : mode === "queue" ? "track" : "off";
}

export type PanelState = "active" | "ended";

/**
 * The now-playing panel: an embed with a progress bar plus playback buttons
 * and a filter picker. With `ended` (the bot left voice) everything is disabled.
 */
export function renderPanel(music: MusicService, state: PanelState = "active") {
  const song = state === "active" ? music.getCurrentSong() : null;
  const paused = music.isPaused();
  const queue = music.getQueue();
  const embed = new EmbedBuilder().setColor(EMBED_COLOR);

  if (song) {
    const position = music.getPositionSec() ?? 0;
    const duration = song.durationSec ?? 0;
    const timeline =
      duration > 0
        ? `\`${formatDuration(position)}\` ${progressBar(position, duration)} \`${formatDuration(duration)}\``
        : `\`${formatDuration(position)}\` (live or unknown length)`;

    embed
      .setTitle(paused ? "⏸️ Paused" : "▶️ Now Playing")
      .setDescription(`**[${song.title}](${song.url})**\n\n${timeline}`)
      .addFields(
        { name: "Requested by", value: song.requestedBy, inline: true },
        { name: "Loop", value: LOOP_LABELS[music.getLoopMode()], inline: true },
        { name: "Filter", value: AUDIO_FILTERS[music.getFilter()].label, inline: true },
      );

    const next = queue[0];
    if (next) {
      const more = queue.length > 1 ? `\n…and ${queue.length - 1} more` : "";
      embed.addFields({
        name: "Up next",
        value: `${next.title}${next.duration ? ` \`${next.duration}\`` : ""}`.slice(0, 900) + more,
      });
    }
  } else if (state === "ended") {
    embed.setTitle("👋 Left voice").setDescription("Use `/p` to start again, then `/np` for a new panel.");
  } else {
    embed.setTitle("⏹️ Nothing playing").setDescription("Add songs with `/p` — this panel picks them up.");
  }

  const disabled = !song;
  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(PANEL_IDS.toggle)
      .setEmoji(paused ? "▶️" : "⏸️")
      .setLabel(paused ? "Resume" : "Pause")
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(PANEL_IDS.skip)
      .setEmoji("⏭️")
      .setLabel("Skip")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(PANEL_IDS.shuffle)
      .setEmoji("🔀")
      .setLabel("Shuffle")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || queue.length < 2),
    new ButtonBuilder()
      .setCustomId(PANEL_IDS.loop)
      .setEmoji(music.getLoopMode() === "track" ? "🔂" : "🔁")
      .setLabel(`Loop: ${music.getLoopMode() === "off" ? "off" : music.getLoopMode() === "track" ? "song" : "queue"}`)
      .setStyle(music.getLoopMode() === "off" ? ButtonStyle.Secondary : ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(PANEL_IDS.stop)
      .setEmoji("⏹️")
      .setLabel("Stop")
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
  );

  const filters = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(PANEL_IDS.filter)
      .setPlaceholder("🎚️ Audio filter")
      .setDisabled(state === "ended")
      .addOptions(
        AUDIO_FILTER_NAMES.map((name) => ({
          label: AUDIO_FILTERS[name].label,
          description: AUDIO_FILTERS[name].description,
          value: name,
          default: name === music.getFilter(),
        })),
      ),
  );

  return { embeds: [embed], components: [buttons, filters] };
}

export type PanelPayload = ReturnType<typeof renderPanel>;

/** Stable fingerprint of a payload, to skip edits that wouldn't change anything. */
export function panelFingerprint(payload: PanelPayload): string {
  return JSON.stringify({
    embeds: payload.embeds.map((embed) => embed.toJSON()),
    components: payload.components.map((row) => row.toJSON()),
  });
}
