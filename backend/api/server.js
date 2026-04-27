import express from "express";
import cors from "cors";
import pg from "pg";

const { Pool } = pg;

const PORT = Number(process.env.PORT || 3001);
const DATABASE_URL = process.env.DATABASE_URL;
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || "openai/gpt-oss-120b:free";
const SITE_URL = process.env.SITE_URL || "http://localhost:4173";
const SITE_NAME = process.env.SITE_NAME || "GYDEX";

if (!DATABASE_URL) {
  throw new Error("DATABASE_URL is required");
}

const pool = new Pool({
  connectionString: DATABASE_URL
});

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", async (_req, res) => {
  try {
    const { rows } = await pool.query("select now() as now");
    res.json({ ok: true, dbTime: rows[0].now });
  } catch (error) {
    res.status(500).json({ ok: false, error: String(error?.message || error) });
  }
});

app.get("/api/exercises/search", async (req, res) => {
  try {
    const q = String(req.query?.q || "").trim();
    if (!q) return res.json({ items: [] });
    const rows = await searchExercises(q);
    return res.json({
      items: rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        title: r.title,
        shortDescription: r.short_description,
        technique: r.technique,
        commonMistakes: r.common_mistakes,
        equipment: r.equipment,
        bodyPartSlug: r.body_part_slug,
        bodyPart: r.body_part_name,
        muscleGroupSlug: r.muscle_group_slug,
        muscleGroup: r.muscle_group_name
      }))
    });
  } catch (error) {
    return res.status(500).json({ error: String(error?.message || error) });
  }
});

