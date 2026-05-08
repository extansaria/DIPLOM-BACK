import express from "express";
import cors from "cors";
import pg from "pg";
import { ensureAuthTables, registerAuthRoutes } from "./auth.js";

const { Pool } = pg;

const PORT = Number(process.env.PORT || 3001);
const DATABASE_URL = process.env.DATABASE_URL;
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || "openai/gpt-oss-120b:free";
const SITE_URL = process.env.SITE_URL || "http://localhost:5180";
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

await ensureAuthTables(pool);
registerAuthRoutes(app, pool);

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

const TYPO_FIXES = {
  пррес: "пресс",
  прсс: "пресс",
  грудьь: "грудь",
  груть: "грудь",
  бицупс: "бицепс",
  жимлежа: "жим лежа",
  жимлёжа: "жим лежа"
};

const COLLOQUIAL_ALIASES = {
  бабочка: "pec deck",
  "бабочка тренажер": "pec deck",
  "тяга блока": "тяга верхнего блока",
  "жим лежа": "жим штанги лежа",
  трапеция: "трапеции",
  трапецию: "трапеции",
  трапы: "трапеции",
  дельт: "дельты",
  ягод: "ягодицы",
  рук: "руки",
  прсс: "пресс"
};

function withTypoFixes(queryText) {
  const words = normalizeUserText(queryText).split(" ").filter(Boolean);
  const fixed = words.map((w) => TYPO_FIXES[w] || w);
  return fixed.join(" ").trim();
}

function expandQueryVariants(queryText) {
  const base = withTypoFixes(queryText);
  const variants = new Set([base]);
  Object.entries(COLLOQUIAL_ALIASES).forEach(([from, to]) => {
    if (base.includes(from)) {
      variants.add(base.replace(from, to));
      variants.add(to);
    }
  });
  const words = base.split(" ").filter(Boolean);
  words.forEach((w) => {
    if (w.length >= 4) variants.add(w);
  });
  return Array.from(variants).filter(Boolean);
}

function rankRowByQuery(row, normalizedQueries) {
  const title = normalizeUserText(row.title);
  const muscle = normalizeUserText(row.muscle_group_name);
  const body = normalizeUserText(row.body_part_name);
  const all = `${title} ${muscle} ${body}`;
  let best = 999;
  normalizedQueries.forEach((q, idx) => {
    if (!q) return;
    // Priority: exact > typo-fixed/alias-expanded > partial/semantic
    if (title === q || muscle === q || body === q) best = Math.min(best, idx * 10);
    else if (title.includes(q) || muscle.includes(q) || body.includes(q)) best = Math.min(best, idx * 10 + 1);
    else if (q.length >= 4 && all.includes(q.slice(0, Math.max(3, q.length - 1)))) best = Math.min(best, idx * 10 + 2);
  });
  return best;
}

function hasSpecificMuscleIntent(queryText) {
  const q = normalizeUserText(queryText);
  const markers = [
    "трап",
    "спин",
    "груд",
    "плеч",
    "бицеп",
    "трицеп",
    "пресс",
    "ягод",
    "икр",
    "предплеч",
    "шея",
    "рук"
  ];
  return markers.some((m) => q.includes(m));
}

function isShowAllExercisesIntent(queryText) {
  const q = normalizeUserText(queryText);
  if (!q) return false;
  const asksAll = q.includes("все упражнения") || q.includes("все упражнение");
  const asksDb = q.includes("в базе") || q.includes("из базы") || q.includes("из бд") || q.includes("база");
  return asksAll || (asksDb && q.includes("упраж"));
}

function wantsAdditionalVariants(queryText) {
  const q = normalizeUserText(queryText);
  if (!q) return false;
  return (
    q.includes("еще") ||
    q.includes("ещё") ||
    q.includes("дополн") ||
    q.includes("добав") ||
    q.includes("докин") ||
    q.includes("из интернета") ||
    q.includes("внешн")
  );
}

function extractCoreExerciseQuery(queryText) {
  const q = normalizeUserText(queryText);
  if (!q) return q;
  const coreAliases = [
    ["рук", "руки"],
    ["бицеп", "бицепс"],
    ["трицеп", "трицепс"],
    ["предплеч", "предплечья"],
    ["спин", "спина"],
    ["груд", "грудь"],
    ["ног", "ноги"],
    ["икр", "икры"],
    ["ягод", "ягодицы"],
    ["плеч", "плечи"],
    ["трап", "трапеции"],
    ["пресс", "пресс"],
    ["кор", "пресс"],
    ["шея", "шея"],
    ["разминк", "разминка"],
    ["похуд", "похудение"]
  ];
  const hit = coreAliases.find(([needle]) => q.includes(needle));
  if (hit) return hit[1];
  return q;
}

