-- Jalankan skrip ini di Supabase SQL Editor untuk menyiapkan/memperbarui tabel Korektor LJK (SD & SMP + Multi-Role).

create extension if not exists pgcrypto;

create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  username text unique not null,
  full_name text not null,
  role text not null check (role in ('admin', 'guru_korektor')),
  school_level text not null default 'BOTH' check (school_level in ('SD', 'SMP', 'BOTH')),
  subject_area text not null default '',
  password_hash text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.app_sessions (
  token_hash text primary key,
  user_id uuid not null references public.app_users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_app_sessions_expires_at
  on public.app_sessions (expires_at);

create table if not exists public.answer_keys (
  id text primary key,
  name text not null default 'Kunci Utama',
  answers jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.grading_results (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  student_name text not null,
  student_number text not null,
  subject text not null default '[Perlu Cek]',
  class_name text not null,
  school_level text not null default 'SMP',
  question_count integer not null default 50,
  option_count integer not null default 4,
  template_type text not null default 'smp_3col',
  grader_id uuid references public.app_users(id) on delete set null,
  grader_name text not null default 'Admin',
  model_used text not null,
  score_scale text not null default 'scale100',
  duration_ms integer,
  general_notes text not null default '',
  summary jsonb not null,
  ambiguous_numbers jsonb not null,
  rows jsonb not null,
  csv text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Migrasi aman untuk tabel grading_results versi sebelumnya
alter table public.grading_results add column if not exists school_level text not null default 'SMP';
alter table public.grading_results add column if not exists question_count integer not null default 50;
alter table public.grading_results add column if not exists option_count integer not null default 4;
alter table public.grading_results add column if not exists grader_id uuid references public.app_users(id) on delete set null;
alter table public.grading_results add column if not exists grader_name text not null default 'Admin';

create index if not exists idx_grading_results_created_at
  on public.grading_results (created_at desc);

create index if not exists idx_grading_results_grader_id
  on public.grading_results (grader_id);

-- Amankan seluruh tabel dengan RLS; akses hanya melalui server API menggunakan SUPABASE_SERVICE_ROLE_KEY
alter table public.app_users enable row level security;
alter table public.app_sessions enable row level security;
alter table public.answer_keys enable row level security;
alter table public.grading_results enable row level security;

-- Segarkan cache skema PostgREST agar tabel & kolom baru langsung terbaca
notify pgrst, 'reload schema';
