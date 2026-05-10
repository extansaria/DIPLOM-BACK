# GYDEX — backend

REST API на **Node.js** и **PostgreSQL**: поиск упражнений, авторизация, AI-чат через OpenRouter, health-check. В Docker фронт (nginx) проксирует запросы к API по префиксу `/api`.

**Публичный сайт (полный стек):** [https://uneasily-engrossing.cloudpub.ru/](https://uneasily-engrossing.cloudpub.ru/)

## Структура

- `backend/api/server.js` — точка входа HTTP API.
- `backend/api/Dockerfile` — образ API (контекст сборки — корень репозитория).
- `backend/postgres/init.sql`, `backend/postgres/02-users-auth.sql` — схема и данные для Postgres (подключаются в контейнер БД).
- `Dockerfile` — сборка статики фронтенда для сервиса `diploom-web`.
- `docker-compose.yml` — веб (nginx + SPA), API и PostgreSQL.

## Запуск через Docker

Из корня репозитория:

```bash
docker compose up -d --build
```

- **Веб-приложение и API через прокси:** [http://localhost:5180](http://localhost:5180) — проверка: [http://localhost:5180/api/health](http://localhost:5180/api/health).
- **PostgreSQL:** `localhost:5181`, БД `diploom`, пользователь/пароль `postgres`/`postgres`.

Скопируйте `.env.example` в `.env`. Для AI-чата задайте `OPENROUTER_API_KEY`.

## Публикация через Cloud Pub

После `docker compose up -d` можно опубликовать сервис в интернете через **Cloud Pub** ([cloudpub.ru](https://cloudpub.ru)): направьте туннель на порт **5180** (nginx отдаёт SPA и проксирует `/api` к контейнеру API).

Пример публичного URL: **https://uneasily-engrossing.cloudpub.ru/**

Для входа через Google добавьте точный URL сайта (с `https`, без лишнего слэша) в **Authorized JavaScript origins** в Google Cloud Console — см. комментарии в `.env.example`.

## Локальный запуск API без Docker

1. Поднимите PostgreSQL и выполните скрипты из `backend/postgres/`.
2. `cp .env.example .env` — укажите `DATABASE_URL` и при необходимости `OPENROUTER_API_KEY`.
3. `npm install`, затем из корня репозитория:

```bash
node backend/api/server.js
```

## Сборка фронтенда (артефакт для nginx)

```bash
npm install
npm run build
```

Корневой `package.json` объединяет зависимости API и фронтенда для образа Docker.
