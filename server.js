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
    buyerUsername: telegramUser?.username || "",
    buyerName: telegramUser?.first_name || "Пользователь",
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
      "Покупатель: " + (order.buyerUsername ? "@" + order.buyerUsername : order.buyerName),
      "Telegram ID: " + (order.telegramUserId || "не определён"),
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
  res.json({ messages, avatarUrl: "/api/support/avatar/" + Number(user.id), available: Boolean(bot && adminChatId) });
});

app.post("/api/support", async (req, res) => {
  const user = validateTelegramInitData(String(req.body?.initData || ""));
  if (!user) return res.status(401).json({ error: "Откройте приложение через кнопку APP в Telegram." });
  const message = String(req.body?.message || "").trim().slice(0, 2000);
  if (!message) return res.status(400).json({ error: "Напишите сообщение перед отправкой." });
  if (!bot || !adminChatId) return res.status(503).json({ error: "Чат поддержки пока недоступен. Попробуйте позже." });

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
    res.status(503).json({ error: "Чат поддержки пока недоступен. Попробуйте позже." });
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

const BOT_USERS_FILE = path.join(DATA_DIR, "bot-users.json");
let botUsers = readJson(BOT_USERS_FILE, {});
function saveBotUsers() { writeJson(BOT_USERS_FILE, botUsers); }
function getBotUser(id) {
  const key = String(id);
  if (!botUsers[key]) botUsers[key] = { cart: [], state: null, referrals: [], referredBy: null, createdAt: Date.now() };
  if (!Array.isArray(botUsers[key].cart)) botUsers[key].cart = [];
  if (!Array.isArray(botUsers[key].referrals)) botUsers[key].referrals = [];
  return botUsers[key];
}
function money(value) {
  return Number(value || 0).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₽";
}
function botGiftPrice(gift) {
  return Math.round((Number(gift.stars) * 48 / 15) * 100) / 100;
}
function botItemPrice(item) {
  return item.type === "premium" ? Number(item.priceRub) : botGiftPrice(item);
}
function botCartTotal(cart) {
  return cart.reduce((sum, item) => sum + botItemPrice(item) * Number(item.quantity || 1), 0);
}
function botCartCount(cart) {
  return cart.reduce((sum, item) => sum + Number(item.quantity || 1), 0);
}
function mainKeyboard() {
  return {
    keyboard: [
      [{ text: "🚀 Открыть приложение", web_app: { url: APP_URL } }],
      [{ text: "🎁 Каталог подарков" }, { text: "⭐ Telegram Premium" }],
      [{ text: "🛒 Корзина" }, { text: "🎉 Бонусы" }],
      [{ text: "📦 Мои покупки" }, { text: "💬 Поддержка" }]
    ],
    resize_keyboard: true,
    is_persistent: true
  };
}
function adminKeyboard() {
  const keyboard = mainKeyboard().keyboard.slice();
  keyboard.push([{ text: "📊 Статистика" }, { text: "📣 Рассылка" }]);
  return { keyboard, resize_keyboard: true, is_persistent: true };
}
function backKeyboard() {
  return { keyboard: [[{ text: "⬅️ В меню" }]], resize_keyboard: true, is_persistent: true };
}
function botMenuText() {
  return "🎁 <b>Добро пожаловать в Zлой Реж — магазин подарков Telegram!</b>\n\nВыбирай раздел в меню ниже. Все действия выполняются прямо здесь, без открытия приложения.";
}
function catalogKeyboard(page, filter) {
  const perPage = 6;
  const list = giftCatalog.filter(g => filter === "all" || (filter === "cheap" ? Number(g.stars) < 50 : Number(g.stars) >= 50));
  const pages = Math.max(1, Math.ceil(list.length / perPage));
  const p = Math.min(Math.max(0, page), pages - 1);
  const kb = new InlineKeyboard();
  for (const gift of list.slice(p * perPage, (p + 1) * perPage)) {
    kb.text((gift.emoji || "🎁") + " " + (gift.title || gift.name) + " · " + gift.stars + " ⭐", "cart:add:" + gift.id).row();
  }
  kb.text("Все", "catalog:0:all").text("До 49 ⭐", "catalog:0:cheap").text("От 50 ⭐", "catalog:0:premium").row();
  if (pages > 1) {
    if (p > 0) kb.text("◀️", "catalog:" + (p - 1) + ":" + filter);
    kb.text((p + 1) + "/" + pages, "noop");
    if (p < pages - 1) kb.text("▶️", "catalog:" + (p + 1) + ":" + filter);
    kb.row();
  }
  kb.text("🛒 Корзина", "cart:show").text("🏠 Меню", "menu");
  return { keyboard: kb, page: p, pages, total: list.length };
}
function cartKeyboard(cart) {
  const kb = new InlineKeyboard();
  cart.forEach((item, index) => {
    kb.text("−", "cart:minus:" + index)
      .text(String(item.quantity), "noop")
      .text("+", "cart:plus:" + index)
      .text("✖", "cart:remove:" + index).row();
  });
  if (cart.length) kb.text("✅ Оформить заказ", "checkout:start").row();
  kb.text("🎁 Каталог", "catalog:0:all").text("🏠 Меню", "menu");
  return kb;
}
function cartText(cart) {
  if (!cart.length) return "🛒 <b>Корзина пуста</b>\n\nОткрой каталог и добавь понравившиеся подарки или Telegram Premium.";
  const lines = cart.map((item, i) => {
    const title = item.title || item.name || "Подарок";
    const unit = botItemPrice(item);
    const price = item.type === "gift" ? (Number(item.stars) + " ⭐ · " + money(unit)) : money(unit);
    return (i + 1) + ". " + (item.emoji || (item.type === "premium" ? "⭐" : "🎁")) + " <b>" + title + "</b>\n   " + item.quantity + " × " + price;
  });
  return "🛒 <b>Твоя корзина</b>\n\n" + lines.join("\n\n") + "\n\n<b>Итого: " + money(botCartTotal(cart)) + "</b>";
}
function premiumKeyboard() {
  const kb = new InlineKeyboard();
  Object.entries(PREMIUM_PLANS).forEach(([id, plan]) => {
    kb.text("⭐ " + plan.months + " месяцев · " + money(plan.priceRub), "premium:add:" + id).row();
  });
  kb.text("🛒 Корзина", "cart:show").text("🏠 Меню", "menu");
  return kb;
}
async function sendCatalog(ctx, page = 0, filter = "all", edit = false) {
  if (bot && giftCatalog.length === 0) giftCatalog = FALLBACK_GIFTS.slice();
  const data = catalogKeyboard(page, filter);
  const title = "🎁 <b>Каталог подарков</b>\nВыбери подарок — он сразу добавится в корзину.\n\nПоказано: " + data.total + " · Страница " + (data.page + 1) + " из " + data.pages;
  if (edit && ctx.callbackQuery?.message) {
    return ctx.editMessageText(title, { parse_mode: "HTML", reply_markup: data.keyboard });
  }
  return ctx.reply(title, { parse_mode: "HTML", reply_markup: data.keyboard });
}
function isAdmin(ctx) {
  return Boolean(adminChatId && Number(ctx.chat?.id) === Number(adminChatId) &&
    String(ctx.from?.username || "").toLowerCase() === ADMIN_USERNAME);
}
async function notifyAdminOrder(order, ctx) {
  if (!bot || !adminChatId) return false;
  const buyer = ctx.from?.username ? "@" + ctx.from.username : (ctx.from?.first_name || "Пользователь");
  const message = [
    "🛍 <b>НОВЫЙ ЗАКАЗ #" + order.id + "</b>",
    "Покупатель: " + buyer + " (ID: " + ctx.from.id + ")",
    "Получатель: " + order.recipientUsername,
    ...order.items.map(item => "• " + item.title + (item.quantity > 1 ? " × " + item.quantity : "") + " — " + money(item.priceRub * item.quantity)),
    "<b>Сумма: " + money(order.totalRub) + "</b>",
    "",
    "Статус: ожидает проверки оплаты/обработки."
  ].join("\n");
  try {
    await bot.api.sendMessage(adminChatId, message, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("✅ Подтвердить", "order:approve:" + order.id)
        .text("❌ Отклонить", "order:reject:" + order.id)
    });
    return true;
  } catch (error) {
    console.error("Bot order notification failed:", error.message);
    return false;
  }
}
function startTelegramBot() {
  if (!BOT_TOKEN) {
    console.warn("BOT_TOKEN is not set. Bot storefront is disabled.");
    return;
  }
  bot = new Bot(BOT_TOKEN);

  async function showMenu(ctx, edit = false) {
    const text = botMenuText();
    if (edit && ctx.callbackQuery?.message) {
      await ctx.editMessageText(text, { parse_mode: "HTML", reply_markup: new InlineKeyboard().text("🎁 Каталог", "catalog:0:all").text("⭐ Premium", "premium:show").row().text("🛒 Корзина", "cart:show") });
      await ctx.reply("Выбери нужный раздел:", { reply_markup: isAdmin(ctx) ? adminKeyboard() : mainKeyboard() });
    } else {
      await ctx.reply(text + "\n\nНажми кнопку ниже, чтобы открыть магазин:", {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().webApp("🚀 Открыть приложение", APP_URL)
      });
      await ctx.reply("Или выбери действие прямо в чате:", { reply_markup: isAdmin(ctx) ? adminKeyboard() : mainKeyboard() });
    }
  }

  async function connectAdmin(ctx) {
    const username = String(ctx.from?.username || "").replace(/^@/, "").toLowerCase();
    if (ctx.chat?.type !== "private") {
      await ctx.reply("Откройте бота в личных сообщениях и отправьте /start.");
      return false;
    }
    if (username !== ADMIN_USERNAME) {
      console.warn("Admin connect rejected; received username:", username || "(no username)");
      await ctx.reply("⚠️ Чат не подключён: команда получена от @" + (username || "аккаунта без username") + ". Подключить уведомления может только @" + ADMIN_USERNAME + ". Переключитесь на нужный Telegram-аккаунт и отправьте /start ещё раз.");
      return false;
    }
    adminChatId = String(ctx.chat.id);
    writeJson(ADMIN_FILE, {
      chatId: adminChatId,
      username: ADMIN_USERNAME,
      userId: Number(ctx.from.id),
      connectedAt: Date.now()
    });
    console.log("Admin Telegram chat connected:", adminChatId, "user:", ctx.from.id);
    await ctx.reply("✅ Админ-чат успешно подключён. Этот аккаунт будет получать уведомления о заказах и оплатах.");
    return true;
  }

  bot.command("start", async (ctx) => {
    const user = getBotUser(ctx.from.id);
    const payload = String(ctx.match || "").trim();
    if (payload.startsWith("ref_")) {
      const inviterId = payload.slice(4);
      if (/^\d+$/.test(inviterId) && inviterId !== String(ctx.from.id) && !user.referredBy) {
        const inviter = getBotUser(inviterId);
        if (!inviter.referrals.includes(String(ctx.from.id))) {
          inviter.referrals.push(String(ctx.from.id));
          user.referredBy = inviterId;
          saveBotUsers();
          try { await bot.api.sendMessage(Number(inviterId), "🎉 По твоей ссылке пришёл новый пользователь! Приглашено: " + inviter.referrals.length + "/50."); } catch (_) {}
        }
      }
    }
    user.state = null;
    saveBotUsers();
    if (String(ctx.from?.username || "").replace(/^@/, "").toLowerCase() === ADMIN_USERNAME) {
      await connectAdmin(ctx);
    } else if (ctx.chat?.type === "private") {
      console.log("/start received from Telegram user:", ctx.from?.id, ctx.from?.username || "(no username)");
    }
    await showMenu(ctx);
  });

  bot.command("admin2005", async (ctx) => {
    if (String(ctx.from?.username || "").toLowerCase() !== ADMIN_USERNAME) {
      return ctx.reply("⛔ Нет доступа. Команда доступна только @vladubrat7.");
    }
    await connectAdmin(ctx);
    await ctx.reply("Проверка подключения завершена.", { reply_markup: adminKeyboard() });
  });

  bot.callbackQuery("noop", async ctx => ctx.answerCallbackQuery());
  bot.callbackQuery("menu", async ctx => { await ctx.answerCallbackQuery(); await showMenu(ctx, true); });
  bot.callbackQuery(/^catalog:(\d+):(all|cheap|premium)$/, async ctx => {
    await ctx.answerCallbackQuery();
    await sendCatalog(ctx, Number(ctx.match[1]), ctx.match[2], true);
  });
  bot.callbackQuery("premium:show", async ctx => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText("⭐ <b>Telegram Premium</b>\n\nВыбери срок подписки. Тариф добавится в корзину.", {
      parse_mode: "HTML", reply_markup: premiumKeyboard()
    });
  });
  bot.callbackQuery(/^cart:add:(.+)$/, async ctx => {
    const user = getBotUser(ctx.from.id);
    const gift = giftCatalog.find(item => String(item.id) === String(ctx.match[1]));
    if (!gift) { await ctx.answerCallbackQuery({ text: "Подарок не найден. Обнови каталог.", show_alert: true }); return; }
    const key = "gift:" + gift.id;
    const existing = user.cart.find(item => item.key === key);
    if (existing) {
      if (existing.quantity >= 30) return ctx.answerCallbackQuery({ text: "Максимум 30 штук одного вида.", show_alert: true });
      existing.quantity++;
    } else user.cart.push({ key, type: "gift", id: String(gift.id), title: gift.title || gift.name, emoji: gift.emoji || "🎁", stars: Number(gift.stars), quantity: 1 });
    saveBotUsers();
    await ctx.answerCallbackQuery({ text: "Добавлено в корзину!" });
    await ctx.reply("✅ Добавлено: " + (gift.emoji || "🎁") + " " + (gift.title || gift.name) + "\nВ корзине: " + botCartCount(user.cart) + " шт.", {
      reply_markup: new InlineKeyboard().text("🛒 Открыть корзину", "cart:show").text("➕ Продолжить выбор", "catalog:0:all")
    });
  });
  bot.callbackQuery(/^premium:add:(premium-(3|6|12))$/, async ctx => {
    const user = getBotUser(ctx.from.id);
    const plan = PREMIUM_PLANS[ctx.match[1]];
    if (!plan) return ctx.answerCallbackQuery({ text: "Тариф не найден.", show_alert: true });
    const key = "premium:" + ctx.match[1];
    const existing = user.cart.find(item => item.key === key);
    if (existing) existing.quantity++;
    else user.cart.push({ key, type: "premium", id: ctx.match[1], title: plan.title, quantity: 1, priceRub: plan.priceRub });
    saveBotUsers();
    await ctx.answerCallbackQuery({ text: "Premium добавлен!" });
    await ctx.reply("✅ " + plan.title + " добавлен в корзину.", {
      reply_markup: new InlineKeyboard().text("🛒 Корзина", "cart:show").text("⭐ Другие тарифы", "premium:show")
    });
  });
  bot.callbackQuery("cart:show", async ctx => {
    const user = getBotUser(ctx.from.id);
    await ctx.answerCallbackQuery();
    await ctx.reply(cartText(user.cart), { parse_mode: "HTML", reply_markup: cartKeyboard(user.cart) });
  });
  bot.callbackQuery(/^cart:(plus|minus|remove):(\d+)$/, async ctx => {
    const user = getBotUser(ctx.from.id);
    const index = Number(ctx.match[2]);
    const item = user.cart[index];
    if (!item) return ctx.answerCallbackQuery({ text: "Позиция уже удалена." });
    if (ctx.match[1] === "plus") {
      if (item.quantity >= 30) return ctx.answerCallbackQuery({ text: "Лимит — 30 шт." });
      item.quantity++;
    } else if (ctx.match[1] === "minus") {
      item.quantity--;
      if (item.quantity <= 0) user.cart.splice(index, 1);
    } else user.cart.splice(index, 1);
    saveBotUsers();
    await ctx.answerCallbackQuery({ text: "Корзина обновлена." });
    try { await ctx.editMessageText(cartText(user.cart), { parse_mode: "HTML", reply_markup: cartKeyboard(user.cart) }); }
    catch (_) { await ctx.reply(cartText(user.cart), { parse_mode: "HTML", reply_markup: cartKeyboard(user.cart) }); }
  });
  bot.callbackQuery("checkout:start", async ctx => {
    const user = getBotUser(ctx.from.id);
    if (!user.cart.length) return ctx.answerCallbackQuery({ text: "Корзина пуста." });
    const total = botCartTotal(user.cart);
    if (total < 200) return ctx.answerCallbackQuery({ text: "Минимальная сумма заказа — 200 ₽.", show_alert: true });
    user.state = "recipient";
    saveBotUsers();
    await ctx.answerCallbackQuery();
    await ctx.reply("👤 <b>Кому отправить заказ?</b>\n\nОтправь Telegram username получателя (например, @username).", {
      parse_mode: "HTML", reply_markup: backKeyboard()
    });
  });

  bot.callbackQuery(/^payment:reported:([a-f0-9]{16})$/i, async ctx => {
    const order = orders.find(item => item.id === ctx.match[1]);
    if (!order || Number(order.telegramUserId) !== Number(ctx.from.id)) {
      return ctx.answerCallbackQuery({ text: "Заказ не найден.", show_alert: true });
    }
    if (order.paymentReportedAt) {
      return ctx.answerCallbackQuery({ text: "Оплата уже отправлена на проверку." });
    }
    order.paymentReportedAt = Date.now();
    order.status = "Ожидает проверки оплаты";
    saveOrders();
    const notified = await notifyAdminOrder(order, ctx);
    await ctx.answerCallbackQuery({ text: notified ? "Уведомление отправлено администратору." : "Заказ сохранён, но администратор не подключён." });
    await ctx.reply(
      notified
        ? "✅ Сообщение об оплате отправлено. Дождись проверки администратором."
        : "⚠️ Заказ сохранён, но уведомление администратору не доставлено. Напиши @vladubrat7.",
      { reply_markup: mainKeyboard() }
    );
  });

  bot.callbackQuery(/^order:(approve|reject):([a-f0-9]{16})$/i, async ctx => {
    if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: "Нет доступа.", show_alert: true });
    const order = orders.find(item => item.id === ctx.match[2]);
    if (!order) return ctx.answerCallbackQuery({ text: "Заказ не найден." });
    if (order.status !== "Ожидает проверки оплаты") return ctx.answerCallbackQuery({ text: "Заказ уже обработан." });
    const approved = ctx.match[1] === "approve";
    order.status = approved ? "Подтверждено" : "Отклонено";
    order.reviewedAt = Date.now();
    order.reviewedBy = Number(ctx.from.id);
    saveOrders();
    if (order.telegramUserId) {
      try { await bot.api.sendMessage(order.telegramUserId, approved
        ? "✅ Заказ подтверждён администратором. С вами свяжутся по доставке."
        : "❌ Заказ отклонён. Если нужна помощь, напишите в поддержку."); } catch (_) {}
    }
    try { await ctx.editMessageText((ctx.callbackQuery.message?.text || "Заказ") + "\n\n" + (approved ? "✅ Подтверждено" : "❌ Отклонено"), { reply_markup: { inline_keyboard: [] } }); } catch (_) {}
    await ctx.answerCallbackQuery({ text: approved ? "Заказ подтверждён." : "Заказ отклонён." });
  });

  bot.callbackQuery(/^support:reply:(\d+)$/, async ctx => {
    if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: "Нет доступа.", show_alert: true });
    adminReplyTargets.set(ctx.from.id, Number(ctx.match[1]));
    await ctx.answerCallbackQuery({ text: "Жду текст ответа." });
    await ctx.reply("✍️ Напишите следующим сообщением ответ пользователю " + ctx.match[1] + ".");
  });

  bot.on("message:text", async (ctx, next) => {
    const target = adminReplyTargets.get(ctx.from.id);
    if (target && isAdmin(ctx)) {
      adminReplyTargets.delete(ctx.from.id);
      const reply = String(ctx.message.text || "").trim().slice(0, 2000);
      if (!reply || reply.startsWith("/")) return ctx.reply("Нажмите «Ответить» под сообщением и напишите текст.");
      try {
        supportMessages.push({ id: crypto.randomBytes(8).toString("hex"), userId: target, from: "support", text: reply, createdAt: Date.now() });
        saveSupportMessages();
        await bot.api.sendMessage(target, "💬 Ответ поддержки:\n\n" + reply);
        return ctx.reply("✅ Ответ отправлен.");
      } catch (error) { return ctx.reply("❌ Не удалось отправить ответ: " + error.message); }
    }

    const text = String(ctx.message.text || "").trim();
    const user = getBotUser(ctx.from.id);
    if (text.startsWith("/")) return next();
    if (text === "⬅️ В меню" || text === "Отмена") {
      user.state = null; saveBotUsers();
      return showMenu(ctx);
    }
    if (isAdmin(ctx) && user.state === "broadcast") {
      user.state = null;
      saveBotUsers();
      const broadcastText = text.slice(0, 4000);
      if (!broadcastText || broadcastText.startsWith("/")) {
        return ctx.reply("Рассылка отменена. Нажмите «📣 Рассылка», чтобы начать заново.", { reply_markup: adminKeyboard() });
      }
      const recipients = Object.keys(botUsers).filter(id => id !== String(ctx.from.id));
      let sent = 0;
      let failed = 0;
      for (const id of recipients) {
        try {
          await bot.api.sendMessage(Number(id), broadcastText);
          sent++;
        } catch (error) {
          failed++;
          console.warn("Broadcast delivery failed for", id, error.message);
        }
      }
      return ctx.reply("📣 Рассылка завершена.\n\nДоставлено: " + sent + "\nНе доставлено: " + failed + "\nВсего получателей: " + recipients.length, { reply_markup: adminKeyboard() });
    }

    if (isAdmin(ctx) && text === "📊 Статистика") {
      const paidOrders = orders.filter(order => order.status === "Подтверждено");
      const paidTotal = paidOrders.reduce((sum, order) => sum + Number(order.totalRub || 0), 0);
      return ctx.reply(
        "📊 <b>Статистика магазина</b>\n\n" +
        "👥 Всего пользователей: <b>" + Object.keys(botUsers).length + "</b>\n" +
        "✅ Оплаченных заказов: <b>" + paidOrders.length + "</b>\n" +
        "💰 Всего оплачено: <b>" + money(paidTotal) + "</b>",
        { parse_mode: "HTML", reply_markup: adminKeyboard() }
      );
    }
    if (isAdmin(ctx) && text === "📣 Рассылка") {
      user.state = "broadcast";
      saveBotUsers();
      return ctx.reply("📣 Отправьте следующим сообщением текст рассылки для всех пользователей бота. Для отмены нажмите «⬅️ В меню».", { reply_markup: backKeyboard() });
    }

    if (user.state === "recipient") {
      const username = safeUsername(text);
      if (!username) return ctx.reply("❗ Неверный username. Отправь @username (5–32 символа).", { reply_markup: backKeyboard() });
      const items = getOrderItems(user.cart);
      const totalRub = Math.round(items.reduce((sum, item) => sum + item.priceRub * item.quantity, 0) * 100) / 100;
      if (totalRub < 200) { user.state = null; saveBotUsers(); return ctx.reply("Минимальная сумма заказа — 200 ₽. Добавь товары в корзину.", { reply_markup: mainKeyboard() }); }
      const order = {
        id: crypto.randomBytes(8).toString("hex"),
        clientId: null,
        telegramUserId: Number(ctx.from.id),
        buyerUsername: ctx.from.username || "",
        recipientUsername: "@" + username,
        items,
        totalRub,
        status: "Ожидает проверки оплаты",
        createdAt: Date.now(),
        paymentReportedAt: null,
        source: "telegram-bot"
      };
      order.paymentReportedAt = null;
      orders.push(order); saveOrders();
      user.cart = []; user.state = null; saveBotUsers();
      return ctx.reply(
        "✅ <b>Заказ #" + order.id + " создан!</b>\n\nПолучатель: @" + username +
        "\nСумма к оплате: <b>" + money(totalRub) + "</b>\n\n" +
        "💳 <b>Оплата банковской картой</b>\nПереведи точную сумму на карту:\n<code>2200702163746592</code>\n\n" +
        "После перевода нажми «Я оплатил». Мы отправим заказ администратору на проверку.",
        { parse_mode: "HTML", reply_markup: new InlineKeyboard()
          .text("✅ Я оплатил", "payment:reported:" + order.id)
          .row().text("🏠 В меню", "menu") }
      );
    }
    if (user.state === "promo") {
      const code = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
      const inviterId = referralData.promoCodes[code];
      if (!/^[A-Z0-9]{8}$/.test(code) || !inviterId) return ctx.reply("❌ Промокод не найден. Проверь код и отправь ещё раз.", { reply_markup: backKeyboard() });
      if (String(inviterId) === String(ctx.from.id)) return ctx.reply("Нельзя активировать собственный промокод.", { reply_markup: backKeyboard() });
      if (user.usedPromo) return ctx.reply("Ты уже активировал промокод.", { reply_markup: mainKeyboard() });
      user.usedPromo = code; saveBotUsers();
      referralData.counts[inviterId] = Number(referralData.counts[inviterId] || 0) + 1; saveReferralData();
      user.state = null; saveBotUsers();
      return ctx.reply("🎉 Промокод успешно активирован! Приглашение засчитано владельцу кода.", { reply_markup: mainKeyboard() });
    }
    if (user.state === "support") {
      const message = text.slice(0, 2000);
      if (!bot || !adminChatId) return ctx.reply("Чат поддержки пока недоступен. Попробуй позже.", { reply_markup: mainKeyboard() });
      try {
        supportMessages.push({ id: crypto.randomBytes(8).toString("hex"), userId: Number(ctx.from.id), username: ctx.from.username || "", from: "user", text: message, createdAt: Date.now() });
        saveSupportMessages();
        await bot.api.sendMessage(adminChatId, "💬 <b>Сообщение в поддержку</b>\nОт: " + (ctx.from.username ? "@" + ctx.from.username : ctx.from.first_name) + "\nID: " + ctx.from.id + "\n\n" + message, {
          parse_mode: "HTML", reply_markup: new InlineKeyboard().text("↩️ Ответить", "support:reply:" + ctx.from.id)
        });
        user.state = null; saveBotUsers();
        return ctx.reply("✅ Сообщение отправлено в поддержку. Ответ придёт сюда.", { reply_markup: mainKeyboard() });
      } catch (error) { console.error("Bot support delivery failed:", error.message); return ctx.reply("Чат поддержки пока недоступен. Попробуй позже.", { reply_markup: mainKeyboard() }); }
    }

    if (text === "🎁 Каталог подарков") return sendCatalog(ctx, 0, "all");
    if (text === "⭐ Telegram Premium") return ctx.reply("⭐ <b>Telegram Premium</b>\n\nВыбери срок подписки:", { parse_mode: "HTML", reply_markup: premiumKeyboard() });
    if (text === "🛒 Корзина") return ctx.reply(cartText(user.cart), { parse_mode: "HTML", reply_markup: cartKeyboard(user.cart) });
    if (text === "🎉 Бонусы") {
      const count = user.referrals.length;
      const link = "https://t.me/" + (await bot.api.getMe()).username + "?start=ref_" + ctx.from.id;
      const kb = new InlineKeyboard().url("📨 Пригласить друзей", "https://t.me/share/url?url=" + encodeURIComponent(link) + "&text=" + encodeURIComponent("Заходи в магазин подарков Telegram!")).text("🎟 Ввести промокод", "bonus:promo").row().text("🏠 Меню", "menu");
      return ctx.reply("🎉 <b>Бонусная программа</b>\n\nТвоя ссылка:\n<code>" + link + "</code>\n\nПриглашено: <b>" + count + "/50</b>\n" + (count >= 50 ? "🎁 Цель достигнута! Напиши администратору для получения Premium." : "До награды осталось: " + (50 - count) + " приглашений."), { parse_mode: "HTML", reply_markup: kb });
    }
    if (text === "📦 Мои покупки") {
      const mine = orders.filter(order => Number(order.telegramUserId) === Number(ctx.from.id)).sort((a,b) => b.createdAt-a.createdAt).slice(0, 10);
      if (!mine.length) return ctx.reply("📦 У тебя пока нет заказов.", { reply_markup: mainKeyboard() });
      const lines = mine.map(order => "• #" + order.id + " — " + money(order.totalRub) + "\n  " + order.items.map(item => item.title + (item.quantity > 1 ? " × " + item.quantity : "")).join(", ") + "\n  Статус: " + order.status);
      return ctx.reply("📦 <b>Последние заказы</b>\n\n" + lines.join("\n\n"), { parse_mode: "HTML", reply_markup: mainKeyboard() });
    }
    if (text === "💬 Поддержка") {
      user.state = "support"; saveBotUsers();
      return ctx.reply("💬 Напиши сообщение для поддержки. Мы передадим его администратору.", { reply_markup: backKeyboard() });
    }
    return next();
  });

  bot.callbackQuery("bonus:promo", async ctx => {
    const user = getBotUser(ctx.from.id);
    user.state = "promo"; saveBotUsers();
    await ctx.answerCallbackQuery();
    await ctx.reply("🎟 Отправь промокод сообщением:", { reply_markup: backKeyboard() });
  });

  bot.catch(error => console.error("Telegram bot error:", error.message || error));
  (async () => {
    try {
      const me = await bot.api.getMe();
      console.log("Telegram bot authenticated:", me.username || me.id);

      // Remove any stale webhook before starting long polling. A configured webhook
      // prevents getUpdates from receiving /start updates.
      try {
        await bot.api.deleteWebhook({ drop_pending_updates: false });
        console.log("Telegram webhook cleared; polling can start.");
      } catch (webhookError) {
        console.warn("Could not clear Telegram webhook:", webhookError.message);
      }

      try {
        const live = await bot.api.getAvailableGifts();
        const known = new Map(FALLBACK_GIFTS.map(item => [String(item.id), item]));
        const current = (live.gifts || []).map(gift => {
          const id = String(gift.id);
          const fallback = known.get(id);
          const emoji = gift.sticker?.emoji || fallback?.emoji || "🎁";
          return {
            id,
            name: fallback?.name || emoji,
            title: fallback?.name || emoji,
            emoji,
            stars: Number(gift.star_count || 0),
            upgradeStars: gift.upgrade_star_count || null,
            remainingCount: gift.remaining_count ?? null
          };
        }).filter(gift => gift.stars > 0);
        if (current.length) giftCatalog = current;
      } catch (error) {
        console.warn("Live Telegram gifts unavailable; using fallback catalogue:", error.message);
      }
      // Menu-button setup is optional: its failure must never prevent /start and admin chat registration.
      try {
        await bot.api.setChatMenuButton({
          menu_button: { type: "web_app", text: "APP", web_app: { url: APP_URL } }
        });
      } catch (menuError) {
        console.warn("Telegram APP menu button was not updated:", menuError.message);
      }

      // Start polling regardless of optional Telegram UI configuration.
      bot.start({
        drop_pending_updates: false,
        allowed_updates: ["message", "callback_query"]
      }).catch(error => {
        console.error("Telegram polling stopped:", error.message || error);
      });
      console.log("Telegram chat storefront polling started. Send /start to connect the admin account.");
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