function normalizeUserText(input) {
  return String(input || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SEMANTIC_HINT_RULES = [
  { re: /(спин|поясниц|трап|широч|крыл)/, slugs: ["back", "lats", "trapezius", "lower-back"] },
  { re: /(груд|жим|пек)/, slugs: ["chest", "pectoralis-major", "upper-chest", "lower-chest"] },
  { re: /(плеч|дельт)/, slugs: ["shoulders", "front-delt", "middle-delt", "rear-delt"] },
  { re: /(рук|бицеп|трицеп|предплеч|брах|банк)/, slugs: ["arms", "biceps", "triceps", "forearms", "brachialis"] },
  { re: /(ног|квад|бедр|икр|ягод|ягодиц|поп|булк)/, slugs: ["legs", "quadriceps", "hamstrings", "calves", "glutes"] },
  { re: /(кор|пресс|живот|кос|тал)/, slugs: ["core", "obliques"] }
];

const SEMANTIC_QUERY_EXPANSIONS = [
  { re: /\bпоп[ауеыи]?\b|\bягодиц\w*\b|\bягод\w*\b/, terms: ["ягодицы", "ягодичный", "hip thrust", "ягодичный мост"] },
  { re: /\bбанк\w*\b|\bбицух\w*\b/, terms: ["бицепс", "сгибание рук"] },
  { re: /\bкрыл\w*\b/, terms: ["широчайшая", "спина"] },
  { re: /\bпресс\b|\bживот\w*\b/, terms: ["кор", "планка"] },
  { re: /\bплечи?\b|\bдельт\w*\b/, terms: ["передняя дельта", "средняя дельта", "задняя дельта"] }
];

async function searchExercises(queryText) {
  const normalized = normalizeUserText(queryText);
  const queryTerms = new Set([normalized]);
  const slugHints = [];
  const pushHint = (slug) => {
    if (!slugHints.includes(slug)) slugHints.push(slug);
  };

  SEMANTIC_HINT_RULES.forEach((rule) => {
    if (rule.re.test(normalized)) {
      rule.slugs.forEach(pushHint);
    }
  });
  SEMANTIC_QUERY_EXPANSIONS.forEach((rule) => {
    if (rule.re.test(normalized)) {
      rule.terms.forEach((term) => queryTerms.add(term));
    }
  });

  const sql = `
    select
      e.id,
      e.slug,
      e.title,
      e.short_description,
      e.technique,
      e.common_mistakes,
      e.equipment,
      mg.slug as muscle_group_slug,
      mg.name as muscle_group_name,
      bp.slug as body_part_slug,
      bp.name as body_part_name
    from exercises e
    join muscle_groups mg on mg.id = e.muscle_group_id
    join body_parts bp on bp.id = mg.body_part_id
    where
      e.title ilike $1
      or e.short_description ilike $1
      or e.technique ilike $1
      or e.common_mistakes ilike $1
      or coalesce(e.equipment, '') ilike $1
      or mg.name ilike $1
      or mg.slug ilike $1
      or bp.name ilike $1
      or bp.slug ilike $1
      or mg.slug = any($2::text[])
      or bp.slug = any($2::text[])
    order by e.title asc
    limit 8
  `;
  const searchText = [...queryTerms].join(" ");
  const like = `%${searchText}%`;
  const { rows } = await pool.query(sql, [like, slugHints]);
  return rows;
}

function formatExerciseList(rows) {
  if (!rows.length) return "Подходящих упражнений в базе не найдено.";
  return rows
    .map(
      (r, idx) =>
        `${idx + 1}. ${r.title} (${r.body_part_name} -> ${r.muscle_group_name})\n` +
        `Описание: ${r.short_description}\n` +
        `Техника: ${r.technique}\n` +
        `Ошибки: ${r.common_mistakes}\n` +
        `Инвентарь: ${r.equipment || "не указан"}`
    )
    .join("\n\n");
}

async function callOpenRouter(userQuery, dbRows) {
  if (!OPENROUTER_API_KEY) {
    return (
      "OpenRouter API ключ не задан. Ниже релевантные упражнения из базы:\n\n" +
      formatExerciseList(dbRows)
    );
  }

  const systemPrompt =
    "Ты фитнес-ассистент приложения GYDEX. Общайся как живой доброжелательный человек: естественно, вежливо, по-русски, без канцелярита. " +
    "Умей распознавать бытовые обращения к тебе (например: 'привет', 'эй', 'слушай', 'помощник', 'агент', 'пока', 'спасибо'). " +
    "Если пользователь просто поздоровался — кратко поздоровайся в ответ и предложи помощь по тренировкам. " +
    "Если пользователь прощается — кратко попрощайся по-человечески. " +
    "Если запрос не про фитнес, вежливо уточни, чем помочь по тренировкам/упражнениям. " +
    "Сначала используй упражнения из локальной базы данных, но можешь дополнять ответ общими фитнес-знаниями. " +
    "Если в базе мало данных, дай полезные альтернативы и рекомендации. " +
    "Пиши только простым текстом: короткие абзацы и списки. Не используй markdown-таблицы, символы таблиц (|, ---) и любые табличные форматы. " +
    "Тон: дружелюбно, кратко, по делу.";

  const userPrompt =
    `Запрос пользователя: ${userQuery}\n\n` +
    `Упражнения из БД:\n${dbRows.length ? formatExerciseList(dbRows) : "Нет релевантных упражнений в локальной БД"}\n\n` +
    "Если в сообщении только приветствие/прощание — ответь по-человечески в 1-2 фразах без списка упражнений.\n" +
    "Во всех остальных случаях сформируй ответ строго в формате:\n" +
    "1) Название упражнения\nПочему подходит: ...\nПодсказка по технике: ...\n\n" +
    "Сделай 2-5 упражнений. Сначала укажи варианты из локальной БД (если есть), потом можно добавить внешние варианты. Без таблиц.";

  const ac = new AbortController();
  const timeoutId = setTimeout(() => ac.abort(), 25000);
  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${OPENROUTER_API_KEY}`,
        "HTTP-Referer": SITE_URL,
        "X-Title": SITE_NAME
      },
      body: JSON.stringify({
        model: OPENROUTER_MODEL,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        temperature: 0.4
      }),
      signal: ac.signal
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`OpenRouter error ${response.status}: ${errText}`);
    }

    const data = await response.json();
    return data?.choices?.[0]?.message?.content?.trim() || "Не удалось получить ответ от модели.";
  } catch {
    if (dbRows.length) {
      return (
        "1) " + dbRows[0].title + "\n" +
        "Почему подходит: это релевантное упражнение из вашей базы под текущий запрос.\n" +
        "Подсказка по технике: выполняйте движение в контролируемой амплитуде без рывков."
      );
    }
    return (
      "1) Уточните цель\n" +
      "Почему подходит: я не получил ответ от внешней модели вовремя.\n" +
      "Подсказка по технике: укажите мышечную группу или цель (например: грудь, спина, похудение), и я подберу точнее."
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

app.post("/api/ai/chat", async (req, res) => {
  try {
    const message = String(req.body?.message || "").trim();
    if (!message) {
      return res.status(400).json({ error: "message is required" });
    }

    const rows = await searchExercises(message);
    const aiText = await callOpenRouter(message, rows);

    return res.json({
      answer: aiText,
      matches: rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        title: r.title,
        bodyPartSlug: r.body_part_slug,
        bodyPart: r.body_part_name,
        muscleGroupSlug: r.muscle_group_slug,
        muscleGroup: r.muscle_group_name
      }))
    });
  } catch (error) {
    return res.status(500).json({ error: String(error?.message || error) });
  }
});

app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`AI API started on :${PORT}`);
});
