"use strict";

require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { Bot, InlineKeyboard } = require("grammy");

const PORT = Number(process.env.PORT) || 8080;
const HOST = "0.0.0.0";
const BOT_TOKEN = String(process.env.BOT_TOKEN || "").trim();
const APP_URL = String(process.env.APP_URL || "https://projekt1-production.up.railway.app").trim().replace(/\/+$/, "");
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const ADMIN_USERNAME = "vladubrat7";
const REFERRAL_FILE = path.join(DATA_DIR, "referrals.json");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");
const ADMIN_FILE = path.join(DATA_DIR, "admin.json");
const SUPPORT_FILE = path.join(DATA_DIR, "support-messages.json");

const FALLBACK_GIFTS = [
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
];

const PREMIUM_PLANS = {
  "premium-3": { title: "Telegram Premium · 3 месяца", months: 3, priceRub: 1590 },
  "premium-6": { title: "Telegram Premium · 6 месяцев", months: 6, priceRub: 2100 },
  "premium-12": { title: "Telegram Premium · 12 месяцев", months: 12, priceRub: 3390 }
};

function readJson(file, fallback) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return value && typeof value === "object" ? value : fallback;
  } catch (_) {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tempFile = file + "." + process.pid + ".tmp";
  fs.writeFileSync(tempFile, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(tempFile, file);
}

function normalizeReferralData(value) {
  return {
    promoCodes: value.promoCodes && typeof value.promoCodes === "object" ? value.promoCodes : {},
    codesByClient: value.codesByClient && typeof value.codesByClient === "object" ? value.codesByClient : {},
    referralsByClient: value.referralsByClient && typeof value.referralsByClient === "object" ? value.referralsByClient : {},
    counts: value.counts && typeof value.counts === "object" ? value.counts : {}
  };
}

let referralData = normalizeReferralData(readJson(REFERRAL_FILE, {}));
let orders = Array.isArray(readJson(ORDERS_FILE, [])) ? readJson(ORDERS_FILE, []) : [];
let supportMessages = Array.isArray(readJson(SUPPORT_FILE, [])) ? readJson(SUPPORT_FILE, []) : [];
let adminChatId = process.env.ADMIN_CHAT_ID || readJson(ADMIN_FILE, {}).chatId || null;
let giftCatalog = FALLBACK_GIFTS.slice();
let bot = null;
const adminReplyTargets = new Map();

function saveReferralData() { writeJson(REFERRAL_FILE, referralData); }
function saveOrders() { writeJson(ORDERS_FILE, orders); }
function saveSupportMessages() { writeJson(SUPPORT_FILE, supportMessages); }

function getClientId(value) {
  const id = String(value || "");
  return /^[a-f0-9-]{32,40}$/i.test(id) ? id.toLowerCase() : null;
}

function createPromoCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = Array.from({ length: 8 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("");
  } while (referralData.promoCodes[code]);
  return code;
}

function validateTelegramInitData(raw) {
  if (!BOT_TOKEN || !raw || typeof raw !== "string") return null;
  try {
    const params = new URLSearchParams(raw);
    const receivedHash = params.get("hash");
    if (!receivedHash || !/^[a-f0-9]{64}$/i.test(receivedHash)) return null;
    params.delete("hash");

    const checkString = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => key + "=" + value)
      .join("\n");

    const secretKey = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
    const calculatedHash = crypto.createHmac("sha256", secretKey).update(checkString).digest("hex");
    const a = Buffer.from(receivedHash, "hex");
    const b = Buffer.from(calculatedHash, "hex");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const authDate = Number(params.get("auth_date"));
    if (!authDate || Date.now() / 1000 - authDate > 86400 || authDate > Date.now() / 1000 + 60) return null;

    const user = JSON.parse(params.get("user") || "null");
    return user && Number.isSafeInteger(Number(user.id)) ? user : null;
  } catch (_) {
    return null;
  }
}

function safeUsername(value) {
  const username = String(value || "").trim().replace(/^@+/, "");
  return /^[A-Za-z0-9_]{5,32}$/.test(username) ? username : null;
}

