const express = require("express");
const axios = require("axios");
const OpenAI = require("openai");

const app = express();
app.use(express.json());

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const BOT_TOKEN = process.env.BOT_TOKEN;

app.post("/webhook", async (req, res) => {
  res.sendStatus(200);

  try {
    const message = req.body.message;
    if (!message || !message.text) return;

    const chatId = message.chat.id;

    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        {
          role: "system",
          content: "أنت المساعد الذكي لقناة مداد الغيم. أجب باللغة العربية بأسلوب راقٍ وواضح ومفيد."
        },
        {
          role: "user",
          content: message.text
        }
      ]
    });

    const answer = response.choices[0].message.content;

    await axios.post(
      `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
      {
        chat_id: chatId,
        text: answer
      }
    );
  } catch (error) {
    console.error("Bot error:", error.message);
  }
});

app.get("/", (req, res) => {
  res.send("Medad Alghaim Bot is running");
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Bot running on port ${PORT}`);
});
