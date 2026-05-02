import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";

const JWT_SECRET = process.env.JWT_SECRET || "gydex-dev-jwt-secret-change-in-production";
const JWT_EXPIRES = "30d";

function getFieldKey() {
  const hex = process.env.USER_FIELD_ENCRYPTION_KEY;
  if (hex && /^[0-9a-fA-F]{64}$/.test(hex)) {
    return Buffer.from(hex, "hex");
  }
  return crypto.scryptSync(JWT_SECRET, "gydex-user-fields-v1", 32);
}

export function encryptUserField(plain) {
  if (plain == null || plain === "") return null;
  const key = getFieldKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export function decryptUserField(blob) {
  if (!blob) return "";
  try {
    const buf = Buffer.from(blob, "base64");
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const data = buf.subarray(28);
    const key = getFieldKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

export function validateNickname(nickname) {
  const n = String(nickname || "").trim();
  if (n.length < 2 || n.length > 32) {
    return { ok: false, error: "Имя: от 2 до 32 символов." };
  }
  if (!/^[a-zA-Z0-9_\-.а-яА-ЯёЁ]+$/.test(n)) {
    return { ok: false, error: "Имя: только буквы, цифры, _, - и точка." };
  }
  return { ok: true, value: n, lower: n.toLowerCase() };
}

export function validateEmail(email) {
  const e = String(email || "").trim();
  if (!e) return { ok: false, error: "Укажите email." };
  if (e.length > 254) return { ok: false, error: "Email слишком длинный." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return { ok: false, error: "Некорректный email." };
  return { ok: true, value: e };
}

export function validatePassword(password) {
  const p = String(password || "");
  const letters = (p.match(/[a-zA-Zа-яА-ЯёЁ]/g) || []).length;
  const hasDigit = /\d/.test(p);
  if (letters < 6 || !hasDigit) {
    return { ok: false, error: "Пароль: минимум 6 букв и хотя бы одна цифра." };
  }
  if (p.length < 7) {
    return { ok: false, error: "Пароль слишком короткий." };
  }
  return { ok: true, value: p };
}

export function signUserToken(userId, nicknameLower) {
  return jwt.sign({ sub: userId, nick: nicknameLower }, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}

export function verifyUserToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

export async function ensureAuthTables(pool) {
  await pool.query(`
    create table if not exists app_users (
      id uuid primary key default gen_random_uuid(),
      nickname text not null,
      nickname_lower text not null unique,
      password_hash text not null,
      email_cipher text,
      display_name_cipher text,
      created_at timestamptz not null default now()
    );
  `);
  await pool.query(`
    create table if not exists user_favorites (
      user_id uuid not null references app_users(id) on delete cascade,
      exercise_slug text not null,
      created_at timestamptz not null default now(),
      primary key (user_id, exercise_slug)
    );
  `);
  await pool.query(`
    create table if not exists user_workout_items (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references app_users(id) on delete cascade,
      day_name text not null,
      exercise_slug text not null,
      position int not null default 0
    );
  `);
  await pool.query(`
    create index if not exists user_workout_items_user_day_pos on user_workout_items(user_id, day_name, position);
  `);
  await pool.query(`
    create table if not exists password_reset_tokens (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references app_users(id) on delete cascade,
      token_hash text not null,
      expires_at timestamptz not null
    );
  `);
  await pool.query(`
    create index if not exists password_reset_tokens_token_hash on password_reset_tokens(token_hash);
  `);
  await pool.query(`alter table app_users add column if not exists google_sub text`);
  await pool.query(`
    create unique index if not exists app_users_google_sub_uidx on app_users(google_sub) where google_sub is not null
  `);
  try {
    await pool.query(`alter table app_users alter column password_hash drop not null`);
  } catch {
    /* ignore */
  }
  await pool.query(`alter table app_users add column if not exists email_lower text`);
  await pool.query(`
    create unique index if not exists app_users_email_lower_uidx on app_users(email_lower) where email_lower is not null
  `);
  await backfillEmailLower(pool);
}

async function backfillEmailLower(pool) {
  try {
    const { rows } = await pool.query(
      "select id, email_cipher from app_users where (email_lower is null or email_lower = '') and email_cipher is not null"
    );
    for (const r of rows) {
      const plain = decryptUserField(r.email_cipher);
      if (!plain) continue;
      const el = plain.toLowerCase();
      try {
        await pool.query("update app_users set email_lower = $1 where id = $2 and (email_lower is null or email_lower = '')", [
          el,
          r.id
        ]);
      } catch {
        /* duplicate email_lower — пропуск */
      }
    }
  } catch {
    /* ignore */
  }
}

function googleNicknameBaseFromEmail(email) {
  const local = String(email || "").split("@")[0] || "user";
  let s = local.replace(/[^a-zA-Z0-9_\-.а-яА-ЯёЁ]/g, "_").replace(/_+/g, "_");
  if (s.length < 2) s = `g_${s}`;
  if (s.length > 28) s = s.slice(0, 28);
  return s;
}

function hashResetToken(plain) {
  return crypto.createHash("sha256").update(String(plain), "utf8").digest("hex");
}

function authMiddleware(pool) {
  return async (req, res, next) => {
    const h = req.headers.authorization;
    const token = typeof h === "string" && h.startsWith("Bearer ") ? h.slice(7).trim() : null;
    if (!token) {
      req.userId = null;
      return next();
    }
    const payload = verifyUserToken(token);
    if (!payload?.sub) {
      req.userId = null;
      return next();
    }
    const { rows } = await pool.query("select id, nickname, nickname_lower from app_users where id = $1", [payload.sub]);
    if (!rows.length) {
      req.userId = null;
      return next();
    }
    req.userId = rows[0].id;
    req.userNickname = rows[0].nickname;
    next();
  };
}

function requireAuth(req, res, next) {
  if (!req.userId) return res.status(401).json({ error: "Требуется вход" });
  next();
}

export function registerAuthRoutes(app, pool) {
  const attachUser = authMiddleware(pool);
  app.use(attachUser);

  app.get("/api/auth/google-client-id", (_req, res) => {
    const clientId = process.env.GOOGLE_CLIENT_ID || "";
    return res.json({ clientId });
  });

  app.post("/api/auth/google", async (req, res) => {
    const googleClientId = process.env.GOOGLE_CLIENT_ID || "";
    if (!googleClientId) {
      return res.status(503).json({ error: "Вход через Google не настроен (задайте GOOGLE_CLIENT_ID)." });
    }
    const credential = String(req.body?.credential || "").trim();
    if (!credential) {
      return res.status(400).json({ error: "Нет токена Google." });
    }
    try {
      const client = new OAuth2Client(googleClientId);
      const ticket = await client.verifyIdToken({
        idToken: credential,
        audience: googleClientId
      });
      const p = ticket.getPayload();
      if (!p?.sub || !p.email) {
        return res.status(400).json({ error: "Некорректные данные Google." });
      }
      if (!p.email_verified) {
        return res.status(400).json({ error: "Подтвердите email в аккаунте Google и повторите вход." });
      }
      const googleSub = p.sub;
      const email = String(p.email).toLowerCase();
      const displayName = (p.name && String(p.name).trim()) || email.split("@")[0];

      let { rows } = await pool.query(
        "select id, nickname, nickname_lower, email_cipher, display_name_cipher from app_users where google_sub = $1",
        [googleSub]
      );
      if (rows.length) {
        const token = signUserToken(rows[0].id, rows[0].nickname_lower);
        const emailDec = decryptUserField(rows[0].email_cipher);
        const displayNameDec = decryptUserField(rows[0].display_name_cipher) || rows[0].nickname;
        return res.json({
          token,
          user: {
            id: rows[0].id,
            nickname: rows[0].nickname,
            email: emailDec,
            displayName: displayNameDec
          }
        });
      }

      const base = googleNicknameBaseFromEmail(email);
      let attempt = base;
      let created = null;
      for (let i = 0; i < 24; i++) {
        const nickCheck = validateNickname(attempt);
        if (!nickCheck.ok) {
          attempt = `${base}_${crypto.randomBytes(2).toString("hex")}`;
          continue;
        }
        try {
          const emailCipher = encryptUserField(email);
          const nameCipher = encryptUserField(displayName);
          const ins = await pool.query(
            `insert into app_users (nickname, nickname_lower, password_hash, google_sub, email_cipher, email_lower, display_name_cipher)
             values ($1, $2, null, $3, $4, $5, $6)
             returning id, nickname, nickname_lower`,
            [nickCheck.value, nickCheck.lower, googleSub, emailCipher, email, nameCipher]
          );
          created = ins.rows[0];
          break;
        } catch (e) {
          if (e.code === "23505") {
            attempt = `${base}_${crypto.randomBytes(3).toString("hex")}`;
            continue;
          }
          throw e;
        }
      }
      if (!created) {
        return res.status(500).json({ error: "Не удалось создать имя для аккаунта." });
      }
      const token = signUserToken(created.id, created.nickname_lower);
      return res.status(201).json({
        token,
        user: {
          id: created.id,
          nickname: created.nickname,
          email,
          displayName
        }
      });
    } catch (e) {
      const msg = String(e?.message || e);
      if (msg.includes("Token used too late") || msg.includes("expired")) {
        return res.status(401).json({ error: "Сессия Google устарела. Попробуйте снова." });
      }
      return res.status(400).json({ error: "Не удалось проверить аккаунт Google." });
    }
  });

  app.post("/api/auth/register", async (req, res) => {
    try {
      const nickCheck = validateNickname(req.body?.nickname);
      if (!nickCheck.ok) return res.status(400).json({ error: nickCheck.error });
      const passCheck = validatePassword(req.body?.password);
      if (!passCheck.ok) return res.status(400).json({ error: passCheck.error });
      const emailCheck = validateEmail(req.body?.email);
      if (!emailCheck.ok) return res.status(400).json({ error: emailCheck.error });
      const email = emailCheck.value;
      const displayName = String(req.body?.displayName || "").trim();
      const hash = await bcrypt.hash(passCheck.value, 12);
      const emailCipher = encryptUserField(email);
      const nameCipher = displayName ? encryptUserField(displayName) : null;
      const emailLower = email.toLowerCase();
      const { rows } = await pool.query(
        `insert into app_users (nickname, nickname_lower, password_hash, email_cipher, email_lower, display_name_cipher)
         values ($1, $2, $3, $4, $5, $6)
         returning id, nickname`,
        [nickCheck.value, nickCheck.lower, hash, emailCipher, emailLower, nameCipher]
      );
      const token = signUserToken(rows[0].id, nickCheck.lower);
      return res.status(201).json({
        token,
        user: {
          id: rows[0].id,
          nickname: rows[0].nickname,
          email: email,
          displayName: displayName || nickCheck.value
        }
      });
    } catch (e) {
      if (e.code === "23505") {
        return res.status(409).json({ error: "Это имя или email уже заняты." });
      }
      return res.status(500).json({ error: String(e?.message || e) });
    }
  });

  app.post("/api/auth/forgot-password", async (req, res) => {
    const rawNick = String(req.body?.nickname || req.body?.email || "").trim();
    const generic = {
      ok: true,
      message:
        "Если такое имя зарегистрировано, дальнейшие шаги зависят от настроек сервиса: письмо на email или тестовый режим с кодом в ответе."
    };
    if (!rawNick) {
      return res.status(400).json({ error: "Укажите имя." });
    }
    const lower = rawNick.toLowerCase();
    try {
      const { rows } = await pool.query(
        "select id from app_users where nickname_lower = $1 or (email_lower is not null and email_lower = $1)",
        [lower]
      );
      if (!rows.length) {
        return res.json(generic);
      }
      const plainToken = crypto.randomBytes(32).toString("hex");
      const tokenHash = hashResetToken(plainToken);
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
      await pool.query("delete from password_reset_tokens where user_id = $1", [rows[0].id]);
      await pool.query(
        "insert into password_reset_tokens (user_id, token_hash, expires_at) values ($1, $2, $3)",
        [rows[0].id, tokenHash, expiresAt]
      );
      const returnToken = process.env.PASSWORD_RESET_RETURN_TOKEN === "1";
      if (returnToken) {
        return res.json({
          ok: true,
          message: "Используйте код ниже для установки нового пароля (действует 1 час).",
          resetToken: plainToken
        });
      }
      console.warn(
        `[auth] Запрошен сброс пароля для имени «${lower}». Чтобы получить код в ответе API (только для разработки), задайте PASSWORD_RESET_RETURN_TOKEN=1.`
      );
      return res.json(generic);
    } catch (e) {
      return res.status(500).json({ error: String(e?.message || e) });
    }
  });

  app.post("/api/auth/reset-password", async (req, res) => {
    try {
      const token = String(req.body?.token || "").trim();
      const passCheck = validatePassword(req.body?.password);
      if (!token) return res.status(400).json({ error: "Укажите код сброса." });
      if (!passCheck.ok) return res.status(400).json({ error: passCheck.error });
      const tokenHash = hashResetToken(token);
      const newHash = await bcrypt.hash(passCheck.value, 12);
      const { rowCount } = await pool.query(
        `with tk as (
           delete from password_reset_tokens
           where token_hash = $1 and expires_at > now()
           returning user_id
         )
         update app_users u set password_hash = $2 from tk where u.id = tk.user_id`,
        [tokenHash, newHash]
      );
      if (!rowCount) {
        return res.status(400).json({ error: "Код неверный или срок действия истёк." });
      }
      return res.json({ ok: true });
    } catch (e) {
      return res.status(500).json({ error: String(e?.message || e) });
    }
  });

  app.post("/api/auth/login/check-email", async (req, res) => {
    try {
      const emailCheck = validateEmail(req.body?.email);
      if (!emailCheck.ok) return res.status(400).json({ error: emailCheck.error });
      const lower = emailCheck.value.toLowerCase();
      const { rows } = await pool.query(
        "select password_hash from app_users where email_lower = $1 limit 1",
        [lower]
      );
      if (!rows.length) {
        return res.status(404).json({ error: "Аккаунт с таким email не найден." });
      }
      if (!rows[0].password_hash) {
        return res.status(409).json({ error: "Этот аккаунт входит только через Google." });
      }
      return res.json({ ok: true });
    } catch (e) {
      return res.status(500).json({ error: String(e?.message || e) });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    try {
      const rawLogin = String(req.body?.login || req.body?.email || req.body?.nickname || "").trim();
      if (!rawLogin) return res.status(400).json({ error: "Укажите email или имя." });
      const lower = rawLogin.toLowerCase();
      const password = String(req.body?.password || "");
      const { rows } = await pool.query(
        `select id, nickname, nickname_lower, password_hash, email_cipher, display_name_cipher from app_users
         where nickname_lower = $1 or (email_lower is not null and email_lower = $1)`,
        [lower]
      );
      if (!rows.length) {
        return res.status(401).json({ error: "Неверный email или пароль." });
      }
      if (!rows[0].password_hash) {
        return res.status(401).json({ error: "Этот аккаунт входит только через Google." });
      }
      const ok = await bcrypt.compare(password, rows[0].password_hash);
      if (!ok) return res.status(401).json({ error: "Неверный email или пароль." });
      const token = signUserToken(rows[0].id, rows[0].nickname_lower);
      const email = decryptUserField(rows[0].email_cipher);
      const displayName = decryptUserField(rows[0].display_name_cipher) || rows[0].nickname;
      return res.json({
        token,
        user: {
          id: rows[0].id,
          nickname: rows[0].nickname,
          email,
          displayName
        }
      });
    } catch (e) {
      return res.status(500).json({ error: String(e?.message || e) });
    }
  });

  app.get("/api/auth/me", requireAuth, async (req, res) => {
    try {
      const { rows } = await pool.query(
        "select id, nickname, email_cipher, display_name_cipher from app_users where id = $1",
        [req.userId]
      );
      if (!rows.length) return res.status(401).json({ error: "Пользователь не найден" });
      const email = decryptUserField(rows[0].email_cipher);
      const displayName = decryptUserField(rows[0].display_name_cipher) || rows[0].nickname;
      return res.json({
        id: rows[0].id,
        nickname: rows[0].nickname,
        email,
        displayName
      });
    } catch (e) {
      return res.status(500).json({ error: String(e?.message || e) });
    }
  });

  app.get("/api/user/library", requireAuth, async (req, res) => {
    try {
      const fav = await pool.query("select exercise_slug from user_favorites where user_id = $1 order by created_at", [
        req.userId
      ]);
      const w = await pool.query(
        "select day_name, exercise_slug, position from user_workout_items where user_id = $1 order by day_name, position",
        [req.userId]
      );
      const workouts = {};
      for (const row of w.rows) {
        if (!workouts[row.day_name]) workouts[row.day_name] = [];
        workouts[row.day_name].push(row.exercise_slug);
      }
      return res.json({
        favorites: fav.rows.map((r) => r.exercise_slug),
        workouts
      });
    } catch (e) {
      return res.status(500).json({ error: String(e?.message || e) });
    }
  });

  app.put("/api/user/library", requireAuth, async (req, res) => {
    const client = await pool.connect();
    try {
      const favorites = Array.isArray(req.body?.favorites) ? req.body.favorites.map(String) : [];
      const workouts = req.body?.workouts && typeof req.body.workouts === "object" ? req.body.workouts : {};
      await client.query("begin");
      await client.query("delete from user_favorites where user_id = $1", [req.userId]);
      await client.query("delete from user_workout_items where user_id = $1", [req.userId]);
      for (const slug of favorites) {
        if (!slug) continue;
        await client.query("insert into user_favorites (user_id, exercise_slug) values ($1, $2)", [req.userId, slug]);
      }
      for (const [dayName, list] of Object.entries(workouts)) {
        if (!Array.isArray(list)) continue;
        let i = 0;
        for (const slug of list) {
          if (!slug) continue;
          await client.query(
            "insert into user_workout_items (user_id, day_name, exercise_slug, position) values ($1, $2, $3, $4)",
            [req.userId, dayName, slug, i++]
          );
        }
      }
      await client.query("commit");
      return res.json({ ok: true });
    } catch (e) {
      try {
        await client.query("rollback");
      } catch {
        /* ignore */
      }
      return res.status(500).json({ error: String(e?.message || e) });
    } finally {
      client.release();
    }
  });
}