function publicGift(gift) {
  return {
    id: String(gift.id),
    name: String(gift.name || "Подарок"),
    title: String(gift.title || gift.name || "Подарок"),
    stars: Number(gift.stars),
    emoji: String(gift.emoji || "🎁")
  };
}

function getOrderItems(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 50) {
    throw new Error("Корзина пуста или содержит слишком много позиций.");
  }

  return input.map((item) => {
    const quantity = Math.floor(Number(item.quantity));
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 30) {
      throw new Error("Количество товара должно быть от 1 до 30.");
    }

    if (item.type === "premium") {
      const plan = PREMIUM_PLANS[String(item.id || "")];
      if (!plan) throw new Error("Неизвестный тариф Telegram Premium.");
      return {
        type: "premium",
        id: String(item.id),
        title: plan.title,
        quantity,
        priceRub: plan.priceRub
      };
    }

    if (item.type === "gift") {
      const gift = giftCatalog.find((entry) => String(entry.id) === String(item.id || ""));
      if (!gift) throw new Error("Подарок больше недоступен. Обновите каталог.");
      const priceRub = Math.round((Number(gift.stars) * 48 / 15) * 100) / 100;
      return {
        type: "gift",
        id: String(gift.id),
        title: String(gift.title || gift.name),
        quantity,
        stars: Number(gift.stars),
        priceRub
      };
    }

    throw new Error("Неизвестный тип товара.");
  });
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));

app.get("/health", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, app: "projekt1", status: "ready" });
});

