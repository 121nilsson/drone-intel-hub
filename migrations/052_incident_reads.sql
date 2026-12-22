-- What the incident reader (src/shared/infra/incidents/reader.server.ts) found in posts
-- worded like an attack: one row per post. An empty list is an answer, so no post is read twice. The
-- incidents on the Events page are computed from these rows and never stored.
--
-- items is null until a reply could be read; attempts counts the unreadable replies under
-- attempts_version, so a new prompt version tries a post again that an older one gave up on.
-- run_id is the run that wrote the reading, as its ledger row names it: an undo touches only the
-- readings its run wrote, never what a later run read in the same post.
-- withdrawn_at takes a reading out of the page (the owner's undo, or the check after each run) and
-- put_back_at is the owner returning it, after which that check leaves it alone.
--
-- incident_control_answers holds the reader's newest answer to each control (a post written with
-- its answer) per provider, model and prompt version: the gate it writes under.
--
-- Idempotent.

create table if not exists incident_reads (
  post_id          text primary key,
  prompt_version   text not null,
  provider         text not null,
  model            text not null,
  read_at          timestamptz not null default now(),
  run_id           text,
  attempts         int not null default 0,
  attempts_version text,
  items            jsonb,
  withdrawn_at     timestamptz,
  withdrawn_reason text,
  put_back_at      timestamptz
);

create index if not exists incident_reads_read_at_idx on incident_reads (read_at desc);

create table if not exists incident_control_answers (
  control_id     text not null,
  provider       text not null,
  model          text not null,
  prompt_version text not null,
  asked_at       timestamptz not null default now(),
  is_right       boolean not null,
  items          jsonb not null,
  primary key (control_id, provider, model, prompt_version)
);
