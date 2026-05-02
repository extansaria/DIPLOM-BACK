-- Пользователи: пароль — bcrypt-хеш; email и отображаемое имя — шифрование на стороне приложения (AES-256-GCM).
create table if not exists app_users (
  id uuid primary key default gen_random_uuid(),
  nickname text not null,
  nickname_lower text not null unique,
  password_hash text,
  google_sub text,
  email_cipher text,
  email_lower text,
  display_name_cipher text,
  created_at timestamptz not null default now()
);

create unique index if not exists app_users_google_sub_uidx on app_users(google_sub) where google_sub is not null;
create unique index if not exists app_users_email_lower_uidx on app_users(email_lower) where email_lower is not null;

create table if not exists user_favorites (
  user_id uuid not null references app_users(id) on delete cascade,
  exercise_slug text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, exercise_slug)
);

create table if not exists user_workout_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references app_users(id) on delete cascade,
  day_name text not null,
  exercise_slug text not null,
  position int not null default 0
);

create index if not exists user_workout_items_user_day_pos on user_workout_items(user_id, day_name, position);

-- Одноразовые токены сброса пароля (в API хранится только SHA-256 от токена).
create table if not exists password_reset_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references app_users(id) on delete cascade,
  token_hash text not null,
  expires_at timestamptz not null
);

create index if not exists password_reset_tokens_token_hash on password_reset_tokens(token_hash);
