require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { Bot, InlineKeyboard } = require("grammy");

const PORT = Number(process.env.PORT || 8080);
const BOT_TOKEN = process.env.BOT_TOKEN;
const APP_URL = (process.env.APP_URL || "https://projekt1-production.up.railway.app").trim();
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const REFERRAL_FILE = path.join(DATA_DIR, "referrals.json");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");
const ADMIN_FILE = path.join(DATA_DIR, "admin.json");
const SUPPORT_FILE=path.join(DATA_DIR,"support-messages.json");
let supportMessages=readJson(SUPPORT_FILE,[]);
const adminReplyTargets=new Map();
let adminChatId = process.env.ADMIN_CHAT_ID || readJson(ADMIN_FILE, {}).chatId || null;
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (_) { return fallback; }
}
function loadReferralData() {
  const data = readJson(REFERRAL_FILE, {});
  return { promoCodes: data.promoCodes || {}, codesByClient: data.codesByClient || {}, referralsByClient: data.referralsByClient || {}, counts: data.counts || {} };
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
function getClientId(value) { return /^[a-f0-9-]{32,40}$/i.test(String(value || "")) ? String(value).toLowerCase() : null; }
function createPromoCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do { code = Array.from({length:8}, () => alphabet[crypto.randomInt(alphabet.length)]).join(""); } while (referralData.promoCodes[code]);
  return code;
}
const app = express();
app.use(express.json());
// Always serve the Mini App entry point explicitly and prevent stale HTML caching.
app.get("/", (_req, res) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  res.sendFile(path.join(__dirname, "public", "index.html"));
});
app.use(express.static(path.join(__dirname, "public"), { etag: true, maxAge: "1h" }));

let bot = null;
let botUsername = null;

app.get("/health", (_req, res) => res.json({ ok: true, app: "projekt1" }));
function validateTelegramInitData(raw){
 if(!BOT_TOKEN||!raw)return null;const p=new URLSearchParams(raw),hash=p.get("hash");if(!hash)return null;p.delete("hash");
 const check=[...p.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+"="+v).join("\n");
 const secret=crypto.createHmac("sha256","WebAppData").update(BOT_TOKEN).digest(),expected=crypto.createHmac("sha256",secret).update(check).digest("hex");
 try{if(hash.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(hash,"hex"),Buffer.from(expected,"hex")))return null;}catch(_){return null;}
 if(!Number(p.get("auth_date"))||Date.now()/1000-Number(p.get("auth_date"))>86400)return null;
 try{const u=JSON.parse(p.get("user")||"null");return u&&Number.isInteger(Number(u.id))?u:null;}catch(_){return null;}
}
app.get("/api/support",(req,res)=>{
 const u=validateTelegramInitData(String(req.query.initData||""));if(!u)return res.status(401).json({error:"Открой магазин через Telegram, чтобы пользоваться поддержкой."});
 res.json({messages:supportMessages.filter(m=>Number(m.userId)===Number(u.id)).map(({id,from,text,createdAt})=>({id,from,text,createdAt})),avatarUrl:"/api/support/avatar/"+Number(u.id)});
});
app.post("/api/support",async(req,res)=>{
 const u=validateTelegramInitData(String(req.body?.initData||""));if(!u)return res.status(401).json({error:"Открой приложение через Telegram, чтобы отправить сообщение."});
 const message=String(req.body?.message||"").trim().slice(0,2000);if(!message)return res.status(400).json({error:"Напиши сообщение перед отправкой."});
 if(!bot)return res.status(503).json({error:"Бот поддержки сейчас запускается. Попробуй ещё раз через минуту."});\n if(!adminChatId)return res.status(503).json({error:"Администратор ещё не подключил чат. Аккаунту @vladubrat7 нужно открыть бота и отправить /start."});
 const e={id:crypto.randomBytes(8).toString("hex"),userId:Number(u.id),username:u.username||"",firstName:u.first_name||"Пользователь",from:"user",text:message,createdAt:Date.now()};
 supportMessages.push(e);writeJson(SUPPORT_FILE,supportMessages);
 try{await bot.api.sendMessage(adminChatId,"💬 НОВОЕ СООБЩЕНИЕ В ПОДДЕРЖКУ\nПользователь: "+(e.username?"@"+e.username:e.firstName)+"\nTelegram ID: "+e.userId+"\n\n"+message,{reply_markup:new InlineKeyboard().text("↩️ Ответить","support:reply:"+e.userId)});supportMessages.push(e);writeJson(SUPPORT_FILE,supportMessages);res.json({ok:true});}
 catch(err){console.error("Support admin delivery failed:",err);res.status(502).json({error:"Не удалось доставить сообщение поддержке."});}
});
app.get("/api/support/avatar/:userId",async(req,res)=>{
 if(!bot||!/^\d+$/.test(req.params.userId))return res.status(404).end();
 try{const p=await bot.api.getUserProfilePhotos(Number(req.params.userId),{limit:1}),photo=p.photos?.[0]?.slice(-1)[0];if(!photo)return res.status(404).end();const f=await bot.api.getFile(photo.file_id);if(!f.file_path)return res.status(404).end();const r=await fetch("https://api.telegram.org/file/bot"+BOT_TOKEN+"/"+f.file_path);if(!r.ok)return res.status(404).end();res.set("Cache-Control","private,max-age=3600");res.set("Content-Type","image/jpeg").send(Buffer.from(await r.arrayBuffer()));}catch(_){res.status(404).end();}
});

