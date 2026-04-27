-- Seed muscle groups
insert into public.muscle_groups (slug, name)
values
  ('chest', 'Грудь'),
  ('back', 'Спина'),
  ('legs', 'Ноги'),
  ('shoulders', 'Плечи'),
  ('arms', 'Руки'),
  ('core', 'Пресс'),
  ('glutes', 'Ягодицы')
on conflict (slug) do nothing;

-- Seed demo user
insert into public.users (id, email, name)
values
  ('11111111-1111-1111-1111-111111111111', 'student@gydex.local', 'Demo User')
on conflict (email) do nothing;

-- Seed exercises
insert into public.exercises (muscle_group_id, title, short_description, technique, common_mistakes, preview_url)
select id, 'Жим штанги лежа', 'Базовое упражнение на грудные мышцы.',
       'Сведите лопатки, опускайте штангу под контролем, выжимайте вверх.',
       'Отрыв таза, рывки, неверная ширина хвата.',
       null
from public.muscle_groups where slug = 'chest'
on conflict do nothing;

insert into public.exercises (muscle_group_id, title, short_description, technique, common_mistakes, preview_url)
select id, 'Тяга верхнего блока', 'Развитие широчайших мышц спины.',
       'Тяните рукоять к верхней части груди, без раскачки.',
       'Работа только руками, круглая спина.',
       null
from public.muscle_groups where slug = 'back'
on conflict do nothing;

insert into public.exercises (muscle_group_id, title, short_description, technique, common_mistakes, preview_url)
select id, 'Приседания со штангой', 'База для ног и ягодиц.',
       'Контролируйте колени и спину, приседайте в комфортной амплитуде.',
       'Завал коленей внутрь, отрыв пяток.',
       null
from public.muscle_groups where slug = 'legs'
on conflict do nothing;

-- Seed blog posts
insert into public.blog_posts (author_id, title, slug, excerpt, content, published)
values
  ('11111111-1111-1111-1111-111111111111', 'Как новичку начать тренировки', 'start-workout',
   'Короткий гайд для мягкого входа в тренировочный процесс.',
   'Контент статьи можно расширить после подключения CMS или редактора.',
   true),
  ('11111111-1111-1111-1111-111111111111', 'План тренировок на неделю', 'weekly-workout-plan',
   'Как распределить нагрузку по дням без перегруза.',
   'Контент статьи можно расширить под формат блога GYDEX.',
   true)
on conflict (slug) do nothing;

-- Seed reviews
insert into public.reviews (user_id, author_name, body, rating)
values
  ('11111111-1111-1111-1111-111111111111', 'Алексей', 'Очень удобная навигация по мышечным группам.', 5),
  ('11111111-1111-1111-1111-111111111111', 'Марина', 'Понравились карточки упражнений и планировщик.', 5)
on conflict do nothing;
