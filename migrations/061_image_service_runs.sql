-- What each run that asked the second image model (shared/infra/media/image-features.server.ts) about
-- pictures took, for the charts on the Images page.
--
-- model_* is the time the service says the model took on a picture; answer_* is the time until the app had
-- its answer, which also holds the picture's way there and the app's own waiting. failed are pictures the
-- service could not do, and failure is set when it stopped answering and the run was cut short.
--
-- Idempotent.

create table if not exists image_service_runs (
  run              text        primary key,
  at               timestamptz not null,
  task             text        not null,
  device           text,
  pictures         int         not null,
  failed           int         not null,
  model_median_ms  real,
  model_p95_ms     real,
  answer_median_ms real,
  answer_p95_ms    real,
  wall_ms          real        not null,
  failure          text
);
create index if not exists image_service_runs_at_idx on image_service_runs (at desc);
