-- Teachers who share a class with its owner (classes.teacher_id).
create table class_teachers (
  class_id uuid not null references classes on delete cascade,
  teacher_id uuid not null references users on delete cascade,
  added_at timestamptz not null default now(),
  primary key (class_id, teacher_id)
);
create index on class_teachers (teacher_id);

-- Kept apart from class_members, so waiting students cannot reach anything by mistake.
create table join_requests (
  class_id uuid not null references classes on delete cascade,
  student_id uuid not null references users on delete cascade,
  requested_at timestamptz not null default now(),
  primary key (class_id, student_id)
);
create index on join_requests (student_id);
