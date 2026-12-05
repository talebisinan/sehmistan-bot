import { ActionRowBuilder, StringSelectMenuBuilder } from "discord.js";

export interface JumpableTrack {
  url: string;
  title: string;
  duration?: string;
}

/** customId shared by the `/radio` reply and {@link QueueJumpSelectHandler}. */
export const QUEUE_JUMP_CUSTOM_ID = "queue-jump";

/**
 * Builds the "jump to a song" dropdown row from up to 25 tracks, or `null` when
 * there is nothing to jump to. Shared so `/radio`, `/q` and the jump handler
 * stay in sync when rebuilding the menu.
 */
export function buildQueueJumpRow(
  tracks: JumpableTrack[],
): ActionRowBuilder<StringSelectMenuBuilder> | null {
  // Option values must be unique, and the same song can be queued twice; keep
  // its first occurrence (that's where jumpTo() lands) and its real position.
  const seen = new Set<string>();
  const options: Array<{ label: string; value: string; description?: string }> = [];
  for (const [i, item] of tracks.entries()) {
    if (options.length === 25) break;
    if (seen.has(item.url)) continue;
    seen.add(item.url);

    const opt: { label: string; value: string; description?: string } = {
      label: `${i + 1}. ${item.title}`.slice(0, 100),
      value: item.url,
    };
    if (item.duration) opt.description = `⏱️ ${item.duration}`;
    options.push(opt);
  }
  if (options.length === 0) return null;

  const select = new StringSelectMenuBuilder()
    .setCustomId(QUEUE_JUMP_CUSTOM_ID)
    .setPlaceholder("⏭️ Jump to a song…")
    .addOptions(options);

  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);
}
