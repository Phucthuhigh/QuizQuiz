create table homework (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references classes on delete cascade,
  author_id uuid references users on delete set null,
  title text not null,
  body text not null default '',
  file_ids uuid[] not null default '{}',
  due_at timestamptz,
  allow_late boolean not null default true,
  created_at timestamptz not null default now()
);
create index on homework (class_id, created_at);
create index on homework using gin (file_ids);

-- A student's work: a draft until submitted_at is set. "redo" means a teacher asked for it again.
create table homework_work (
  homework_id uuid not null references homework on delete cascade,
  student_id uuid not null references users on delete cascade,
  file_ids uuid[] not null default '{}',
  note text not null default '',
  submitted_at timestamptz,
  redo boolean not null default false,
  score double precision,
  comment text not null default '',
  graded_at timestamptz,
  primary key (homework_id, student_id)
);
create index on homework_work (student_id);
create index on homework_work using gin (file_ids);
