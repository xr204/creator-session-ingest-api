import test from "node:test";
import assert from "node:assert/strict";
import { Library, planJobs } from "./ingest_pipeline.ts";

test("a 720p silent clip skips the 1080p rung and audio normalisation", () => {
  assert.deepEqual(
    planJobs({
      asset_id: "a_1",
      owner_user_id: "u_1",
      title: "rooftop timelapse",
      source_height: 720,
      has_audio: false,
      duration_s: 42,
    }),
    ["transcode_480p", "thumbnail_sheet"],
  );
});

test("a title stays in processing until the last planned job reports done", () => {
  const lib = new Library();
  const jobs = lib.ingest({
    asset_id: "a_2",
    owner_user_id: "u_1",
    title: "season 1 trailer",
    source_height: 2160,
    has_audio: true,
    duration_s: 95,
  });
  assert.equal(jobs.length, 4);

  lib.complete(jobs[0].job_id);
  assert.deepEqual(lib.delivery("a_2", "u_1"), {
    status: "processing",
    remaining: ["transcode_1080p", "audio_normalize", "thumbnail_sheet"],
  });

  for (const job of jobs) lib.complete(job.job_id);
  assert.equal(lib.delivery("a_2", "u_1")?.status, "ready");
});

test("another creator's session cannot read the delivery record", () => {
  const lib = new Library();
  lib.ingest({
    asset_id: "a_3",
    owner_user_id: "u_1",
    title: "b-roll",
    source_height: 1080,
    has_audio: true,
    duration_s: 6,
  });
  assert.equal(lib.delivery("a_3", "u_2"), null);
});
