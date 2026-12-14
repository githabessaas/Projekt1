require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { Bot, InlineKeyboard } = require("grammy");

const PORT = Number(process.env.PORT || 8080);
const BOT_TOKEN = process.env.BOT_TOKEN;
const APP_URL = process.env.APP_URL;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const REFERRAL_FILE = path.join(DATA_DIR, "referrals.json");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (_) { return fallback; }
}
function loadReferralData() {
  const data = readJson(REFERRAL_FILE, {});
  return {
    knownUsers: data.knownUsers || {},
    referralsByUser: data.referralsByUser || {},
    counts: data.counts || {},
    browserLinks: data.browserLinks || {},
    telegramBindings: data.telegramBindings || {}
  };
}
let referralData = loadReferralData();
let orders = readJson(ORDERS_FILE, []);
function writeJson(file, value) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tempFile = file + ".tmp";
  fs.writeFileSync(tempFile, JSON.stringify(value, null, 2));
  fs.renameSync(tempFile, file);
}
function saveReferralData() { writeJson(REFERRAL_FILE, referralData); }
function saveOrders() { writeJson(ORDERS_FILE, orders); }
function linkedTelegramUser(req) {
  const initUser = verifyWebAppInitData(req.body?.initData);
  if (initUser?.id) return String(initUser.id);
  const token = String(req.body?.linkToken || "");
  const binding = referralData.browserLinks[token];
  if (!binding || !binding.userId || (!binding.userId && binding.expiresAt < Date.now())) return null;
  return String(binding.userId);
}
function verifyWebAppInitData(initData) {
  if (!BOT_TOKEN || !initData) return null;
  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  if (!receivedHash) return null;
  params.delete("hash");
  params.delete("signature");
  const dataCheckString = [...params.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => key + "=" + value).join("\n");
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  const calculatedHash = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  const a = Buffer.from(receivedHash, "hex"), b = Buffer.from(calculatedHash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const authDate = Number(params.get("auth_date") || 0);
    if (!authDate || Date.now() / 1000 - authDate > 86400) return null;
    return JSON.parse(params.get("user") || "null");
  } catch (_) { return null; }
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

let bot = null;
let botUsername = null;

app.get("/health", (_req, res) => res.json({ ok: true, app: "projekt1" }));
app.post("/api/telegram-link", (req, res) => {
  if (!botUsername) return res.status(503).json({ error: "Бот ещё запускается. Попробуйте чуть позже." });
  const token = crypto.randomBytes(24).toString("hex");
  referralData.browserLinks[token] = { createdAt: Date.now(), expiresAt: Date.now() + 15 * 60 * 1000, userId: null };
  saveReferralData();
  res.json({ token, botLink: "https://t.me/" + botUsername + "?start=bind_" + token, expiresIn: 900 });
});
app.post("/api/telegram-link/status", (req, res) => {
  const token = String(req.body?.token || "");
  const binding = referralData.browserLinks[token];
  if (!binding || (!binding.userId && binding.expiresAt < Date.now())) return res.status(410).json({ linked: false, error: "Ссылка устарела. Создайте новую." });
  res.json({ linked: Boolean(binding.userId), userId: binding.userId || null });
});
app.post("/api/referral", (req, res) => {
  const userId = linkedTelegramUser(req);
  if (!userId) return res.status(401).json({ error: "Сначала привяжите Telegram к магазину кнопкой ниже." });
  if (!botUsername) return res.status(503).json({ error: "Бот ещё запускается. Попробуйте чуть позже." });
  const count = Number(referralData.counts[userId] || 0);
  res.json({ link: "https://t.me/" + botUsername + "?start=ref_" + userId, count, goal: 50, eligible: count >= 50 });
});
app.get("/api/purchases", (req, res) => {
  const token = String(req.query.linkToken || "");
  const binding = referralData.browserLinks[token];
  if (!binding || !binding.userId)
    return res.status(401).json({ error: "Сначала привяжите Telegram к магазину." });
  const userId = String(binding.userId);
  res.json({ purchases: orders.filter(order => String(order.userId) === userId).sort((a,b) => b.createdAt-a.createdAt) });
});
app.post("/api/purchases", (req, res) => {
  const userId = linkedTelegramUser(req);
  if (!userId) return res.status(401).json({ error: "Сначала привяжите Telegram к магазину." });
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!items.length || items.length > 50) return res.status(400).json({ error: "Корзина пуста или содержит слишком много позиций." });
  const safeItems = items.map(item => ({
    title: String(item.title || "Покупка").slice(0, 100),
    quantity: Math.max(1, Math.min(30, Number(item.quantity) || 1)),
    priceRub: Math.max(0, Number(item.priceRub) || 0)
  }));
  const total = safeItems.reduce((sum, item) => sum + item.priceRub * item.quantity, 0);
  const order = { id: crypto.randomBytes(8).toString("hex"), userId, items: safeItems, totalRub: Math.round(total*100)/100, status: "Ожидание", createdAt: Date.now() };
  orders.push(order);
  saveOrders();
  res.json({ ok: true, purchase: order });
});

