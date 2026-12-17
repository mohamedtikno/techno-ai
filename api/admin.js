// تكنو — دالة السيرفر للوحة المتابعة (dashboard.html)
// بتتأكد إن اللي بيناديها مسجّل دخول وبريده يساوي ADMIN_EMAIL، وبعدين بترجع
// ملخص لكل المستخدمين (أعداد + آخر نشاط) باستخدام مفتاح service role من متغير
// البيئة SUPABASE_SERVICE_ROLE_KEY (أو SUPABASE_SECRET_KEY) — المفتاح ده عمره
// ما يوصل للمتصفح ولا بيظهر في أي رد.

const core = require("../techno-core.js");

function envValue(name) {
  const v = process.env[name];
  return typeof v === "string" ? v.trim() : "";
}

function readConfig() {
  const url = envValue("SUPABASE_URL").replace(/\/+$/, "");
  const publishable = envValue("SUPABASE_PUBLISHABLE_KEY") || envValue("SUPABASE_ANON_KEY");
  const service = envValue("SUPABASE_SERVICE_ROLE_KEY") || envValue("SUPABASE_SECRET_KEY");
  const adminEmail = core.normalizeEmail(envValue("ADMIN_EMAIL"));
  return { url, publishable, service, adminEmail };
}

function headerValue(headers, name) {
  if (!headers) return "";
  if (typeof headers === "object" && typeof headers.get === "function") {
    const got = headers.get(name);
    return got == null ? "" : String(got);
  }
  if (typeof headers !== "object") return "";
  const wanted = String(name).toLowerCase();
  for (const key of Object.keys(headers)) {
    if (String(key).toLowerCase() === wanted) {
      const v = headers[key];
      return Array.isArray(v) ? String(v[0] || "") : String(v || "");
    }
  }
  return "";
}

function bearerToken(req) {
  const auth = headerValue(req && req.headers, "authorization").trim();
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (m) return m[1].trim();
  return "";
}

async function readJson(response) {
  try {
    return await response.json();
  } catch (e) {
    return null;
  }
}

function restHeaders(serviceKey, extra) {
  const headers = {
    apikey: serviceKey,
    Authorization: "Bearer " + serviceKey,
    Accept: "application/json"
  };
  if (extra && typeof extra === "object") {
    Object.keys(extra).forEach(function (k) { headers[k] = extra[k]; });
  }
  return headers;
}

async function fetchRest(url, serviceKey, extraHeaders) {
  try {
    const r = await fetch(url, { method: "GET", headers: restHeaders(serviceKey, extraHeaders) });
    const data = r.ok ? await readJson(r) : null;
    return {
      ok: !!r.ok,
      status: r.status,
      data: data,
      contentRange: headerValue(r.headers, "content-range")
    };
  } catch (e) {
    return { ok: false, status: 0, data: null, contentRange: "" };
  }
}

module.exports = async function handler(req, res) {
  const method = req && req.method ? String(req.method).toUpperCase() : "GET";
  if (method !== "GET") {
    res.status(405).json({ error: "الطريقة غير مسموحة" });
    return;
  }

  const config = readConfig();
  const missing = [];
  if (!config.url) missing.push("SUPABASE_URL");
  if (!config.publishable) missing.push("SUPABASE_PUBLISHABLE_KEY");
  if (!config.service) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  if (!config.adminEmail) missing.push("ADMIN_EMAIL");
  if (missing.length) {
    res.status(500).json({ error: "إعداد السيرفر ناقص: ضيف " + missing.join(" و ") + " في Environment Variables على Vercel" });
    return;
  }

  const token = bearerToken(req);
  if (!token) {
    res.status(401).json({ error: "سجّل دخولك الأول عشان تشوف اللوحة" });
    return;
  }

  // 1) نتأكد إن التوكن بتاع مستخدم حقيقي ونعرف بريده
  let account = null;
  try {
    const r = await fetch(config.url + "/auth/v1/user", {
      method: "GET",
      headers: {
        apikey: config.publishable,
        Authorization: "Bearer " + token,
        Accept: "application/json"
      }
    });
    if (!r.ok) {
      res.status(401).json({ error: "الجلسة انتهت أو مش صالحة، سجّل دخولك تاني" });
      return;
    }
    account = await readJson(r);
  } catch (e) {
    res.status(502).json({ error: "مش قادر أتأكد من الحساب دلوقتي، جرّب تاني" });
    return;
  }

  const email = account && typeof account.email === "string" ? account.email : "";
  if (!email) {
    res.status(401).json({ error: "الجلسة انتهت أو مش صالحة، سجّل دخولك تاني" });
    return;
  }

  // 2) الصفحة دي لصاحب الحساب بس
  if (!core.isAdminEmail(email, config.adminEmail)) {
    res.status(403).json({ error: "الصفحة دي لصاحب الحساب بس" });
    return;
  }

  // 3) نقرا الملخص بمفتاح service role (على السيرفر بس)
  const base = config.url + "/rest/v1/";
  const [profilesRes, chatsRes, messagesRes] = await Promise.all([
    fetchRest(base + "profiles?select=user_id,name,created_at&order=created_at.asc&limit=1000", config.service),
    fetchRest(base + "chats?select=id,user_id,title,updated_at&order=updated_at.desc&limit=2000", config.service),
    fetchRest(base + "messages?select=id,user_id,chat_id,role,created_at&order=created_at.desc&limit=5000", config.service, { Prefer: "count=exact" })
  ]);

  if (!profilesRes.ok || !chatsRes.ok || !messagesRes.ok) {
    res.status(502).json({ error: "مش قادر أقرا الداتابيز دلوقتي، جرّب تاني" });
    return;
  }

  const profiles = Array.isArray(profilesRes.data) ? profilesRes.data : [];
  const chats = Array.isArray(chatsRes.data) ? chatsRes.data : [];
  const messages = Array.isArray(messagesRes.data) ? messagesRes.data : [];

  let authUsers = [];
  try {
    const r = await fetch(config.url + "/auth/v1/admin/users?per_page=1000&page=1", {
      method: "GET",
      headers: restHeaders(config.service)
    });
    if (r.ok) {
      const data = await readJson(r);
      if (data && Array.isArray(data.users)) authUsers = data.users;
    }
  } catch (e) {
    // لو قائمة auth users فشلت نكمّل بالبروفايلات والرسايل
  }

  const counted = core.parseContentRangeTotal(messagesRes.contentRange);
  const summary = core.aggregateAdminSummary({
    users: authUsers,
    profiles: profiles,
    chats: chats,
    messages: messages,
    totalMessages: counted !== null ? counted : messages.length,
    totalUsers: authUsers.length ? authUsers.length : undefined,
    totalChats: chats.length
  });

  res.status(200).json({
    ok: true,
    totals: summary.totals,
    lastActivity: summary.lastActivity,
    users: summary.users,
    generatedAt: new Date().toISOString()
  });
};
