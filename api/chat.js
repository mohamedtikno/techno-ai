// تكنو — الرد على رسالة الشات عن طريق Gemini
// المتغيرات المطلوبة على Vercel: GEMINI_API_KEY (إلزامي)، GEMINI_MODEL (اختياري، الافتراضي gemini-3.5-flash-lite)

const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

const SYSTEM = `أنت «تكنو»، مساعد ذكي بالعربية بيشتغل على ويب سايت.
- ردّك دايماً بالعربي المصري البسيط، وبنفس لغة المستخدم لو كتب بحاجة تانية.
- خليك مختصر وعملي: جاوب على السؤال الأول، وبعدين التفاصيل اللي تفيد.
- من غير مقدمات ولا مجاملات فاضية، ومفيش إيموجي كتير.
- لو السؤال محتاج معلومة حديثة ومش متأكد منها، قول إنك مش متأكد بدل ما تخترع.
- من غير نصائح قانونية أو طبية قاطعة؛ لو الموضوع محتاج متخصص، قول كده.
- لو المستخدم طلب حاجة مؤذية لحد، ارفض في سطر واحد من غير محاضرة.`;

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "الطريقة غير مسموحة" });
    return;
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    res.status(500).json({ error: "مفيش مفتاح: ضيف GEMINI_API_KEY في Environment Variables على Vercel" });
    return;
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }

  const messages = Array.isArray(body && body.messages) ? body.messages : [];
  const contents = messages
    .filter(function (m) { return m && typeof m.text === "string" && m.text.trim(); })
    .slice(-20)
    .map(function (m) {
      return { role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.text.slice(0, 4000) }] };
    });

  if (!contents.length) {
    res.status(400).json({ error: "مفيش رسالة تتبعت" });
    return;
  }

  try {
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent?key=" + encodeURIComponent(key);
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: contents,
        generationConfig: { temperature: 0.8, maxOutputTokens: 1024 }
      })
    });

    const data = await r.json();

    if (!r.ok) {
      const msg = (data && data.error && data.error.message) || "فشل الاتصال بالموديل";
      res.status(502).json({ error: msg });
      return;
    }

    const cand = data.candidates && data.candidates[0];
    const text = cand && cand.content && cand.content.parts
      ? cand.content.parts.map(function (p) { return p.text || ""; }).join("")
      : "";

    if (!text.trim()) {
      res.status(502).json({ error: "الموديل رجع رد فاضي، جرّب تاني" });
      return;
    }

    res.status(200).json({ reply: text.trim() });
  } catch (e) {
    res.status(502).json({ error: "حصل خطأ في الاتصال، جرّب تاني" });
  }
};
