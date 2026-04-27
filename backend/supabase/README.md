# Supabase backend for GYDEX

## Files

- `schema.sql` — структура таблиц для проекта.
- `policies.sql` — базовые RLS-политики.
- `seed.sql` — стартовые данные.
- `.env.example` — переменные окружения.

## Quick start

1. Создайте проект в Supabase.
2. Выполните SQL в порядке:
   - `schema.sql`
   - `policies.sql`
   - `seed.sql`
3. Подставьте значения из проекта в `.env.example` и переименуйте в `.env` при подключении клиента.

## Main entities

- users
- muscle_groups
- exercises
- favorites
- workouts
- workout_items
- reviews
- blog_posts
