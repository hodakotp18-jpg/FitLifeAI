const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function extractJson(text: string) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("لم يرجع النموذج بيانات JSON صالحة");
  return JSON.parse(cleaned.slice(start, end + 1));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const auth = req.headers.get("Authorization") || "";
    const token = auth.replace(/^Bearer\s+/i, "");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!token || !supabaseUrl || !anonKey) {
      return json({ error: "سجلي الدخول وتحققي من إعدادات Supabase أولًا" }, 401);
    }

    // Verify the signed-in user before using the private Gemini key.
    const userRes = await fetch(`${supabaseUrl.replace(/\/$/, "")}/auth/v1/user`, {
      headers: { "apikey": anonKey, "Authorization": `Bearer ${token}` },
    });
    if (!userRes.ok) return json({ error: "جلسة الدخول غير صالحة. سجلي الدخول مرة أخرى." }, 401);

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) return json({ error: "لم تتم إضافة GEMINI_API_KEY إلى أسرار Supabase" }, 503);

    // The web app sends multipart FormData; JSON is also accepted for direct tests.
    let task = "";
    let prompt = "";
    let image: File | null = null;
    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      task = String(form.get("task") || "");
      prompt = String(form.get("prompt") || "");
      const candidate = form.get("image");
      if (candidate instanceof File) image = candidate;
    } else if (contentType.includes("application/json")) {
      const body = await req.json();
      task = String(body.task || "coach");
      prompt = typeof body.message === "string" ? body.message : String(body.prompt || "");
      if (body.context) prompt += "\n\nبيانات المستخدم:\n" + JSON.stringify(body.context);
    } else {
      return json({ error: "صيغة الطلب غير مدعومة" }, 415);
    }

    if (!["coach", "food", "inbody"].includes(task)) return json({ error: "نوع المهمة غير مدعوم" }, 400);
    if (!prompt.trim() && !image) return json({ error: "اكتبي سؤالك أو اختاري صورة أولًا" }, 400);
    if (image && image.size > 8 * 1024 * 1024) return json({ error: "حجم الصورة أكبر من 8 ميجابايت" }, 413);

    const system = task === "coach"
      ? "أنت FitLife AI، مدرب تغذية ولياقة عربي. أجب بالعربية المصرية الواضحة والعملية. حلل بيانات المستخدم المرسلة فقط، وميّز بين الحقائق والتقديرات. لا تخترع قياسات أو نتائج، ولا تقدم تشخيصًا طبيًا أو حميات قاسية أو تمارين خطرة. اطلب توضيحًا عند نقص البيانات. اجعل التوصيات قابلة للمراجعة والاعتماد من المستخدم."
      : task === "food"
      ? "حلل صورة الطعام بصريًا. أعط تقديرات تقريبية فقط ولا تدعي دقة غير ممكنة. أخرج JSON فقط بمفاتيح name, portion, calories, protein, carbs, fat, confidence, notes. القيم الرقمية أرقام أو null."
      : "اقرأ تقرير InBody من الصورة. لا تخمن أي قيمة غير مقروءة. أخرج JSON فقط بمفاتيح date,fat,muscle,water,visceral,bmr,bmi,weight,height,notes. القيم الرقمية أرقام أو null. لا تعتبر BMI تشخيصًا.";

    const parts: Array<Record<string, unknown>> = [{ text: `${system}\n\nمدخل المستخدم:\n${prompt}` }];
    if (image) {
      const bytes = new Uint8Array(await image.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      parts.push({ inline_data: { mime_type: image.type || "image/jpeg", data: btoa(binary) } });
    }

    const model = "gemini-3.8-flash";
    const geminiRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: task === "coach" ? 0.5 : 0.2,
          maxOutputTokens: 2048,
          ...(task !== "coach" ? { responseMimeType: "application/json" } : {}),
        },
      }),
    });

    const raw = await geminiRes.text();
    let payload: any;
    try { payload = raw ? JSON.parse(raw) : {}; }
    catch { return json({ error: "استجابة Gemini ليست JSON صالحة", details: raw.slice(0, 500) }, 502); }
    if (!geminiRes.ok) return json({ error: payload.error?.message || "فشل الاتصال بـ Gemini" }, geminiRes.status);

    const answer = payload.candidates?.[0]?.content?.parts?.map((part: any) => part.text || "").join("") || "";
    if (!answer) return json({ error: "لم تصل إجابة من Gemini. قد يكون الطلب مرفوضًا أو لم ينتج النموذج محتوى." }, 502);
    if (task === "coach") return json({ result: answer, answer });
    return json({ data: extractJson(answer) });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "حدث خطأ غير متوقع" }, 500);
  }
});
