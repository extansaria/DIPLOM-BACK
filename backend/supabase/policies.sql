-- Enable RLS
alter table public.users enable row level security;
alter table public.muscle_groups enable row level security;
alter table public.exercises enable row level security;
alter table public.favorites enable row level security;
alter table public.workouts enable row level security;
alter table public.workout_items enable row level security;
alter table public.reviews enable row level security;
alter table public.blog_posts enable row level security;

-- Public read for catalog content
create policy "public read muscle groups" on public.muscle_groups
for select using (true);

create policy "public read exercises" on public.exercises
for select using (true);

create policy "public read blog posts" on public.blog_posts
for select using (published = true);

create policy "public read reviews" on public.reviews
for select using (true);

-- User profile access
create policy "users can read own profile" on public.users
for select using (auth.uid() = id);

create policy "users can update own profile" on public.users
for update using (auth.uid() = id);

-- Favorites access
create policy "users can read own favorites" on public.favorites
for select using (auth.uid() = user_id);

create policy "users can insert own favorites" on public.favorites
for insert with check (auth.uid() = user_id);

create policy "users can delete own favorites" on public.favorites
for delete using (auth.uid() = user_id);

-- Workouts access
create policy "users can read own workouts" on public.workouts
for select using (auth.uid() = user_id);

create policy "users can manage own workouts" on public.workouts
for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "users can read items of own workouts" on public.workout_items
for select using (
  exists (
    select 1 from public.workouts w
    where w.id = workout_id and w.user_id = auth.uid()
  )
);

create policy "users can manage items of own workouts" on public.workout_items
for all using (
  exists (
    select 1 from public.workouts w
    where w.id = workout_id and w.user_id = auth.uid()
  )
) with check (
  exists (
    select 1 from public.workouts w
    where w.id = workout_id and w.user_id = auth.uid()
  )
);

-- Reviews write (authenticated users)
create policy "authenticated users can add reviews" on public.reviews
for insert with check (auth.role() = 'authenticated');
