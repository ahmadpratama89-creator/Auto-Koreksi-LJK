-- Jalankan skrip ini di Supabase SQL Editor untuk menyiapkan tabel Korektor LJK.

create extension if not exists pgcrypto;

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
  template_type text not null default 'smp_3col',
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

create index if not exists idx_grading_results_created_at
  on public.grading_results (created_at desc);

-- Amankan tabel dengan RLS; akses dilakukan melalui server API menggunakan SUPABASE_SERVICE_ROLE_KEY
alter table public.answer_keys enable row level security;
alter table public.grading_results enable row level security;

-- Segarkan cache skema PostgREST agar tabel langsung terbaca
notify pgrst, 'reload schema';
