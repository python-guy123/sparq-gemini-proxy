// index.js
import express from "express";
import cors from "cors";
import dotenv from "dotenv";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json({ limit: "20mb" })); // allow base64 images

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const MODEL = "gemini-2.5-flash";
const DEFAULT_PARAMS = { temperature: 0.7, maxOutputTokens: 1024 };

// Convert app messages to Gemini "contents"
function toContents(messages = []) {
  return messages.map(m => {
    const role = m.role === "model" ? "model" : "user";
    if (m.imageBase64) {
      return {
        role,
        parts: [
          ...(m.text ? [{ text: m.text }] : []),
          { inline_data: { mime_type: m.mimeType || "image/jpeg", data: m.imageBase64 } }
        ]
      };
    }
    return { role, parts: [{ text: m.text ?? "" }] };
  });
}

// Wrap prompt + profile into systemInstruction (v1beta)
function buildBody({ messages, params, system, profile }) {
  const systemText =
    (system ? `System: ${system}\n` : "") +
    (profile
      ? `User Profile. Name: ${profile.name || "User"}. Role: ${profile.role || ""}. Preferences: ${profile.preferences || ""}.`
      : "");

  const body = {
    contents: toContents(messages),
    generationConfig: params || DEFAULT_PARAMS
  };

  if (systemText.trim()) {
    body.systemInstruction = {
      role: "user",
      parts: [{ text: systemText }]
    };
  }
  return body;
}

// Safer text extraction
function pickText(d) {
  try {
    const cand = d?.candidates?.[0];
    const parts = cand?.content?.parts || [];
    const joined = parts.map(p => p?.text || "").join("");
    return joined || "";
  } catch {
    return "";
  }
}

// Plain, non-streaming chat endpoint
app.post("/chat", async (req, res) => {
  try {
    const { messages = [], params = DEFAULT_PARAMS, system, profile, model = MODEL } = req.body;

    if (!GEMINI_KEY) {
      return res.status(500).json({ error: "Missing GEMINI_API_KEY in server .env" });
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_KEY}`;
    const body = buildBody({ messages, params, system, profile });

    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

    if (!r.ok) {
      const err = await r.text();
      return res.status(r.status).json({ error: err });
    }

    const data = await r.json();
    const reply = pickText(data);

    // If reply is empty, return debug to help diagnose
    if (!reply) {
      return res.json({
        reply: "",
        debug: {
          hasCandidates: !!data?.candidates?.length,
          promptFeedback: data?.promptFeedback,
          finishReason: data?.candidates?.[0]?.finishReason
        }
      });
    }

    res.json({ reply });
  } catch (e) {
    res.status(500).json({ error: e?.message || "Server error" });
  }
});

// Tiny health check
app.get("/", (_req, res) => res.json({ ok: true, model: MODEL }));

const PORT = process.env.PORT || 8787;
app.listen(PORT, () => {
  console.log(`Proxy on http://localhost:${PORT}`);
});
