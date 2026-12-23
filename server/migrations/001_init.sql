create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  role text not null check (role in ('admin', 'teacher', 'student')),
  status text not null default 'active' check (status in ('active', 'pending', 'disabled')),
  password_hash text not null,
  must_change_password boolean not null default false,
  failed_logins int not null default 0,
  locked_until timestamptz,
  prefs jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table sessions (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index on sessions (user_id);

create table files (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users on delete cascade,
  name text not null,
  mime text not null,
  size int not null,
  created_at timestamptz not null default now()
);
create index on files (owner_id);

create table classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references users on delete cascade,
  name text not null,
  subject text not null,
  grade int not null,
  description text not null default '',
  join_code text not null unique,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create index on classes (teacher_id);

create table class_members (
  class_id uuid not null references classes on delete cascade,
  student_id uuid not null references users on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (class_id, student_id)
);
create index on class_members (student_id);

create table posts (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references classes on delete cascade,
  author_id uuid not null references users on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);
create index on posts (class_id, created_at);

create table materials (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users on delete cascade,
  title text not null,
  description text not null default '',
  topic text not null default '',
  file_id uuid references files,
  url text,
  created_at timestamptz not null default now(),
  check ((file_id is null) <> (url is null))
);
create index on materials (owner_id);
create index on materials (file_id);

create table material_classes (
  material_id uuid not null references materials on delete cascade,
  class_id uuid not null references classes on delete cascade,
  primary key (material_id, class_id)
);
create index on material_classes (class_id);

create table exams (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users on delete cascade,
  title text not null,
  subject text not null,
  grade int not null,
  description text not null default '',
  questions jsonb not null default '[]',
  file_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on exams (owner_id);
create index on exams using gin (file_ids);

create table assignments (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references exams,
  class_id uuid references classes on delete cascade,
  code text not null unique,
  opens_at timestamptz,
  closes_at timestamptz,
  duration_min int,
  max_attempts int,
  shuffle boolean not null default false,
  reveal text not null check (reveal in ('none', 'score', 'answers', 'answers_after_close')),
  created_at timestamptz not null default now()
);
create index on assignments (exam_id);
create index on assignments (class_id);

create table attempts (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references assignments on delete cascade,
  student_id uuid not null references users on delete cascade,
  started_at timestamptz not null default now(),
  deadline timestamptz,
  submitted_at timestamptz,
  layout jsonb not null,
  answers jsonb not null default '{}',
  file_ids uuid[] not null default '{}',
  marks jsonb not null default '{}',
  points jsonb not null default '{}',
  score double precision,
  max_score double precision,
  needs_grading boolean not null default false,
  leaves int not null default 0
);
create index on attempts (assignment_id, student_id);
create index on attempts (student_id);
create index on attempts using gin (file_ids);
create unique index one_open_attempt on attempts (assignment_id, student_id) where submitted_at is null;
create index on attempts (deadline) where submitted_at is null;

create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid references users on delete set null,
  action text not null,
  target text not null default '',
  ip text not null
);
create index on audit_log (at)
