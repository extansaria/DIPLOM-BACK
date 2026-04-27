# GYDEX — backend

REST API на **Node.js** (**Express** + **PostgreSQL**): поиск упражнений, AI-чат через OpenRouter, health-check.

Дополнительно в репозитории лежит черновая схема **Supabase** (`backend/supabase/*.sql`) — не обязательна для текущего Docker-стека с Postgres.

## Структура

- `backend/api/server.js` — приложение Express.
- `backend/api/Dockerfile` — образ API (контекст сборки — корень репозитория).
- `backend/postgres/init.sql` — начальная схема и данные для Postgres (подключается в контейнер БД).
- `backend/supabase/` — SQL для альтернативного варианта с Supabase (схема, политики, seed).

## Запуск через Docker

Из корня репозитория:

```bash
docker compose up -d --build
```

- API: [http://localhost:3001](http://localhost:3001) — например `GET /api/health`.
- Postgres: `localhost:5432`, БД `diploom`, пользователь/пароль `postgres`/`postgres`.

Переменная `OPENROUTER_API_KEY` нужна для `POST /api/ai/chat`. Задайте её в `.env` рядом с `docker-compose.yml` или в окружении перед `docker compose up`.

## Локальный запуск без Docker

1. Поднимите Postgres и выполните `backend/postgres/init.sql` (или используйте только Docker для БД).
2. `cp .env.example .env` и задайте `DATABASE_URL`, при необходимости `OPENROUTER_API_KEY`.
3. `npm install` и `npm start`.

## NPM

```bash
npm install
npm start
```

Корневой `package.json` содержит только зависимости API.
