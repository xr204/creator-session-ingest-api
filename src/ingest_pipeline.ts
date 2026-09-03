/**
 * Asset ingestion → processing jobs → creator delivery.
 * The only interesting decision lives in planJobs(): what a freshly ingested master
 * owes before its creator may be told the title is playable.
 */
export type JobKind = "transcode_1080p" | "transcode_480p" | "audio_normalize" | "thumbnail_sheet";
export type JobState = "queued" | "done";

export interface Asset {
  asset_id: string;
  owner_user_id: string;
  title: string;
  source_height: number;
  has_audio: boolean;
  duration_s: number;
}

export interface Job {
  job_id: string;
  asset_id: string;
  kind: JobKind;
  state: JobState;
}

export type Delivery =
  | { status: "processing"; remaining: JobKind[] }
  | { status: "ready"; playable: JobKind[] };

/**
 * A 480p ladder rung is always cut. 1080p is only worth a slot when the master
 * actually carries that many lines; upscaling a 720p master ships a bigger file
 * with no extra detail. Audio normalisation is skipped for silent masters, and a
 * thumbnail sheet is pointless under ten seconds.
 */
export function planJobs(asset: Asset): JobKind[] {
  const kinds: JobKind[] = ["transcode_480p"];
  if (asset.source_height >= 1080) kinds.push("transcode_1080p");
  if (asset.has_audio) kinds.push("audio_normalize");
  if (asset.duration_s >= 10) kinds.push("thumbnail_sheet");
  return kinds;
}

export class Library {
  private assets = new Map<string, Asset>();
  private jobs = new Map<string, Job[]>();
  private seq = 0;

  ingest(asset: Asset): Job[] {
    this.assets.set(asset.asset_id, asset);
    const jobs = planJobs(asset).map((kind) => ({
      job_id: `job_${asset.asset_id}_${++this.seq}`,
      asset_id: asset.asset_id,
      kind,
      state: "queued" as JobState,
    }));
    this.jobs.set(asset.asset_id, jobs);
    return jobs;
  }

  complete(jobId: string): boolean {
    for (const jobs of this.jobs.values()) {
      const job = jobs.find((j) => j.job_id === jobId);
      if (job) {
        job.state = "done";
        return true;
      }
    }
    return false;
  }

  /** Creator-facing view: a title is delivered only when every planned job is done. */
  delivery(assetId: string, ownerUserId: string): Delivery | null {
    const asset = this.assets.get(assetId);
    if (!asset || asset.owner_user_id !== ownerUserId) return null;
    const jobs = this.jobs.get(assetId) ?? [];
    const remaining = jobs.filter((j) => j.state === "queued").map((j) => j.kind);
    return remaining.length > 0
      ? { status: "processing", remaining }
      : { status: "ready", playable: jobs.map((j) => j.kind) };
  }
}
