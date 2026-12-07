import { mkdir, readFile, rename, rm, writeFile } from "fs/promises";
import { join } from "path";

export interface JoinSoundInfo {
  url: string;
  title: string;
  startSec: number;
  durationSec: number;
  setAt: string;
}

type Index = Record<string, Record<string, JoinSoundInfo>>;

const SNOWFLAKE = /^\d{1,25}$/;

/**
 * Join sounds on disk under `dataDir/joinsounds`: one raw PCM clip per member
 * (`<guild>/<user>.pcm`) plus an `index.json` describing them. Writes go
 * through a temp file and rename, so a crash never leaves a half-written file.
 */
export class JoinSoundStore {
  private readonly root: string;
  private index: Index | null = null;
  /** Serialises index writes. */
  private writing: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.root = join(dataDir, "joinsounds");
  }

  async get(guildId: string, userId: string): Promise<JoinSoundInfo | null> {
    return (await this.load())[guildId]?.[userId] ?? null;
  }

  async getClip(guildId: string, userId: string): Promise<Buffer | null> {
    if (!(await this.get(guildId, userId))) return null;
    try {
      return await readFile(this.clipPath(guildId, userId));
    } catch {
      return null;
    }
  }

  async set(guildId: string, userId: string, info: JoinSoundInfo, pcm: Buffer): Promise<void> {
    const path = this.clipPath(guildId, userId);
    await mkdir(join(this.root, guildId), { recursive: true });
    await writeFile(`${path}.tmp`, pcm);
    await rename(`${path}.tmp`, path);
    await this.updateIndex((index) => {
      (index[guildId] ??= {})[userId] = info;
    });
  }

  /** Removes a member's join sound; false when they had none. */
  async remove(guildId: string, userId: string): Promise<boolean> {
    if (!(await this.get(guildId, userId))) return false;
    await this.updateIndex((index) => {
      delete index[guildId]?.[userId];
    });
    await rm(this.clipPath(guildId, userId), { force: true });
    return true;
  }

  private clipPath(guildId: string, userId: string): string {
    // IDs come from Discord, but never let one walk out of the data dir.
    if (!SNOWFLAKE.test(guildId) || !SNOWFLAKE.test(userId)) {
      throw new Error(`Invalid Discord ID: ${guildId}/${userId}`);
    }
    return join(this.root, guildId, `${userId}.pcm`);
  }

  private async load(): Promise<Index> {
    if (this.index) return this.index;
    try {
      this.index = JSON.parse(await readFile(join(this.root, "index.json"), "utf8")) as Index;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.error("⚠️ Join sound index is unreadable — starting empty:", error);
      }
      this.index = {};
    }
    return this.index;
  }

  private updateIndex(change: (index: Index) => void): Promise<void> {
    const run = this.writing.then(async () => {
      const index = await this.load();
      change(index);
      await mkdir(this.root, { recursive: true });
      const path = join(this.root, "index.json");
      await writeFile(`${path}.tmp`, JSON.stringify(index, null, 2));
      await rename(`${path}.tmp`, path);
    });
    this.writing = run.catch(() => {});
    return run;
  }
}