// Returns Telegram's live gift catalogue, including the official sticker and Star price.
app.get("/api/gifts", async (_req, res) => {
  if (!bot) {
    return res.json({
      live: false,
      gifts: [
        { id: "5170145012310081615", name: "Сердечко", stars: 15, emoji: "💝" },
        { id: "5170233102089322756", name: "Мишка", stars: 15, emoji: "🧸" },
        { id: "5170250947678437525", name: "Подарок", stars: 25, emoji: "🎁" },
        { id: "5168103777563050263", name: "Роза", stars: 25, emoji: "🌹" },
        { id: "5170144170496491616", name: "Торт", stars: 50, emoji: "🎂" },
        { id: "5170314324215857265", name: "Букет цветов", stars: 50, emoji: "💐" },
        { id: "5170564780938756245", name: "Ракета", stars: 50, emoji: "🚀" },
        { id: "6028601630662853006", name: "Шампанское", stars: 50, emoji: "🥂" },
        { id: "5168043875654172773", name: "Кубок", stars: 100, emoji: "🏆" },
        { id: "5170690322832818290", name: "Бриллиантовое кольцо", stars: 100, emoji: "💍" },
        { id: "5170521118301225164", name: "Самоцвет", stars: 100, emoji: "💎" }
      ]
    });
  }

  try {
    const result = await bot.api.getAvailableGifts();
    res.set("Cache-Control", "public, max-age=60");
    res.json({
      live: true,
      gifts: (result.gifts || []).map((gift) => ({
        id: gift.id,
        name: gift.sticker?.emoji || "Подарок",
        emoji: gift.sticker?.emoji || "🎁",
        stars: gift.star_count,
        upgradeStars: gift.upgrade_star_count || null,
        totalCount: gift.total_count || null,
        remainingCount: gift.remaining_count ?? null,
        stickerFileId: gift.sticker?.file_id || null,
        stickerFormat: gift.sticker?.is_animated ? "tgs" : gift.sticker?.is_video ? "webm" : "static"
      }))
    });
  } catch (error) {
    console.error("Could not load Telegram gifts:", error);
    res.status(502).json({ error: "Не удалось загрузить каталог Telegram. Попробуйте позже." });
  }
});

