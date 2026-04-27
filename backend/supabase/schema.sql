-- GYDEX Supabase schema
create extension if not exists "pgcrypto";

create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  name text not null,
  avatar_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.muscle_groups (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.exercises (
  id uuid primary key default gen_random_uuid(),
  muscle_group_id uuid not null references public.muscle_groups(id) on delete cascade,
  title text not null,
  short_description text not null,
  technique text not null,
  common_mistakes text not null,
  preview_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, exercise_id)
);

create table if not exists public.workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  title text not null,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.workout_items (
  id uuid primary key default gen_random_uuid(),
  workout_id uuid not null references public.workouts(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id) on delete cascade,
  week_day smallint not null check (week_day between 1 and 7),
  sets smallint default 3,
  reps smallint default 10,
  order_index smallint default 1
);

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users(id) on delete set null,
  author_name text not null,
  body text not null,
  rating smallint not null check (rating between 1 and 5),
  created_at timestamptz not null default now()
);

create table if not exists public.blog_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid references public.users(id) on delete set null,
  title text not null,
  slug text unique not null,
  excerpt text not null,
  content text not null,
  published boolean not null default false,
  created_at timestamptz not null default now()
);
