require("dotenv").config();

const express = require("express");
const path = require("path");
const { Bot, Keyboard } = require("grammy");

const PORT = Number(process.env.PORT || 8080);
const BOT_TOKEN = process.env.BOT_TOKEN;
const APP_URL = process.env.APP_URL;

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (_req, res) => res.json({ ok: true, app: "projekt1" }));

if (BOT_TOKEN) {
  const bot = new Bot(BOT_TOKEN);

  bot.command("start", async (ctx) => {
    await ctx.reply(
      "Добро пожаловать! Чтобы открыть магазин подарков Telegram, нажмите кнопку «APP» слева от клавиатуры."
    );
  });

  bot.catch((err) => console.error("Telegram bot error:", err));

  async function startBot() {
    if (!APP_URL || !/^https:\/\//i.test(APP_URL)) {
      console.warn("APP_URL is missing or is not HTTPS. Telegram Mini App menu button was not configured.");
    } else {
      await bot.api.setChatMenuButton({
        menu_button: {
          type: "web_app",
          text: "APP",
          web_app: { url: APP_URL }
        }
      });
      console.log("Telegram menu button APP configured.");
    }
    await bot.start();
    console.log("Telegram bot started.");
  }

  startBot().catch((err) => {
    console.error("Could not start Telegram bot:", err);
    process.exit(1);
  });
} else {
  console.warn("BOT_TOKEN is not set. Website will run, Telegram bot is disabled.");
}

app.listen(PORT, () => console.log(`Projekt1 server listening on port ${PORT}`));