app.get("/", (_req, res) => {
  res.set({
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    "Pragma": "no-cache",
    "Expires": "0"
  });
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.use(express.static(path.join(__dirname, "public"), {
  etag: true,
  maxAge: "5m",
  fallthrough: true
}));

app.get("/api/gifts", async (_req, res) => {
  if (bot) {
    try {
      const result = await bot.api.getAvailableGifts();
      const liveGifts = (result.gifts || []).map((gift) => ({
        id: String(gift.id),
        name: gift.sticker?.emoji || "Подарок",
        title: gift.sticker?.emoji || "Подарок",
        emoji: gift.sticker?.emoji || "🎁",
        stars: Number(gift.star_count || 0),
        upgradeStars: gift.upgrade_star_count || null,
        remainingCount: gift.remaining_count ?? null
      })).filter((gift) => gift.stars > 0);
      if (liveGifts.length) giftCatalog = liveGifts;
      res.set("Cache-Control", "no-store");
      return res.json({ live: liveGifts.length > 0, gifts: giftCatalog.map(publicGift) });
    } catch (error) {
      console.error("Telegram gift catalogue unavailable:", error.message);
    }
  }

  res.set("Cache-Control", "no-store");
  return res.json({ live: false, gifts: giftCatalog.map(publicGift) });
});

app.post("/api/referral", (req, res) => {
  const clientId = getClientId(req.body?.clientId);
  if (!clientId) return res.status(400).json({ error: "Не удалось определить устройство. Обновите страницу." });

  let code = referralData.codesByClient[clientId];
  if (!code || !referralData.promoCodes[code]) {
    code = createPromoCode();
    referralData.codesByClient[clientId] = code;
    referralData.promoCodes[code] = clientId;
    referralData.counts[clientId] = Number(referralData.counts[clientId] || 0);
    saveReferralData();
  }

  const count = Number(referralData.counts[clientId] || 0);
  res.json({ code, count, goal: 50, eligible: count >= 50 });
});

app.post("/api/referral/activate", (req, res) => {
  const clientId = getClientId(req.body?.clientId);
  const code = String(req.body?.code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!clientId) return res.status(400).json({ error: "Не удалось определить устройство. Обновите страницу." });
  if (!/^[A-Z0-9]{8}$/.test(code)) return res.status(400).json({ error: "Промокод должен состоять из 8 символов." });

  const inviterId = referralData.promoCodes[code];
  if (!inviterId) return res.status(404).json({ error: "Такого промокода не существует." });
  if (inviterId === clientId) return res.status(400).json({ error: "Нельзя активировать собственный промокод." });
  if (referralData.referralsByClient[clientId]) return res.status(409).json({ error: "Ты уже активировал промокод. Повторно использовать его нельзя." });

  referralData.referralsByClient[clientId] = code;
  referralData.counts[inviterId] = Number(referralData.counts[inviterId] || 0) + 1;
  saveReferralData();
  res.json({ ok: true, message: "Промокод активирован! Приглашение засчитано." });
});

app.get("/api/purchases", (req, res) => {
  const clientId = getClientId(req.query.clientId);
  if (!clientId) return res.status(400).json({ error: "Не удалось определить устройство." });
  const purchases = orders
    .filter((order) => order.clientId === clientId)
    .sort((a, b) => b.createdAt - a.createdAt);
  res.set("Cache-Control", "no-store");
  res.json({ purchases });
});

app.post("/api/purchases", async (req, res) => {
  const clientId = getClientId(req.body?.clientId);
  const recipientUsername = safeUsername(req.body?.recipientUsername);
  if (!clientId) return res.status(400).json({ error: "Не удалось определить устройство." });
  if (!recipientUsername) return res.status(400).json({ error: "Укажите корректный Telegram username получателя." });

  let telegramUser = null;
  const initData = String(req.body?.initData || "");
  if (initData) {
    telegramUser = validateTelegramInitData(initData);
    if (!telegramUser) return res.status(401).json({ error: "Не удалось подтвердить Telegram. Закройте и заново откройте магазин из бота." });
  }

  let items;
  try {
    items = getOrderItems(req.body?.items);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  const totalRub = Math.round(items.reduce((sum, item) => sum + item.priceRub * item.quantity, 0) * 100) / 100;
  if (totalRub < 200) return res.status(400).json({ error: "Минимальная сумма заказа — 200 ₽." });

  const order = {
    id: crypto.randomBytes(8).toString("hex"),
    clientId,
    telegramUserId: telegramUser ? Number(telegramUser.id) : null,
    recipientUsername: "@" + recipientUsername,
    items,
    totalRub,
    status: "Ожидает проверки оплаты",
    createdAt: Date.now(),
    paymentReportedAt: Date.now()
  };

  orders.push(order);
  saveOrders();

  let adminNotified = false;
  if (bot && adminChatId) {
    const message = [
      "🛍 НОВЫЙ ЗАКАЗ #" + order.id,
      "Покупатель: " + (telegramUser?.username ? "@" + telegramUser.username : (telegramUser?.first_name || "не определён")),
      "Получатель: " + order.recipientUsername,
      ...items.map((item) => "• " + item.title + (item.quantity > 1 ? " × " + item.quantity : "") + " — " + (item.priceRub * item.quantity).toFixed(2) + " ₽"),
      "Сумма: " + totalRub.toFixed(2) + " ₽",
      "",
      "Пользователь сообщил об оплате. Проверьте поступление денег вручную."
    ].join("\n");

    try {
      await bot.api.sendMessage(adminChatId, message, {
        reply_markup: new InlineKeyboard()
          .text("✅ Подтвердить", "order:approve:" + order.id)
          .text("❌ Отклонить", "order:reject:" + order.id)
      });
      adminNotified = true;
    } catch (error) {
      console.error("Order admin notification failed:", error.message);
    }
  }

  res.status(201).json({ ok: true, purchase: order, adminNotified });
});

app.get("/api/support", (req, res) => {
  const user = validateTelegramInitData(String(req.query.initData || ""));
  if (!user) return res.status(401).json({ error: "Откройте магазин через Telegram, чтобы пользоваться поддержкой." });
  const messages = supportMessages
    .filter((message) => Number(message.userId) === Number(user.id))
    .map(({ id, from, text, createdAt }) => ({ id, from, text, createdAt }));
  res.set("Cache-Control", "no-store");
  res.json({ messages, avatarUrl: "/api/support/avatar/" + Number(user.id) });
});

app.post("/api/support", async (req, res) => {
  const user = validateTelegramInitData(String(req.body?.initData || ""));
  if (!user) return res.status(401).json({ error: "Откройте приложение через кнопку APP в Telegram." });
  const message = String(req.body?.message || "").trim().slice(0, 2000);
  if (!message) return res.status(400).json({ error: "Напишите сообщение перед отправкой." });
  if (!bot) return res.status(503).json({ error: "Бот поддержки временно недоступен. Попробуйте позже." });
  if (!adminChatId) return res.status(503).json({ error: "Администратор ещё не подключил чат. Аккаунту @vladubrat7 нужно открыть бота и отправить /start." });

  const entry = {
    id: crypto.randomBytes(8).toString("hex"),
    userId: Number(user.id),
    username: user.username || "",
    firstName: user.first_name || "Пользователь",
    from: "user",
    text: message,
    createdAt: Date.now()
  };

  try {
    await bot.api.sendMessage(
      adminChatId,
      "💬 НОВОЕ СООБЩЕНИЕ В ПОДДЕРЖКУ\nПользователь: " + (entry.username ? "@" + entry.username : entry.firstName) +
      "\nTelegram ID: " + entry.userId + "\n\n" + message,
      { reply_markup: new InlineKeyboard().text("↩️ Ответить", "support:reply:" + entry.userId) }
    );
    supportMessages.push(entry);
    saveSupportMessages();
    res.status(201).json({ ok: true });
  } catch (error) {
    console.error("Support delivery failed:", error.message);
    res.status(502).json({ error: "Не удалось доставить сообщение поддержке. Попробуйте ещё раз." });
  }
});

app.get("/api/support/avatar/:userId", async (req, res) => {
  if (!bot || !/^\d+$/.test(req.params.userId)) return res.status(404).end();
  try {
    const photos = await bot.api.getUserProfilePhotos(Number(req.params.userId), { limit: 1 });
    const photo = photos.photos?.[0]?.slice(-1)[0];
    if (!photo) return res.status(404).end();
    const file = await bot.api.getFile(photo.file_id);
    if (!file.file_path) return res.status(404).end();
    const response = await fetch("https://api.telegram.org/file/bot" + BOT_TOKEN + "/" + file.file_path);
    if (!response.ok) return res.status(404).end();
    res.set({ "Cache-Control": "private, max-age=3600", "Content-Type": "image/jpeg" });
    res.send(Buffer.from(await response.arrayBuffer()));
  } catch (_) {
    res.status(404).end();
  }
});

function isAdmin(ctx) {
  return Boolean(
    adminChatId &&
    Number(ctx.chat?.id) === Number(adminChatId) &&
    String(ctx.from?.username || "").toLowerCase() === ADMIN_USERNAME
  );
}

function startTelegramBot() {
  if (!BOT_TOKEN) {
    console.warn("BOT_TOKEN is not set. The storefront will use the fallback gift catalogue.");
    return;
  }

  bot = new Bot(BOT_TOKEN);

  bot.command("start", async (ctx) => {
    if (String(ctx.from?.username || "").toLowerCase() === ADMIN_USERNAME) {
      adminChatId = ctx.chat.id;
      writeJson(ADMIN_FILE, { chatId: adminChatId, username: ADMIN_USERNAME, userId: ctx.from.id });
      await ctx.reply("✅ Админ-чат сохранён. Уведомления о заказах и поддержке включены.");
    }

    const keyboard = /^https:\/\/.+/i.test(APP_URL)
      ? new InlineKeyboard().webApp("🎁 Открыть магазин APP", APP_URL)
      : null;
    await ctx.reply(
      "Добро пожаловать! Нажмите кнопку ниже, чтобы открыть магазин подарков Telegram.",
      keyboard ? { reply_markup: keyboard } : {}
    );
  });

  bot.command("admin2005", async (ctx) => {
    if (String(ctx.from?.username || "").toLowerCase() !== ADMIN_USERNAME) {
      return ctx.reply("Нет доступа.");
    }
    adminChatId = ctx.chat.id;
    writeJson(ADMIN_FILE, { chatId: adminChatId, username: ADMIN_USERNAME, userId: ctx.from.id });
    await ctx.reply("✅ Админ-чат сохранён. Сейчас отправлю тестовое уведомление.");
    await bot.api.sendMessage(adminChatId, "🔔 Тест: уведомления магазина и техподдержки подключены.");
  });

  bot.callbackQuery(/^support:reply:(\d+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: "Нет доступа.", show_alert: true });
    adminReplyTargets.set(ctx.from.id, Number(ctx.match[1]));
    await ctx.answerCallbackQuery({ text: "Можно отвечать" });
    await ctx.reply("✍️ Напишите следующим сообщением ответ пользователю " + ctx.match[1] + ".");
  });

  bot.on("message:text", async (ctx, next) => {
    const target = adminReplyTargets.get(ctx.from.id);
    if (!target || !isAdmin(ctx)) return next();
    adminReplyTargets.delete(ctx.from.id);
    const reply = String(ctx.message.text || "").trim().slice(0, 2000);
    if (!reply || reply.startsWith("/")) return ctx.reply("Нажмите «Ответить» под сообщением и напишите текст.");
    try {
      supportMessages.push({
        id: crypto.randomBytes(8).toString("hex"),
        userId: target,
        from: "support",
        text: reply,
        createdAt: Date.now()
      });
      saveSupportMessages();
      await bot.api.sendMessage(target, "🤖 Техподдержка 24/7 ответила вам. Откройте магазин и перейдите в чат поддержки.");
      await ctx.reply("✅ Ответ сохранён и отправлен пользователю.");
    } catch (error) {
      console.error("Support reply failed:", error.message);
      await ctx.reply("❌ Не удалось отправить уведомление. Пользователь должен хотя бы раз запустить бота через /start.");
    }
  });

  bot.callbackQuery(/^order:(approve|reject):([a-f0-9]{16})$/i, async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: "Нет доступа.", show_alert: true });
    const action = ctx.match[1];
    const order = orders.find((entry) => entry.id === ctx.match[2]);
    if (!order) return ctx.answerCallbackQuery({ text: "Заказ не найден." });
    if (order.status !== "Ожидает проверки оплаты") {
      return ctx.answerCallbackQuery({ text: "Заказ уже обработан." });
    }

    order.status = action === "approve" ? "Подтверждено" : "Отклонено";
    order.reviewedAt = Date.now();
    order.reviewedBy = Number(ctx.from.id);
    saveOrders();

    const resultText = action === "approve"
      ? "✅ Оплата подтверждена. Ваш заказ принят в обработку."
      : "❌ Заказ отклонён. Если вы уже перевели деньги, свяжитесь с поддержкой.";
    if (order.telegramUserId) {
      try {
        await bot.api.sendMessage(order.telegramUserId, resultText);
      } catch (error) {
        console.error("Could not notify buyer:", error.message);
      }
    }

    try {
      await ctx.editMessageText((ctx.callbackQuery.message?.text || "Заказ") + "\n\n" + resultText, {
        reply_markup: { inline_keyboard: [] }
      });
    } catch (error) {
      console.error("Could not update admin order message:", error.message);
    }
    await ctx.answerCallbackQuery({ text: "Статус заказа: " + order.status });
  });

  bot.catch((error) => console.error("Telegram bot error:", error.message || error));

  (async () => {
    try {
      await bot.api.getMe();
      if (/^https:\/\//i.test(APP_URL)) {
        await bot.api.setChatMenuButton({
          menu_button: { type: "web_app", text: "APP", web_app: { url: APP_URL } }
        });
      }
      bot.start().catch((error) => console.error("Telegram polling stopped:", error.message || error));
      console.log("Telegram bot polling started.");
    } catch (error) {
      console.error("Telegram bot could not initialize:", error.message || error);
      bot = null;
    }
  })();
}

app.use((req, res) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "API endpoint not found." });
  res.status(404).send("Not found");
});

app.use((error, _req, res, _next) => {
  console.error("HTTP request error:", error.message || error);
  if (res.headersSent) return;
  const status = error instanceof SyntaxError && error.status === 400 ? 400 : 500;
  res.status(status).json({ error: status === 400 ? "Некорректный JSON запроса." : "Внутренняя ошибка сервера." });
});

startTelegramBot();

const server = app.listen(PORT, HOST, () => {
  console.log("Gift Market server listening on " + HOST + ":" + PORT);
});

server.on("error", (error) => {
  console.error("HTTP server failed to start:", error);
  process.exitCode = 1;
});