// Proxies official Telegram sticker files so the Mini App can display the real gift artwork.
app.get("/api/sticker/:fileId", async (req, res) => {
  if (!bot) return res.status(503).send("Bot is not configured");
  try {
    const file = await bot.api.getFile(req.params.fileId);
    if (!file.file_path) return res.status(404).send("Sticker file not found");
    const response = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${file.file_path}`);
    if (!response.ok) return res.status(502).send("Could not fetch sticker");
    res.set("Cache-Control", "public, max-age=86400");
    res.set("Content-Type", file.file_path.endsWith(".tgs") ? "application/gzip" :
      file.file_path.endsWith(".webm") ? "video/webm" : "image/webp");
    const bytes = Buffer.from(await response.arrayBuffer());
    res.send(bytes);
  } catch (error) {
    console.error("Sticker proxy error:", error);
    res.status(502).send("Sticker unavailable");
  }
});

if (BOT_TOKEN) {
  bot = new Bot(BOT_TOKEN);
  bot.command("start", async (ctx) => {
    const telegramUserId = String(ctx.from.id);
    const payload = ctx.match?.trim() || "";
    let referralNotice = "";
    const bindMatch = payload.match(/^bind_([a-f0-9]{48})$/i);
    if (bindMatch) {
      const binding = referralData.browserLinks[bindMatch[1]];
      if (binding && binding.expiresAt >= Date.now()) {
        binding.userId = telegramUserId;
        referralData.telegramBindings[telegramUserId] = bindMatch[1];
        saveReferralData();
        referralNotice = "\n\n✅ Telegram успешно привязан к магазину. Вернись на страницу магазина — ссылка и покупки станут доступны.";
      } else {
        referralNotice = "\n\n⚠️ Ссылка привязки устарела. Вернись в магазин и создай новую.";
      }
    }
    if (!referralData.knownUsers[telegramUserId]) {
      referralData.knownUsers[telegramUserId] = true;
      const match = payload.match(/^ref_(\d{1,20})$/);
      if (match) {
        const inviterId = match[1];
        if (inviterId !== telegramUserId && !referralData.referralsByUser[telegramUserId]) {
          referralData.referralsByUser[telegramUserId] = inviterId;
          referralData.counts[inviterId] = Number(referralData.counts[inviterId] || 0) + 1;
          const total = referralData.counts[inviterId];
          saveReferralData();
          try {
            await ctx.api.sendMessage(inviterId, "🎉 По твоей реферальной ссылке перешёл новый пользователь!\n\n👥 Всего приглашено: " + total + " из 50\n" +
              (total >= 50 ? "🏆 Поздравляем! Тебе доступна награда — Telegram Premium на 3 месяца." :
              "До Premium на 3 месяца осталось пригласить: " + (50 - total) + "."));
          } catch (error) { console.error("Could not notify referrer:", error); }
          referralNotice = "\n\nТы перешёл по приглашению. Приятного выбора подарков!";
        } else if (inviterId === telegramUserId) {
          referralNotice = "\n\nСвою реферальную ссылку использовать нельзя — приглашение не засчитано.";
        }
      }
      saveReferralData();
    }
    const appKeyboard = APP_URL && APP_URL.startsWith("https://")
      ? new InlineKeyboard().webApp("🎁 Открыть магазин APP", APP_URL)
      : undefined;
    await ctx.reply(
      "Добро пожаловать! Чтобы открыть магазин подарков Telegram, нажмите кнопку ниже." + referralNotice,
      appKeyboard ? { reply_markup: appKeyboard } : {}
    );
  });
  bot.catch((err) => console.error("Telegram bot error:", err));

  async function startBot() {
    const me = await bot.api.getMe();
    botUsername = me.username;
    if (APP_URL && /^https:\/\//i.test(APP_URL)) {
      await bot.api.setChatMenuButton({
        menu_button: { type: "web_app", text: "APP", web_app: { url: APP_URL } }
      });
      console.log("Telegram menu button APP configured.");
    } else {
      console.warn("APP_URL is missing or is not HTTPS. Mini App menu button was not configured.");
    }
    await bot.start();
    console.log("Telegram bot started.");
  }

  startBot().catch((err) => {
    console.error("Could not start Telegram bot:", err);
    process.exit(1);
  });
} else {
  console.warn("BOT_TOKEN is not set. Website will run with a demonstration gift list; live Telegram catalogue is disabled.");
}

app.listen(PORT, () => console.log(`Projekt1 server listening on port ${PORT}`));
