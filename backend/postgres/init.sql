create extension if not exists "pgcrypto";

create table if not exists body_parts (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists muscle_groups (
  id uuid primary key default gen_random_uuid(),
  body_part_id uuid not null references body_parts(id) on delete cascade,
  slug text unique not null,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists exercises (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  muscle_group_id uuid not null references muscle_groups(id) on delete cascade,
  title text not null,
  short_description text not null,
  technique text not null,
  common_mistakes text not null,
  equipment text,
  preview_url text,
  created_at timestamptz not null default now()
);

insert into body_parts (slug, name)
values
  ('arms', 'Руки'),
  ('shoulders', 'Плечи'),
  ('chest', 'Грудь'),
  ('back', 'Спина'),
  ('core', 'Кор'),
  ('legs', 'Ноги')
on conflict (slug) do update set name = excluded.name;

insert into muscle_groups (body_part_id, slug, name)
select bp.id, v.slug, v.name
from (
  values
    ('arms', 'biceps', 'Бицепс'),
    ('arms', 'triceps', 'Трицепс'),
    ('arms', 'forearms', 'Предплечья'),
    ('arms', 'brachialis', 'Брахиалис'),
    ('shoulders', 'front-delt', 'Передняя дельта'),
    ('shoulders', 'middle-delt', 'Средняя дельта'),
    ('shoulders', 'rear-delt', 'Задняя дельта'),
    ('chest', 'pectoralis-major', 'Большая грудная'),
    ('chest', 'upper-chest', 'Верх груди'),
    ('chest', 'lower-chest', 'Низ груди'),
    ('back', 'lats', 'Широчайшая'),
    ('back', 'trapezius', 'Трапеция'),
    ('back', 'lower-back', 'Поясница'),
    ('core', 'core', 'Пресс'),
    ('core', 'obliques', 'Косые мышцы пресса'),
    ('legs', 'quadriceps', 'Квадрицепс'),
    ('legs', 'hamstrings', 'Бицепс бедра'),
    ('legs', 'calves', 'Икры'),
    ('legs', 'glutes', 'Ягодицы')
) as v(body_part_slug, slug, name)
join body_parts bp on bp.slug = v.body_part_slug
on conflict (slug) do update
set name = excluded.name,
    body_part_id = excluded.body_part_id;

insert into exercises (slug, muscle_group_id, title, short_description, technique, common_mistakes, equipment)
select v.slug, mg.id, v.title, v.short_description, v.technique, v.common_mistakes, v.equipment
from (
  values
    ('bench-press', 'pectoralis-major', 'Жим штанги лежа', 'Базовое упражнение для развития грудных мышц, трицепса и передней дельты.', 'Лопатки сведены, стопы прижаты к полу. Опускайте штангу к середине груди под контролем, выжимайте вверх без резких рывков.', 'Отрыв таза от скамьи, слишком широкий хват, неконтролируемая амплитуда.', 'Штанга, скамья'),
    ('lat-pulldown', 'lats', 'Тяга верхнего блока', 'Упражнение для широчайших мышц спины и общего развития тяговой силы.', 'Держите корпус слегка отклоненным назад, тяните рукоять к верхней части груди, контролируйте возврат.', 'Сильное раскачивание, тяга руками без включения спины, круглая поясница.', 'Тренажер верхнего блока'),
    ('squat', 'quadriceps', 'Приседания со штангой', 'Ключевое базовое упражнение для квадрицепсов, ягодиц и мышц-стабилизаторов.', 'Стопы чуть шире плеч, спина нейтральна. Уходите тазом назад и вниз до параллели бедра с полом.', 'Завал коленей внутрь, округление спины, отрыв пяток.', 'Штанга'),
    ('ohp', 'front-delt', 'Жим гантелей сидя', 'Силовое упражнение для передней и средней дельты.', 'Сохраняйте нейтральную спину, выжимайте гантели вверх по дуге и плавно опускайте.', 'Чрезмерный прогиб в пояснице, рывок в нижней точке.', 'Гантели'),
    ('curl', 'biceps', 'Сгибание рук с EZ-грифом', 'Классическое упражнение на бицепс.', 'Прижмите локти к корпусу, поднимайте вес без раскачки, опускайте медленно.', 'Подключение корпуса, отведение локтей вперед.', 'EZ-гриф'),
    ('plank', 'core', 'Планка', 'Статическое упражнение для укрепления мышц кора.', 'Локти под плечами, корпус в прямой линии от головы до пяток.', 'Провисание поясницы, поднятый таз, задержка дыхания.', 'Собственный вес'),
    ('side-plank', 'obliques', 'Боковая планка', 'Статика для косых мышц живота и стабилизации корпуса.', 'Опора на локоть и край стопы, таз не проваливается, линия плечо—таз—колено ровная.', 'Завал корпуса вперед или назад, слишком высокий или низкий таз.', 'Собственный вес'),
    ('cable-twist', 'obliques', 'Повороты на блоке стоя', 'Динамическое упражнение на косые с контролируемым поворотом корпуса.', 'Руки почти прямые, поворот из грудного отдела, ноги стабильны, амплитуда без рывка.', 'Работа руками вместо корпуса, чрезмерный разворот в пояснице.', 'Тренажер с верхним/нижним блоком'),
    ('hip-thrust', 'glutes', 'Ягодичный мост', 'Эффективное упражнение на ягодичные мышцы.', 'Упор лопатками в скамью, толчок тазом вверх до прямой линии колени-таз-плечи.', 'Переразгибание в пояснице, узкая постановка стоп.', 'Скамья, штанга/блин')
) as v(slug, muscle_group_slug, title, short_description, technique, common_mistakes, equipment)
join muscle_groups mg on mg.slug = v.muscle_group_slug
on conflict (slug) do update set
  title = excluded.title,
  short_description = excluded.short_description,
  technique = excluded.technique,
  common_mistakes = excluded.common_mistakes,
  equipment = excluded.equipment,
  muscle_group_id = excluded.muscle_group_id;