async function searchExercises(queryText) {
  const variants = expandQueryVariants(queryText).map(normalizeUserText).filter(Boolean);
  if (!variants.length) return [];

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
    order by e.title asc
  `;
  const { rows } = await pool.query(sql);
  const scored = rows
    .map((row) => ({ row, score: rankRowByQuery(row, variants) }))
    .filter((x) => x.score < 999)
    .sort((a, b) => a.score - b.score || a.row.title.localeCompare(b.row.title, "ru"));

  if (scored.length) return scored.slice(0, 8).map((x) => x.row);
  if (hasSpecificMuscleIntent(queryText)) return [];
  // Never return empty when query likely means a body part or exercise intent.
  return rows.slice(0, 8);
}

async function listAllExercisesFromDb() {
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
    order by bp.name asc, mg.name asc, e.title asc
  `;
  const { rows } = await pool.query(sql);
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

function formatDbBlocks(rows) {
  if (!rows.length) return "В локальной базе пока нет упражнений.";
  return rows
    .map(
      (r, idx) =>
        `${idx + 1}) ${r.title}\n` +
        `Почему подходит: ${r.short_description || `упражнение из локальной базы (${r.body_part_name} -> ${r.muscle_group_name}).`}\n` +
        `Подсказка по технике: ${r.technique || "соблюдайте контролируемую технику и комфортную амплитуду."}`
    )
    .join("\n\n");
}

async function callOpenRouterMessages(messages) {
  if (!OPENROUTER_API_KEY) {
    return "OpenRouter API ключ не задан.";
  }

  const callOnce = async (model, timeoutMs) => {
    const ac = new AbortController();
    const timeoutId = setTimeout(() => ac.abort(), timeoutMs);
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
          model,
          messages,
          temperature: 0.4
        }),
        signal: ac.signal
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`OpenRouter error ${response.status}: ${errText}`);
      }

      const data = await response.json();
      return data?.choices?.[0]?.message?.content?.trim() || "";
    } finally {
      clearTimeout(timeoutId);
    }
  };

  try {
    const errors = [];
    let answer = await callOnce(OPENROUTER_MODEL, 30000).catch((err) => {
      errors.push(`[primary-30s] ${String(err?.message || err)}`);
      return "";
    });
    if (!answer) {
      answer = await callOnce(OPENROUTER_MODEL, 45000).catch((err) => {
        errors.push(`[primary-45s] ${String(err?.message || err)}`);
        return "";
      });
    }
    if (!answer) {
      answer = await callOnce("openrouter/auto", 45000).catch((err) => {
        errors.push(`[auto-45s] ${String(err?.message || err)}`);
        return "";
      });
    }
    if (answer) return answer;
    if (errors.length) {
      // eslint-disable-next-line no-console
      console.error("OpenRouter attempts failed:", errors.join(" | "));
    }
    throw new Error("Empty OpenRouter response");
  } catch {
    return "Временная проблема с ответом модели. Попробуйте повторить запрос через 10-20 секунд.";
  }
}

async function callOpenRouterDbStrict(userQuery, dbRows) {
  if (!OPENROUTER_API_KEY) {
    return "OpenRouter API ключ не задан.";
  }
  if (!dbRows.length) {
    const core = extractCoreExerciseQuery(userQuery);
    return `В текущей базе пока нет упражнений по запросу "${core}". Могу предложить близкие варианты или добавить внешние, если нужно.`;
  }
  const systemPrompt =
    "Ты AI-ассистент GYDEX. Отвечай на русском, дружелюбно и понятно. " +
    "Ниже передан список упражнений из локальной базы — используй только его. " +
    "Названия упражнений копируй строго без изменений. " +
    "Для каждого упражнения дай осмысленные и логичные поля: 'Почему подходит' (польза/цель), 'Подсказка по технике' (краткая техника). " +
    "Никогда не подменяй 'Почему подходит' на схему подходов/повторений. " +
    "Формат строго:\n" +
    "1) Название упражнения\nПочему подходит: ...\nПодсказка по технике: ...\n\n" +
    "Не используй таблицы и лишние заголовки.";
  const userPrompt =
    `Запрос пользователя: ${userQuery}\n\n` +
    `Упражнения из локальной БД:\n${formatExerciseList(dbRows)}\n\n` +
    "Сделай ответ только по этому списку и перечисли все упражнения из списка.";
  const generated = await callOpenRouterMessages([
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt }
  ]);
  if (!generated || generated.startsWith("Временная проблема")) {
    return formatDbBlocks(dbRows);
  }
  return generated;
}

