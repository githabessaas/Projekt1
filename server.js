require("dotenv").config();

const express = require("express");
const path = require("path");
const { Bot } = require("grammy");

const PORT = Number(process.env.PORT || 8080);
const BOT_TOKEN = process.env.BOT_TOKEN;
const APP_URL = process.env.APP_URL;

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

let bot = null;

app.get("/health", (_req, res) => res.json({ ok: true, app: "projekt1" }));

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
    await ctx.reply("Добро пожаловать! Чтобы открыть магазин подарков Telegram, нажмите кнопку «APP» слева от клавиатуры.");
  });
  bot.catch((err) => console.error("Telegram bot error:", err));

  async function startBot() {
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