app.post("/api/referral", (req, res) => {
  const clientId = getClientId(req.body?.clientId);
  if (!clientId) return res.status(400).json({ error: "Не удалось определить браузер. Обнови страницу." });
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
  if (!clientId) return res.status(400).json({ error: "Не удалось определить браузер. Обнови страницу." });
  if (!/^[A-Z0-9]{8}$/.test(code)) return res.status(400).json({ error: "Промокод должен состоять из 8 символов." });
  const inviterId = referralData.promoCodes[code];
  if (!inviterId) return res.status(404).json({ error: "Такого реферального промокода не существует." });
  if (inviterId === clientId) return res.status(400).json({ error: "Нельзя активировать собственный промокод." });
  if (referralData.referralsByClient[clientId]) return res.status(409).json({ error: "Ты уже активировал реферальный промокод. Повторно использовать его нельзя." });
  referralData.referralsByClient[clientId] = code;
  referralData.counts[inviterId] = Number(referralData.counts[inviterId] || 0) + 1;
  saveReferralData();
  res.json({ ok: true, message: "Промокод активирован! Реферал засчитан." });
});
app.get("/api/purchases", (req, res) => {
  const clientId = getClientId(req.query.clientId);
  if (!clientId) return res.status(400).json({ error: "Не удалось определить браузер." });
  res.json({ purchases: orders.filter(order => String(order.userId) === clientId).sort((a,b) => b.createdAt-a.createdAt) });
});
app.post("/api/purchases", async (req, res) => {
  const clientId = getClientId(req.body?.clientId);
  if (!clientId) return res.status(400).json({ error: "Не удалось определить браузер." });
  const recipientUsername = String(req.body?.recipientUsername || "").trim().replace(/^@+/, "");
  if (!/^[A-Za-z0-9_]{5,32}$/.test(recipientUsername)) {
    return res.status(400).json({ error: "Укажи корректный Telegram username получателя." });
  }
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!items.length || items.length > 50) return res.status(400).json({ error: "Корзина пуста или содержит слишком много позиций." });
  const safeItems = items.map(item => ({ title: String(item.title || "Покупка").slice(0,100), quantity: Math.max(1,Math.min(30,Number(item.quantity)||1)), priceRub: Math.max(0,Number(item.priceRub)||0) }));
  const total = safeItems.reduce((sum,item) => sum + item.priceRub*item.quantity,0);
  const order = { id: crypto.randomBytes(8).toString("hex"), userId: clientId, recipientUsername: "@" + recipientUsername, items: safeItems, totalRub: Math.round(total*100)/100, status: "Ожидает проверки оплаты", paymentReportedAt: Date.now(), createdAt: Date.now() };
  orders.push(order);
  saveOrders();
  let notified = false;
  if (bot && adminChatId) {
    const lines = [
      "🛍 НОВЫЙ ЗАКАЗ #" + order.id,
      "Получатель: " + order.recipientUsername,
      ...safeItems.map(item => "• " + item.title + (item.quantity > 1 ? " × " + item.quantity : "") + " — " + (item.priceRub * item.quantity).toFixed(2) + " ₽"),
      "Сумма: " + order.totalRub.toFixed(2) + " ₽",
      "Статус: Ожидание",
      "",
      "Пользователь нажал «Я оплатил». Проверь поступление денег вручную перед подтверждением заказа."
    ];
    try {
      await bot.api.sendMessage(adminChatId, lines.join("\n"), {
        reply_markup: new InlineKeyboard()
          .text("✅ Подтвердить", "order:approve:" + order.id)
          .text("❌ Отклонить", "order:reject:" + order.id)
      });
      notified = true;
    } catch (error) {
      console.error("Could not notify admin about order:", error);
    }
  }
  res.json({ok:true,purchase:order,adminNotified:notified});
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


if(BOT_TOKEN){
 bot=new Bot(BOT_TOKEN);
 bot.command("start",async ctx=>{
  if(String(ctx.from?.username||"").toLowerCase()==="vladubrat7"){adminChatId=ctx.chat.id;writeJson(ADMIN_FILE,{chatId:adminChatId,username:"vladubrat7",userId:ctx.from.id});await ctx.reply("✅ Админ-чат сохранён. Уведомления о заказах и поддержке включены.");}
  const kb=APP_URL&&APP_URL.startsWith("https://")?new InlineKeyboard().webApp("🎁 Открыть магазин APP",APP_URL):undefined;
  await ctx.reply("Добро пожаловать! Чтобы открыть магазин подарков Telegram, нажмите кнопку ниже.",kb?{reply_markup:kb}:{});
 });
 bot.command("admin2005",async ctx=>{if(String(ctx.from?.username||"").toLowerCase()!=="vladubrat7")return ctx.reply("Нет доступа.");adminChatId=ctx.chat.id;writeJson(ADMIN_FILE,{chatId:adminChatId,username:"vladubrat7",userId:ctx.from.id});await ctx.reply("✅ Админ-чат сохранён. Сейчас отправлю тестовое уведомление.");await bot.api.sendMessage(adminChatId,"🔔 Тест: уведомления магазина и техподдержки подключены.");});
 bot.callbackQuery(/^support:reply:(\d+)$/,async ctx=>{if(!adminChatId||ctx.chat?.id!==Number(adminChatId)||String(ctx.from?.username||"").toLowerCase()!=="vladubrat7")return ctx.answerCallbackQuery({text:"Нет доступа.",show_alert:true});adminReplyTargets.set(ctx.from.id,Number(ctx.match[1]));await ctx.answerCallbackQuery({text:"Можно отвечать"});await ctx.reply("✍️ Напиши следующим сообщением ответ пользователю "+ctx.match[1]+".");});
 bot.on("message:text",async(ctx,next)=>{const target=adminReplyTargets.get(ctx.from.id);if(!target||ctx.chat.id!==Number(adminChatId)||String(ctx.from?.username||"").toLowerCase()!=="vladubrat7")return next();adminReplyTargets.delete(ctx.from.id);const t=String(ctx.message.text||"").trim().slice(0,2000);if(!t||t.startsWith("/"))return ctx.reply("Нажми «Ответить» под сообщением и напиши текст.");try{const e={id:crypto.randomBytes(8).toString("hex"),userId:target,from:"support",text:t,createdAt:Date.now()};supportMessages.push(e);writeJson(SUPPORT_FILE,supportMessages);await bot.api.sendMessage(target,"🤖 Техподдержка 24/7 ответила вам. Откройте приложение и перейдите в чат поддержки.");await ctx.reply("✅ Ответ отправлен. Уведомление доставлено.");}catch(err){console.error("Support reply failed:",err);await ctx.reply("❌ Не удалось уведомить пользователя. Он должен хотя бы раз запустить бота через /start.");}});
 bot.callbackQuery(/^order:(approve|reject):([a-f0-9]+)$/i,async ctx=>{if(!adminChatId||ctx.chat?.id!==Number(adminChatId)||String(ctx.from?.username||"").toLowerCase()!=="vladubrat7")return ctx.answerCallbackQuery({text:"Нет доступа.",show_alert:true});const action=ctx.match[1],order=orders.find(x=>x.id===ctx.match[2]);if(!order)return ctx.answerCallbackQuery({text:"Заказ не найден."});if(order.status!=="Ожидание"&&order.status!=="Ожидает проверки оплаты")return ctx.answerCallbackQuery({text:"Уже обработан."});order.status=action==="approve"?"Подтверждено":"Отменено";order.reviewedAt=Date.now();order.reviewedBy=ctx.from.id;saveOrders();await ctx.editMessageText((ctx.callbackQuery.message?.text||"Заказ")+(action==="approve"?"\n\n✅ ПОДТВЕРЖДЕНО":"\n\n❌ ОТМЕНЕНО"),{reply_markup:{inline_keyboard:[]}});await ctx.answerCallbackQuery({text:"Статус: "+order.status});});
 bot.catch(err=>console.error("Telegram bot error:",err));
 async function startBot(){const me=await bot.api.getMe();botUsername=me.username;if(APP_URL&&/^https:\/\//i.test(APP_URL))await bot.api.setChatMenuButton({menu_button:{type:"web_app",text:"APP",web_app:{url:APP_URL}}});await bot.start();console.log("Telegram bot started.");}
 startBot().catch(err=>{console.error("Could not start Telegram bot:",err);bot=null;});
}else console.warn("BOT_TOKEN is not set. Telegram catalogue is disabled.");

app.listen(PORT, "0.0.0.0", () => console.log(`Projekt1 server listening on 0.0.0.0:${PORT}`));