async function buildAdditionalVariantsFromModel(userQuery, startIndex) {
  const systemPrompt =
    "Ты фитнес-ассистент. Дай только дополнительные варианты упражнений (не из локальной БД), если это уместно. " +
    "Формат строго:\n1) Название\nПочему подходит: ...\nПодсказка по технике: ...\n\n" +
    "Без таблиц, без лишнего текста.";
  const userPrompt =
    `Запрос: ${userQuery}\n` +
    "Дай 2-3 варианта, нумерацию начинай с 1.";
  const raw = await callOpenRouterMessages([
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt }
  ]);
  if (!raw || raw.startsWith("Временная проблема")) return "";
  return String(raw).replace(/(^|\n)\s*(\d+)[.)]\s/g, (_m, p1, p2) => `${p1}${startIndex + Number(p2) - 1}) `);
}

async function callOpenRouterGeneralChat(userQuery) {
  const systemPrompt =
    "Ты дружелюбный AI-ассистент GYDEX. Отвечай естественно и по-человечески на русском. " +
    "Вчитывайся в каждое слово запроса и учитывай контекст фразы целиком. " +
    "Поддерживай обычный разговор, а если тема про тренировки — помогай советом без категоричности и без выдуманных медицинских утверждений. " +
    "Не используй таблицы. Тон: теплый, живой, краткий.";
  return callOpenRouterMessages([
    { role: "system", content: systemPrompt },
    { role: "user", content: userQuery }
  ]);
}

function parseProgramPayload(raw) {
  const payload = raw && typeof raw === "object" ? raw : {};
  const sex = String(payload.sex || "male") === "female" ? "female" : "male";
  const age = Number(payload.age || 0);
  const heightCm = Number(payload.heightCm || 0);
  const weightKg = Number(payload.weightKg || 0);
  const trainingPlace = String(payload.trainingPlace || "gym") === "home" ? "home" : "gym";
  const goal = String(payload.goal || "").trim();
  const levelRaw = String(payload.level || "beginner");
  const level = ["beginner", "intermediate", "advanced"].includes(levelRaw) ? levelRaw : "beginner";
  const daysPerWeek = Math.max(1, Math.min(7, Number(payload.daysPerWeek || 3)));
  const limitations = String(payload.limitations || "").trim();
  return { sex, age, heightCm, weightKg, trainingPlace, goal, level, daysPerWeek, limitations };
}

function isHomeFriendlyExercise(row) {
  const eq = normalizeUserText(row.equipment || "");
  if (!eq) return true;
  const hardGymMarkers = ["тренажер", "блок", "машин", "эллипс", "дорожк", "велотренаж", "смит"];
  return !hardGymMarkers.some((m) => eq.includes(m));
}

function scoreExerciseByGoal(row, goalText) {
  const goal = normalizeUserText(goalText);
  if (!goal) return 0;
  const title = normalizeUserText(row.title);
  const mg = normalizeUserText(row.muscle_group_name);
  const bp = normalizeUserText(row.body_part_name);
  const all = `${title} ${mg} ${bp}`;
  let score = 0;

  if (goal.includes("похуд") || goal.includes("жир")) {
    if (all.includes("кардио")) score += 4;
    if (all.includes("пресс")) score += 2;
    if (all.includes("ног")) score += 2;
    if (all.includes("ягод")) score += 2;
  }
  if (goal.includes("мас") || goal.includes("набор") || goal.includes("сил")) {
    if (all.includes("жим")) score += 3;
    if (all.includes("тяг")) score += 3;
    if (all.includes("присед")) score += 3;
    if (all.includes("ног")) score += 2;
    if (all.includes("спин")) score += 2;
  }
  if (goal.includes("осанк") || goal.includes("спин")) {
    if (all.includes("спин")) score += 4;
    if (all.includes("трап")) score += 2;
    if (all.includes("кор") || all.includes("пресс")) score += 2;
  }
  if (goal.includes("дом")) {
    const eq = normalizeUserText(row.equipment || "");
    if (eq.includes("собственн") || eq.includes("вес тела") || eq.includes("гантел") || eq.includes("гир")) score += 2;
  }
  return score;
}

