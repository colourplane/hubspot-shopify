import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface SyncState {
  /** ISO timestamp: contacts with hs_lastmodifieddate >= this were already considered by Job 1. */
  job1Watermark: string | null;
  /** ISO timestamp of the last completed hourly Shopify-side drift check (Job 3b). */
  lastHourlyDriftCheckAt: string | null;
}

const DEFAULT_STATE: SyncState = {
  job1Watermark: null,
  lastHourlyDriftCheckAt: null,
};

/**
 * File-backed state store. Fine for manual runs and a long-lived cron host where the working
 * directory persists between invocations. A stateless scheduler (e.g. GitHub Actions runners,
 * which start from a clean checkout each run) needs this swapped for a persisted backend
 * (actions/cache, a small DB row, an S3 object, etc.) -- see README "Scheduling".
 */
export class FileStateStore {
  constructor(private readonly filePath: string) {}

  async load(): Promise<SyncState> {
    try {
      const raw = await readFile(this.filePath, "utf-8");
      return { ...DEFAULT_STATE, ...JSON.parse(raw) };
    } catch (err: any) {
      if (err?.code === "ENOENT") return { ...DEFAULT_STATE };
      throw err;
    }
  }

  async save(state: SyncState): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(state, null, 2), "utf-8");
  }
}