function hashText(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededShuffle(items, seedText) {
  const arr = [...items];
  let seed = hashText(seedText || "gydex");
  function rnd() {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return Math.abs(seed) / 0x7fffffff;
  }
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildDeterministicWeeklyPlan(rows, daysPerWeek) {
  const days = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
  const plan = Object.fromEntries(days.map((d) => [d, []]));
  const trainingDays = days.slice(0, daysPerWeek);
  const perDay = 5;
  let cursor = 0;
  for (const day of trainingDays) {
    const picks = [];
    const seen = new Set();
    while (picks.length < perDay && cursor < rows.length * 2) {
      const row = rows[cursor % rows.length];
      cursor += 1;
      if (!row) break;
      if (seen.has(row.slug)) continue;
      seen.add(row.slug);
      picks.push(row);
    }
    plan[day] = picks;
  }
  return plan;
}

function formatWeeklyPlanText(planByDayRows) {
  const days = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
  const lines = [];
  for (const day of days) {
    lines.push(`${day}:`);
    const rows = planByDayRows[day] || [];
    if (!rows.length) {
      lines.push("Отдых");
      lines.push("");
      continue;
    }
    rows.forEach((r, idx) => {
      lines.push(`${idx + 1}) ${r.title}`);
    });
    lines.push("");
  }
  return lines.join("\n").trim();
}

async function buildWeeklyProgramByModel(profile, rows) {
  const days = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
  const trainDaysHint = days
    .map((d, idx) => `${d}: ${idx < profile.daysPerWeek ? "тренировка" : "отдых"}`)
    .join("; ");
  const systemPrompt =
    "Ты фитнес-методист GYDEX. Составь недельный план тренировок строго из переданного списка упражнений. " +
    "Не придумывай новые упражнения. Учитывай анкету пользователя (цель, уровень, место тренировок, ограничения). " +
    "Формат строго:\n" +
    "Понедельник:\n1) Название упражнения\n2) ...\n" +
    "Вторник:\nОтдых\n" +
    "...\n" +
    "Воскресенье:\n...\n" +
    "Без таблиц, без лишних комментариев.";
  const userPrompt =
    `Анкета: пол=${profile.sex}, возраст=${profile.age}, рост=${profile.heightCm}, вес=${profile.weightKg}, место=${profile.trainingPlace}, уровень=${profile.level}, тренировок в неделю=${profile.daysPerWeek}, цель=${profile.goal}, ограничения=${profile.limitations || "нет"}.\n` +
    `Распределение дней: ${trainDaysHint}\n\n` +
    `Доступные упражнения:\n${formatExerciseList(rows)}\n\n` +
    "Сделай практичный план на 7 дней по указанному формату.";

  return callOpenRouterMessages([
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt }
  ]);
}

function isExerciseRequest(queryText) {
  const q = withTypoFixes(queryText);
  if (!q) return false;
  const expanded = expandQueryVariants(q).join(" ");
  const hints = [
    "упраж",
    "трениров",
    "рук",
    "трап",
    "спина",
    "груд",
    "ног",
    "плеч",
    "жим",
    "тяга",
    "бицеп",
    "трицеп",
    "пресс",
    "ягод",
    "похуд",
    "набор массы",
    "разминк"
  ];
  return hints.some((h) => expanded.includes(h));
}

app.post("/api/ai/chat", async (req, res) => {
  try {
    const message = String(req.body?.message || "").trim();
    if (!message) {
      return res.status(400).json({ error: "message is required" });
    }

    const showAllIntent = isShowAllExercisesIntent(message);
    const isExercise = isExerciseRequest(message) || showAllIntent;
    const rows = isExercise
      ? showAllIntent
        ? await listAllExercisesFromDb()
        : await searchExercises(extractCoreExerciseQuery(message))
      : [];

    let aiText = isExercise ? await callOpenRouterDbStrict(message, rows) : await callOpenRouterGeneralChat(message);
    if (isExercise && rows.length && wantsAdditionalVariants(message)) {
      const extra = await buildAdditionalVariantsFromModel(message, rows.length + 1);
      if (extra) aiText = `${aiText}\n\n${extra}`;
    }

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

app.post("/api/ai/program", async (req, res) => {
  try {
    const profile = parseProgramPayload(req.body || {});
    if (!profile.goal) return res.status(400).json({ error: "goal is required" });

    const allRows = await listAllExercisesFromDb();
    let candidates = profile.trainingPlace === "home" ? allRows.filter(isHomeFriendlyExercise) : allRows;
    if (!candidates.length) candidates = allRows;

    const scored = candidates
      .map((r) => ({ row: r, score: scoreExerciseByGoal(r, profile.goal) }))
      .sort((a, b) => b.score - a.score || a.row.title.localeCompare(b.row.title, "ru"))
      .map((x) => x.row);

    const seedText = `${profile.sex}|${profile.age}|${profile.heightCm}|${profile.weightKg}|${profile.trainingPlace}|${profile.level}|${profile.goal}|${profile.limitations}`;
    const shuffled = seededShuffle(scored, seedText);
    const shortList = shuffled.slice(0, Math.min(36, Math.max(18, profile.daysPerWeek * 6)));

    let answer = await buildWeeklyProgramByModel(profile, shortList);
    if (!answer || answer.startsWith("Временная проблема")) {
      const fallback = buildDeterministicWeeklyPlan(shortList, profile.daysPerWeek);
      answer = formatWeeklyPlanText(fallback);
    }

    return res.json({
      answer,
      matches: shortList.map((r) => ({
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
