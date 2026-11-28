const KEY="fitlife_ai_v1";
const initial={profile:{name:"",age:"",height:"",weight:"",target:"",goal:"",place:"home"},inbody:[],inventory:[],meals:[],workouts:[],logs:[],foodLogs:[],mealPlan:[],shoppingList:[]};
let data=load();

let deferredInstall=null;
const CLOUD_CFG_KEY="fitlife_supabase_config_v1";
const CLOUD_SESSION_KEY="fitlife_supabase_session_v1";
let cloudSyncTimer=null;
let cloudBusy=false;
function cloudConfig(){try{return JSON.parse(localStorage.getItem(CLOUD_CFG_KEY)||"{}")}catch(_){return {}}}
function cloudSession(){try{return JSON.parse(localStorage.getItem(CLOUD_SESSION_KEY)||"null")}catch(_){return null}}
function cloudConfigured(){const c=cloudConfig();return /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(c.url||"") && typeof c.key==="string" && c.key.length>20}
function cloudHeaders(extra={}){const c=cloudConfig(),s=cloudSession();return {"apikey":c.key,"Authorization":"Bearer "+(s?.access_token||c.key),"Content-Type":"application/json",...extra}}
async function cloudRequest(path,options={}){
 const c=cloudConfig(); if(!cloudConfigured())throw new Error("أكملي رابط Supabase ومفتاح Publishable أولًا");
 const res=await fetch(c.url.replace(/\/$/,"")+path,{...options,headers:{...cloudHeaders(),...(options.headers||{})}});
 const raw=await res.text(); let body={};try{body=raw?JSON.parse(raw):{}}catch(_){body={message:raw}}
 if(!res.ok)throw new Error(body.msg||body.message||body.error_description||"فشل الاتصال بالخادم ("+res.status+")");
 return body;
}
function scheduleCloudSync(){
 if(!cloudSession()||!cloudConfigured())return;
 clearTimeout(cloudSyncTimer);
 cloudSyncTimer=setTimeout(()=>syncCloud(false).catch(e=>{console.warn(e);toast("تعذر مزامنة البيانات: "+e.message)}),1200);
}
async function syncCloud(showToast=true){
 if(cloudBusy)return; const s=cloudSession(); if(!s?.access_token)throw new Error("سجلي الدخول أولًا");
 cloudBusy=true;
 try{
  const payload={user_id:s.user.id,data,updated_at:new Date().toISOString()};
  await cloudRequest("/rest/v1/fitlife_user_data?on_conflict=user_id",{method:"POST",headers:{"Prefer":"resolution=merge-duplicates,return=minimal"},body:JSON.stringify(payload)});
  localStorage.setItem("fitlife_last_cloud_sync",new Date().toISOString());
  if(showToast)toast("تمت مزامنة بياناتك بنجاح");
  const badge=document.getElementById("cloud-sync-state");if(badge)badge.textContent="متزامن الآن";
 }finally{cloudBusy=false}
}
async function restoreCloud(){
 const s=cloudSession();if(!s?.access_token)throw new Error("سجلي الدخول أولًا");
 const rows=await cloudRequest("/rest/v1/fitlife_user_data?select=data&user_id=eq."+encodeURIComponent(s.user.id)+"&limit=1");
 if(rows?.[0]?.data && typeof rows[0].data==="object"){
  const remote=rows[0].data;
  const hasLocal=Object.values(data).some(v=>Array.isArray(v)?v.length>0:(v&&typeof v==="object"?Object.values(v).some(Boolean):false));
  if(hasLocal && !confirm("يوجد بيانات على هذا الجهاز وبيانات سحابية. موافقة = استخدام البيانات السحابية، إلغاء = الاحتفاظ بالمحلية ورفعها.")){
    await syncCloud(false);
  }else{
    data={...structuredClone(initial),...remote};
    for(const k of ["inbody","inventory","meals","workouts","logs","foodLogs","mealPlan","shoppingList"])if(!Array.isArray(data[k]))data[k]=[];
    if(!data.profile||typeof data.profile!=="object")data.profile=structuredClone(initial.profile);
    save();render(document.getElementById("main").dataset.currentPage||"home");
  }
 }else await syncCloud(false);
}
async function cloudAuth(mode){
 const c=cloudConfig();if(!cloudConfigured())throw new Error("أدخلي إعدادات Supabase واحفظيها أولًا");
 const email=document.querySelector("#cloud-auth-form input[name=email]")?.value.trim(),password=document.querySelector("#cloud-auth-form input[name=password]")?.value;
 if(!email||!password)throw new Error("اكتبي البريد الإلكتروني وكلمة المرور");
 let result;
 if(mode==="signup")result=await cloudRequest("/auth/v1/signup",{method:"POST",body:JSON.stringify({email,password})});
 else result=await cloudRequest("/auth/v1/token?grant_type=password",{method:"POST",body:JSON.stringify({email,password})});
 if(result.access_token&&result.user){
  localStorage.setItem(CLOUD_SESSION_KEY,JSON.stringify({access_token:result.access_token,refresh_token:result.refresh_token,expires_at:Date.now()+(result.expires_in||3600)*1000,user:{id:result.user.id,email:result.user.email}}));
  await restoreCloud();toast("تم تسجيل الدخول وربط الحساب");
 }else if(mode==="signup")toast("تم إنشاء الحساب. راجعي بريدك لتأكيده إذا كان تأكيد البريد مفعّلًا، ثم سجلي الدخول.");
 render("settings");
}

async function callFitAI(task, prompt, imageFile=null){
 const s=cloudSession(); if(!s?.access_token)throw new Error("سجلي الدخول إلى حساب FitLife AI أولًا");
 const c=cloudConfig(); if(!cloudConfigured())throw new Error("إعدادات Supabase غير مكتملة");
 const fd=new FormData();fd.append("task",task);fd.append("prompt",prompt||"");
 if(imageFile)fd.append("image",imageFile);
 const res=await fetch(c.url.replace(/\/$/,"")+"/functions/v1/fitlife-ai",{method:"POST",headers:{"Authorization":"Bearer "+s.access_token,"apikey":c.key},body:fd});
 const raw=await res.text();let body={};try{body=raw?JSON.parse(raw):{}}catch(_){body={message:raw}}
 if(!res.ok)throw new Error(body.error||body.message||"تعذر تشغيل المدرب الذكي ("+res.status+")");
 return body;
}
async function runCoachAI(){
 const prompt=document.getElementById("coach-ai-prompt")?.value.trim();if(!prompt)return toast("اكتبي سؤالك للمدرب أولًا");
 const out=document.getElementById("coach-ai-result");out.textContent="جاري إعداد الإجابة…";
 try{const r=await callFitAI("coach",JSON.stringify({question:prompt,profile:data.profile,inbody:data.inbody.slice(-3),foodLogs:data.foodLogs.slice(-7),workouts:data.workouts}),null);out.textContent=r.result||"لم تصل إجابة";data.aiNotes=data.aiNotes||[];data.aiNotes.unshift({date:new Date().toISOString(),task:"coach",text:r.result});save()}
 catch(e){out.textContent=e.message}
}
async function runFoodPhoto(){
 const input=document.getElementById("food-photo"),file=input?.files?.[0];if(!file)return toast("اختاري صورة الوجبة");
 const out=document.getElementById("food-ai-result");out.textContent="جاري تحليل الصورة…";
 try{const r=await callFitAI("food","حللي الطعام الظاهر وقدّري المكونات والكمية والسعرات والماكروز. أعيدي JSON عربيًا بالمفاتيح name, portion, calories, protein, carbs, fat, confidence, notes. لا تجزمي إذا الصورة غير واضحة.",file);const x=r.data||{};
 out.innerHTML=`<b>${esc(x.name||"الوجبة")}</b><p>الكمية: ${esc(x.portion||"غير محددة")}</p><p>السعرات: ${esc(x.calories??"—")} • بروتين: ${esc(x.protein??"—")} جم • كارب: ${esc(x.carbs??"—")} جم • دهون: ${esc(x.fat??"—")} جم</p><p>${esc(x.notes||"تقدير تقريبي؛ راجعي الكميات قبل التسجيل.")}</p><button class="btn primary" onclick='acceptFoodAI(${JSON.stringify(x).replace(/'/g,"&#39;")})'>اعتماد وإضافة للسجل</button>`;
 }catch(e){out.textContent=e.message}
}
function acceptFoodAI(x){data.foodLogs.unshift({name:x.name||"وجبة",calories:x.calories||"",protein:x.protein||"",carbs:x.carbs||"",fat:x.fat||"",date:new Date().toISOString().slice(0,10),source:"ai-estimate"});save();render("food");toast("تم تسجيل التقدير بعد المراجعة")}
async function runInBodyPhoto(){
 const input=document.getElementById("inbody-photo"),file=input?.files?.[0];if(!file)return toast("اختاري صورة تقرير InBody");
 const out=document.getElementById("inbody-ai-result");out.textContent="جاري قراءة التقرير…";
 try{const r=await callFitAI("inbody","اقرئي تقرير InBody من الصورة. استخرجي فقط القيم الظاهرة بوضوح وأعيدي JSON بالمفاتيح date,fat,muscle,water,visceral,bmr,bmi,weight,height,notes. استخدمي null للقيمة غير المقروءة ولا تخمني.",file);const x=r.data||{};
 out.innerHTML=`<pre>${esc(JSON.stringify(x,null,2))}</pre><button class="btn primary" onclick='acceptInBodyAI(${JSON.stringify(x).replace(/'/g,"&#39;")})'>مراجعة القيم وإضافتها</button><p class="muted">راجعي القيم المستخرجة قبل اعتمادها. قد تحدث أخطاء قراءة.</p>`;
 }catch(e){out.textContent=e.message}
}
function acceptInBodyAI(x){if(!confirm("تأكدي أنك راجعتي القيم الظاهرة. إضافة القراءة الآن؟"))return;data.inbody.unshift(Object.fromEntries(["date","fat","muscle","water","visceral","bmr","bmi"].map(k=>[k,x[k]??""])));if(x.weight)data.profile.weight=x.weight;if(x.height)data.profile.height=x.height;save();render("inbody");toast("تم حفظ قراءة InBody بعد المراجعة")}

async function cloudLogout(){localStorage.removeItem(CLOUD_SESSION_KEY);toast("تم تسجيل الخروج. بيانات هذا الجهاز ما زالت محفوظة.");render("settings")}

function load(){
 try {
  const stored=JSON.parse(localStorage.getItem(KEY)||"{}");
  const merged={...structuredClone(initial),...(stored&&typeof stored==="object"?stored:{})};
  for(const k of ["inbody","inventory","meals","workouts","logs","foodLogs","mealPlan","shoppingList"]) if(!Array.isArray(merged[k])) merged[k]=[];
  if(!merged.profile || typeof merged.profile!=="object") merged.profile=structuredClone(initial.profile);
  merged.meals.forEach((m,i)=>{if(!m.id)m.id="legacy_meal_"+i});
  merged.mealPlan.forEach(x=>{if(x.mealId!==undefined && String(x.mealId).match(/^\d+$/)){const m=merged.meals[Number(x.mealId)];if(m)x.mealId=m.id}});
  return merged;
 }catch(e){return structuredClone(initial)}
}
function save(){
 try { localStorage.setItem(KEY,JSON.stringify(data)); scheduleCloudSync(); return true; }
 catch(e) { toast("تعذر حفظ البيانات. مساحة التخزين قد تكون ممتلئة؛ صدّري نسخة احتياطية."); return false; }
}
function esc(s=""){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function toast(s){const t=document.getElementById("toast");t.textContent=s;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2300)}
function pageHead(title,desc,action=""){return `<div class="page-head"><div><h1>${title}</h1><p>${desc}</p></div>${action}</div>`}
function field(label,name,placeholder="",type="text",value=""){return `<div class="field"><label>${label}</label><input name="${name}" type="${type}" placeholder="${placeholder}" value="${esc(value)}"></div>`}
function render(page="home"){
 document.querySelectorAll("[data-page]").forEach(b=>b.classList.toggle("active",b.dataset.page===page));
 const main=document.getElementById("main");
 const views={home,coach,kitchen,meals,workouts,inbody,food,progress,settings};
 main.innerHTML=(views[page]||home)();main.dataset.currentPage=page;
}
function home(){const p=data.profile;return `${pageHead("أهلًا بيكي في FitLife AI","مساحتك لتنظيم التغذية والتمارين والتقدم")}
<div class="grid stats">
<div class="card stat-card accent-pink"><span class="label">وزنك الحالي</span><strong>${p.weight?esc(p.weight)+" كجم":"—"}</strong><small>حدّثي بياناتك من الملف الشخصي</small></div>
<div class="card stat-card accent-mint"><span class="label">الوزن المستهدف</span><strong>${p.target?esc(p.target)+" كجم":"—"}</strong><small>هدفك الشخصي</small></div>
<div class="card stat-card accent-yellow"><span class="label">مكونات المطبخ</span><strong>${data.inventory.length}</strong><small>عنصر مسجل</small></div>
<div class="card stat-card accent-lav"><span class="label">الوجبات المسجلة</span><strong>${data.foodLogs.length}</strong><small>في سجل الطعام</small></div>
</div>
<div class="grid two" style="margin-top:18px">
<section class="card"><h2 class="section-title">ابدئي من هنا</h2><div class="list">
<div class="list-row"><div><b>الملف الشخصي وInBody</b><small>أدخلي بياناتك وقياساتك</small></div><button class="btn soft" onclick="render('inbody')">فتح</button></div>
<div class="list-row"><div><b>مدير المطبخ</b><small>سجلي المكونات المتاحة</small></div><button class="btn mint" onclick="render('kitchen')">فتح</button></div>
<div class="list-row"><div><b>الوجبات والوصفات</b><small>أضيفي وصفاتك وخطوات تحضيرها</small></div><button class="btn soft" onclick="render('meals')">فتح</button></div>
<div class="list-row"><div><b>التمارين</b><small>سجلي برنامجك وفيديوهات الشرح</small></div><button class="btn soft" onclick="render('workouts')">فتح</button></div>
</div></section>
<section class="card"><h2 class="section-title">مركز حالة النظام</h2><div class="notice">الحفظ المحلي والمزامنة السحابية متاحان بعد إعداد الحساب. ميزات AI وتحليل الصور تحتاج خدمة خلفية منفصلة.</div><p class="muted">الإنترنت: <b id="home-net">${navigator.onLine?"متصل":"غير متصل"}</b></p><p class="muted">آخر حفظ: تلقائي عند كل تعديل.</p><button class="btn" onclick="render('settings')">إدارة البيانات والنسخ الاحتياطي</button></section>
</div>`}
function coach(){const p=data.profile;const age=Number(p.age),h=Number(p.height),w=Number(p.weight);const ready=age>15&&h>100&&w>25;const bmr=ready?Math.round(10*w+6.25*h-5*age-161):0;const activity=Number(p.activity||1.375);const tdee=ready?Math.round(bmr*activity):0;const kcal=ready?Math.max(1200,Math.round(tdee-300)):0;const protein=ready?Math.round(w*1.6):0;const fat=ready?Math.round(w*.8):0;const carbs=ready?Math.max(0,Math.round((kcal-protein*4-fat*9)/4)):0;return `${pageHead("المدرب والتخطيط","حسابات إرشادية قابلة للمراجعة وليست تشخيصًا طبيًا")}
<div class="card"><h2 class="section-title">احتياجك اليومي التقديري</h2>${ready?`<div class="grid stats"><div class="card stat-card accent-pink"><span class="label">معدل الحرق الأساسي</span><strong>${bmr}</strong><small>سعرة / يوم</small></div><div class="card stat-card accent-mint"><span class="label">الاحتياج مع النشاط</span><strong>${tdee}</strong><small>سعرة / يوم تقريبًا</small></div><div class="card stat-card accent-yellow"><span class="label">هدف مبدئي معتدل</span><strong>${kcal}</strong><small>سعرة / يوم</small></div></div><div class="grid two" style="margin-top:12px"><div class="card"><b>توزيع الماكروز المقترح</b><p>بروتين: ${protein} جم</p><p>كربوهيدرات: ${carbs} جم</p><p>دهون: ${fat} جم</p></div><div class="card"><b>طريقة الحساب</b><p class="muted">معادلة Mifflin-St Jeor للنساء مع معامل نشاط ${activity}. تقدير أولي يحتاج مراجعة حسب تغير الوزن والأداء والجوع والحالة الصحية.</p></div></div>`:`<div class="notice">أكملي العمر والطول والوزن في قسم الملف الشخصي أولًا حتى نحسب تقديرًا مبدئيًا.</div>`}<p class="muted">لا يُستخدم هذا التقدير للحمل أو الرضاعة أو لمن هم دون 18 عامًا أو عند وجود حالة طبية/تاريخ اضطراب أكل. لا يُعد بديلًا عن اختصاصي تغذية.</p><button class="btn soft" onclick="render('inbody')">تحديث بياناتي</button></div>
<div class="card" style="margin-top:16px"><h2 class="section-title">خطة التمرين الأسبوعية</h2><div class="list"><div class="list-row"><b>اليوم 1 — الجزء السفلي والأرداف</b><span class="tag">مقاومة</span></div><div class="list-row"><b>اليوم 2 — الظهر والكتف والذراع</b><span class="tag">مقاومة</span></div><div class="list-row"><b>اليوم 3 — الجزء السفلي</b><span class="tag">مقاومة</span></div><div class="list-row"><b>اليوم 4 — حركة خفيفة ومرونة</b><span class="tag">استشفاء نشط</span></div><div class="list-row"><b>اليوم 5 — الجزء العلوي والبطن</b><span class="tag">مقاومة</span></div><div class="list-row"><b>اليوم 6 — الجسم كامل</b><span class="tag">مقاومة</span></div><div class="list-row"><b>اليوم 7 — راحة</b><span class="tag">استشفاء</span></div></div><p class="muted">اختاري التمارين المناسبة من مكتبة التمارين، وقللي الحجم أو خذي راحة إضافية عند الألم أو الإجهاد.</p><button class="btn primary" onclick="render('workouts')">إدارة التمارين</button></div>
<div class="card" style="margin-top:16px"><h2 class="section-title">مخطط الوجبات من وصفاتك</h2><p class="muted">اختاري وصفات محفوظة لتكوين جدول يومك. هذه أداة تنظيم محلية وليست توليدًا بالذكاء الاصطناعي.</p><form id="meal-plan-form"><div class="form-grid"><div class="field"><label>الوجبة</label><select name="slot"><option>الإفطار</option><option>الغداء</option><option>العشاء</option><option>وجبة خفيفة</option></select></div><div class="field"><label>الوصفة</label><select name="mealId">${data.meals.map((m,i)=>`<option value="${esc(m.id||i)}">${esc(m.name)}</option>`).join("")}</select></div></div><div class="form-actions"><button class="btn primary" ${data.meals.length?"":"disabled"}>إضافة للخطة اليومية</button></div></form>${data.mealPlan.length?`<div class="list" style="margin-top:12px">${data.mealPlan.map((x,i)=>`<div class="list-row"><div><b>${esc(x.slot)}</b><small>${esc(data.meals.find(m=>m.id===x.mealId)?.name||x.mealName||"وصفة")}</small></div><button class="small-btn danger" onclick="removePlanItem(${i})">حذف</button></div>`).join("")}</div><p><b>إجمالي السعرات المسجلة: ${data.mealPlan.reduce((a,x)=>a+Number(data.meals.find(m=>m.id===x.mealId)?.calories||0),0)} سعرة</b></p><button class="btn soft" onclick="render('kitchen')">مراجعة النواقص في المطبخ</button>`:`<div class="empty">احفظي وصفة واحدة على الأقل ثم أضيفيها للخطة.</div>`}</div>
<div class="card" style="margin-top:16px"><h2 class="section-title">اسألي المدرب الذكي</h2><p class="muted">اسأليه عن خطتك أو وجباتك أو تمارينك. يعتمد على بياناتك المسجلة ويقدم إرشادًا عامًا لا تشخيصًا طبيًا.</p><textarea id="coach-ai-prompt" rows="3" placeholder="مثال: اقترح لي خطة يوم غذائي من وصفاتي ومخزون المطبخ"></textarea><div class="form-actions"><button class="btn primary" onclick="runCoachAI()">اسألي المدرب</button></div><div id="coach-ai-result" class="notice" style="white-space:pre-wrap;margin-top:12px">إجابة المدرب ستظهر هنا.</div></div>`}
function ingredientLines(recipe){return (recipe.ingredients||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean)}
function recipePantryMatch(recipe){const names=data.inventory.map(x=>(x.name||"").trim().toLowerCase());const lines=ingredientLines(recipe);if(!lines.length)return {matched:0,total:0,missing:[]};const matched=lines.filter(line=>names.some(n=>n&&line.toLowerCase().includes(n)||n&&n.includes(line.toLowerCase())));return {matched:matched.length,total:lines.length,missing:lines.filter(line=>!names.some(n=>n&&line.toLowerCase().includes(n)||n&&n.includes(line.toLowerCase())))}}
function buildShoppingList(){const selected=data.mealPlan.map(x=>data.meals.find(m=>m.id===x.mealId)).filter(Boolean);const missing=[];selected.forEach(m=>recipePantryMatch(m).missing.forEach(x=>{if(!missing.includes(x))missing.push(x)}));data.shoppingList=missing.map(name=>({name,checked:false}));save();render("kitchen");toast("تم تحديث قائمة المشتريات")}
function kitchen(){const suggestions=data.meals.map((m,i)=>({m,i,match:recipePantryMatch(m)})).sort((a,b)=>(b.match.total?b.match.matched/b.match.total:0)-(a.match.total?a.match.matched/a.match.total:0));return `${pageHead("مدير المطبخ","المخزون والوصفات المتاحة وقائمة المشتريات")}
<div class="card"><h2 class="section-title">إضافة مكوّن للمطبخ</h2><form id="inventory-form"><div class="form-grid">${field("اسم المكوّن","name","مثال: أرز")}${field("الكمية","qty","مثال: 1") }<div class="field"><label>وحدة القياس</label><select name="unit"><option>كجم</option><option>جرام</option><option>لتر</option><option>مل</option><option>عبوة</option><option>قطعة</option></select></div>${field("تاريخ الصلاحية (اختياري)","expiry","","date")}</div><div class="form-actions"><button class="btn primary">إضافة للمطبخ</button></div></form></div>
<div class="card" style="margin-top:16px"><h2 class="section-title">مخزون المطبخ (${data.inventory.length})</h2>${data.inventory.length?`<div class="list">${data.inventory.map((x,i)=>`<div class="list-row"><div><b>${esc(x.name)}</b><small>${esc(x.qty)} ${esc(x.unit)} ${x.expiry?" • صلاحية: "+esc(x.expiry):""}</small></div><button class="small-btn danger" onclick="removeItem('inventory',${i})">حذف</button></div>`).join("")}</div>`:`<div class="empty">لسه مفيش مكونات مسجلة. أضيفي الموجود عندك.</div>`}</div>
<div class="card" style="margin-top:16px"><h2 class="section-title">وصفات يمكن تنفيذها بالموجود</h2>${suggestions.length?`<div class="list">${suggestions.map(({m,match})=>`<div class="list-row"><div><b>${esc(m.name)}</b><small>متوفر ${match.matched} من ${match.total} مكونات ${match.missing.length?" • ناقص: "+esc(match.missing.join("، ")):" • كل المكونات مسجلة"}</small></div><span class="tag">${match.total?Math.round(match.matched/match.total*100):0}%</span></div>`).join("")}</div>`:`<div class="empty">أضيفي وصفات في قسم الوجبات ليقارنها التطبيق بالمخزون.</div>`}</div>
<div class="card" style="margin-top:16px"><h2 class="section-title">قائمة المشتريات</h2><p class="muted">تُجمع المكونات الناقصة من الوصفات المختارة في خطة الوجبات.</p><button class="btn primary" onclick="buildShoppingList()">تحديث قائمة المشتريات</button>${data.shoppingList.length?`<div class="list" style="margin-top:12px">${data.shoppingList.map((x,i)=>`<label class="list-row"><span>${esc(x.name)}</span><input type="checkbox" ${x.checked?"checked":""} onchange="toggleShopping(${i},this.checked)"></label>`).join("")}</div>`:`<div class="empty">قائمة المشتريات فارغة حاليًا.</div>`}</div>`}
function toggleShopping(i,checked){if(data.shoppingList[i]){data.shoppingList[i].checked=checked;save()}}
function meals(){return `${pageHead("وجباتي والوصفات","الوصفة تشمل المكونات والكميات وخطوات التحضير ورابط الفيديو")}
<div class="card"><h2 class="section-title">إضافة وصفة</h2><form id="meal-form"><div class="form-grid">${field("اسم الوجبة","name","مثال: دجاج مشوي بالأرز")}${field("السعرات (اختياري)","calories","مثال: 450","number")}${field("البروتين بالجرام","protein","مثال: 35","number")}${field("الكربوهيدرات بالجرام","carbs","مثال: 50","number")}${field("الدهون بالجرام","fat","مثال: 12","number")}${field("وقت التحضير","time","مثال: 25 دقيقة")}${field("رابط فيديو التحضير (اختياري)","video","رابط فيديو")}</div><div class="field" style="margin-top:12px"><label>المكونات والكميات (كل مكوّن في سطر)</label><textarea name="ingredients" rows="3" placeholder="150 جرام صدور دجاج&#10;100 جرام أرز"></textarea></div><div class="field" style="margin-top:12px"><label>خطوات التحضير (كل خطوة في سطر)</label><textarea name="steps" rows="4" placeholder="1- اغسلي الأرز..."></textarea></div><div class="form-actions"><button class="btn primary">حفظ الوصفة</button></div></form></div>
<div class="grid two" style="margin-top:16px">${data.meals.length?data.meals.map((m,i)=>`<article class="card"><h3 class="section-title">${esc(m.name)}</h3><p class="muted">${m.calories?esc(m.calories)+" سعرة • ":""}${m.time?esc(m.time):""}</p><p><span class="tag">بروتين ${esc(m.protein||"—")}g</span> <span class="tag">كارب ${esc(m.carbs||"—")}g</span> <span class="tag">دهون ${esc(m.fat||"—")}g</span></p><b>المكونات</b><p>${esc(m.ingredients||"—").replace(/\n/g,"<br>")}</p><b>طريقة التحضير</b><ol class="recipe-steps">${(m.steps||"").split("\n").filter(Boolean).map(s=>`<li>${esc(s)}</li>`).join("")||"<li>لم تُضف خطوات بعد.</li>"}</ol>${m.video?`<div class="video-box"><a href="${esc(m.video)}" target="_blank" rel="noopener">مشاهدة فيديو التحضير ↗</a><p class="muted">الفيديو الخارجي يحتاج إنترنت ما لم يتم تنزيله قانونيًا وإضافته للمكتبة.</p></div>`:""}<button class="small-btn danger" onclick="removeItem('meals',${i})">حذف الوصفة</button></article>`).join(""):`<div class="empty">لم تُسجل وصفات بعد.</div>`}</div>`}
function workouts(){return `${pageHead("التمارين والفيديوهات","سجلي التمارين المنزلية وتمارين الجيم مع شرحها")}
<div class="card"><h2 class="section-title">إضافة تمرين</h2><form id="workout-form"><div class="form-grid">${field("اسم التمرين","name","مثال: Glute Bridge")}<div class="field"><label>مكان التمرين</label><select name="place"><option value="home">المنزل</option><option value="gym">الجيم</option></select></div>${field("العضلات المستهدفة","muscles","مثال: الأرداف")}${field("الجولات","sets","3","number")}${field("التكرارات أو المدة","reps","12","text")}${field("الراحة بين الجولات","rest","60 ثانية")}${field("رابط فيديو الشرح","video","رابط فيديو")}</div><div class="field" style="margin-top:12px"><label>ملاحظات الأداء والأخطاء الشائعة</label><textarea name="notes" rows="3"></textarea></div><div class="form-actions"><button class="btn primary">حفظ التمرين</button></div></form></div>
<div class="grid two" style="margin-top:16px">${data.workouts.length?data.workouts.map((w,i)=>`<article class="card"><h3 class="section-title">${esc(w.name)}</h3><span class="tag">${w.place==="home"?"المنزل":"الجيم"}</span><p class="muted">${esc(w.muscles||"")} • ${esc(w.sets||"")} جولات × ${esc(w.reps||"")} • راحة ${esc(w.rest||"—")}</p><p>${esc(w.notes||"")}</p>${w.video?`<div class="video-box"><a href="${esc(w.video)}" target="_blank" rel="noopener">مشاهدة فيديو التمرين ↗</a></div>`:""}<button class="small-btn danger" onclick="removeItem('workouts',${i})">حذف</button></article>`).join(""):`<div class="empty">لم تُسجل تمارين بعد. أضيفي التمارين وروابط فيديوهاتها.</div>`}</div>
<div class="notice">أدوات المنزل المعتمدة في تصميم الخطط: مات، أحزمة مقاومة، أنابيب بمقابض وملحقات، منصة إيروبكس قابلة للتعديل، وكرة ثبات. لا تتطلب تمارين المنزل دمبلز.</div>`}
function inbody(){const p=data.profile;return `${pageHead("الملف الشخصي وInBody","بياناتك وتقارير قياسات الجسم")}
<div class="grid two"><section class="card"><h2 class="section-title">بياناتك الشخصية</h2><form id="profile-form"><div class="form-grid">${field("الاسم","name","اسمك", "text",p.name)}${field("العمر","age","العمر","number",p.age)}${field("الطول (سم)","height","الطول","number",p.height)}${field("الوزن الحالي (كجم)","weight","الوزن","number",p.weight)}${field("الوزن المستهدف (كجم)","target","الهدف","number",p.target)}<div class="field"><label>الهدف</label><select name="goal"><option value="">اختاري</option><option ${p.goal==="تنسيق وشد الجسم"?"selected":""}>تنسيق وشد الجسم</option><option ${p.goal==="زيادة العضلات"?"selected":""}>زيادة العضلات</option><option ${p.goal==="تقليل الدهون"?"selected":""}>تقليل الدهون</option><option ${p.goal==="تحسين اللياقة"?"selected":""}>تحسين اللياقة</option></select></div><div class="field"><label>مستوى النشاط اليومي</label><select name="activity"><option value="1.2" ${p.activity==="1.2"?"selected":""}>قليل جدًا</option><option value="1.375" ${!p.activity||p.activity==="1.375"?"selected":""}>خفيف</option><option value="1.55" ${p.activity==="1.55"?"selected":""}>متوسط</option><option value="1.725" ${p.activity==="1.725"?"selected":""}>مرتفع</option><option value="1.9" ${p.activity==="1.9"?"selected":""}>مرتفع جدًا</option></select></div><div class="field"><label>مكان التمرين الأساسي</label><select name="place"><option value="home" ${p.place==="home"?"selected":""}>المنزل</option><option value="gym" ${p.place==="gym"?"selected":""}>الجيم</option><option value="both" ${p.place==="both"?"selected":""}>الاثنان</option></select></div></div><div class="form-actions"><button class="btn primary">حفظ البيانات</button></div></form></section>
<section class="card"><h2 class="section-title">قراءة تقرير InBody من صورة</h2><p class="muted">ارفعي صورة واضحة للتقرير، ثم راجعي القيم المستخرجة قبل الحفظ.</p><input id="inbody-photo" type="file" accept="image/*" capture="environment"><div class="form-actions"><button type="button" class="btn primary" onclick="runInBodyPhoto()">استخراج القيم من الصورة</button></div><div id="inbody-ai-result" class="notice" style="margin-top:12px">نتيجة القراءة ستظهر هنا.</div><hr><h2 class="section-title">إضافة قراءة يدويًا</h2><form id="inbody-form"><div class="form-grid">${field("تاريخ القياس","date","","date")}${field("نسبة الدهون %","fat","%","number")}${field("كتلة العضلات الهيكلية كجم","muscle","كجم","number")}${field("مياه الجسم %","water","%","number")}${field("الدهون الحشوية","visceral","الرقم","number")}${field("معدل الحرق BMR","bmr","سعرة","number")}${field("BMI","bmi","BMI","number")}</div><div class="form-actions"><button class="btn primary">حفظ القراءة</button></div></form><div class="notice">هذه الحقول إدخال يدوي في هذه النسخة. قراءة الصور واستخراج البيانات آليًا لم تُنفذ بعد.</div></section></div>
<section class="card" style="margin-top:16px"><h2 class="section-title">سجل InBody</h2>${data.inbody.length?`<div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>دهون %</th><th>عضلات كجم</th><th>مياه %</th><th>دهون حشوية</th><th>BMR</th><th>BMI</th></tr></thead><tbody>${data.inbody.map(x=>`<tr>${["date","fat","muscle","water","visceral","bmr","bmi"].map(k=>`<td>${esc(x[k]||"—")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`:`<div class="empty">لا توجد قراءات محفوظة بعد.</div>`}</section>`}
function food(){return `${pageHead("تحليل الطعام بالصور","تسجيل الوجبة ومراجعة قيمها الغذائية")}
<div class="card"><h2 class="section-title">تحليل صورة الوجبة</h2><p class="muted">التقدير آلي وتقريبي ويجب مراجعته قبل التسجيل.</p><input id="food-photo" type="file" accept="image/*" capture="environment"><div class="form-actions"><button type="button" class="btn primary" onclick="runFoodPhoto()">تحليل الصورة</button></div><div id="food-ai-result" class="notice" style="margin-top:12px">نتيجة التحليل ستظهر هنا.</div></div>
<div class="card" style="margin-top:16px"><form id="food-form"><div class="form-grid">${field("اسم الطعام","name","مثال: وجبة غداء")}${field("السعرات المقدرة","calories","سعرة","number")}${field("البروتين جرام","protein","جرام","number")}${field("الكربوهيدرات جرام","carbs","جرام","number")}${field("الدهون جرام","fat","جرام","number")}</div><div class="form-actions"><button class="btn primary">تسجيل الطعام يدويًا</button></div></form></div>
<div class="card" style="margin-top:16px"><h2 class="section-title">سجل الطعام</h2>${data.foodLogs.length?`<div class="list">${data.foodLogs.map((x,i)=>`<div class="list-row"><div><b>${esc(x.name)}</b><small>${esc(x.calories||"—")} سعرة • بروتين ${esc(x.protein||"—")}g • ${esc(x.date)}</small></div><button class="small-btn danger" onclick="removeItem('foodLogs',${i})">حذف</button></div>`).join("")}</div>`:`<div class="empty">لم يتم تسجيل وجبات.</div>`}</div>`}
function progress(){return `${pageHead("تقدمي","سجل قياساتك ووجباتك وتمارينك")}
<div class="grid stats"><div class="card stat-card accent-pink"><span class="label">قراءات InBody</span><strong>${data.inbody.length}</strong></div><div class="card stat-card accent-mint"><span class="label">التمارين المسجلة</span><strong>${data.workouts.length}</strong></div><div class="card stat-card accent-yellow"><span class="label">الوصفات</span><strong>${data.meals.length}</strong></div><div class="card stat-card accent-lav"><span class="label">سجل الطعام</span><strong>${data.foodLogs.length}</strong></div></div>
<div class="card" style="margin-top:16px"><h2 class="section-title">سجل المتابعة اليومي</h2><form id="log-form"><div class="form-grid">${field("التاريخ","date","","date")}${field("الوزن (كجم)","weight","الوزن","number")}${field("المياه (لتر)","water","مثال: 2","number")}${field("النوم (ساعة)","sleep","مثال: 7","number")}${field("النشاط أو الملاحظات","notes","كيف كان يومك؟")}</div><div class="form-actions"><button class="btn primary">حفظ المتابعة</button></div></form></div>
<div class="card" style="margin-top:16px"><h2 class="section-title">السجل</h2>${data.logs.length?`<div class="list">${data.logs.map(x=>`<div class="list-row"><div><b>${esc(x.date)} • ${esc(x.weight||"—")} كجم</b><small>مياه ${esc(x.water||"—")} لتر • نوم ${esc(x.sleep||"—")} ساعة • ${esc(x.notes||"")}</small></div></div>`).join("")}</div>`:`<div class="empty">ابدئي بتسجيل أول متابعة.</div>`}</div>`}
function settings(){
 const cfg=cloudConfig(),session=cloudSession(),configured=cloudConfigured();
 return `${pageHead("الإعدادات والبيانات","إدارة النسخ الاحتياطي والمزامنة السحابية")}
 <div class="card"><h2 class="section-title">المزامنة السحابية عبر Supabase</h2>
 <div class="notice">أدخلي رابط المشروع ومفتاح Publishable فقط. لا تضعي Secret أو service_role هنا. يلزم تنفيذ ملف SQL المرفق مرة واحدة في Supabase قبل المزامنة.</div>
 <form id="cloud-config-form"><div class="form-grid">
 ${field("Project URL","supabase-url","https://xxxxx.supabase.co","url",cfg.url||"")}
 ${field("Publishable key","supabase-key","sb_publishable_...","password",cfg.key||"")}
 </div><div class="form-actions"><button class="btn primary">حفظ إعدادات الاتصال</button></div></form>
 <div class="divider"></div>
 <h3>حساب FitLife AI</h3>
 ${session?`<p>الحساب: <b>${esc(session.user?.email||"مسجل")}</b></p><p class="muted">حالة المزامنة: <b id="cloud-sync-state">${localStorage.getItem("fitlife_last_cloud_sync")?"آخر مزامنة "+esc(new Date(localStorage.getItem("fitlife_last_cloud_sync")).toLocaleString("ar-EG")):"لم تتم مزامنة بعد"}</b></p>
 <div class="form-actions"><button class="btn primary" type="button" onclick="syncCloud(true).catch(e=>toast(e.message))">مزامنة الآن</button><button class="btn soft" type="button" onclick="restoreCloud().catch(e=>toast(e.message))">استعادة من السحابة</button><button class="btn danger" type="button" onclick="cloudLogout()">تسجيل الخروج</button></div>`:
 `<form id="cloud-auth-form"><div class="form-grid">${field("البريد الإلكتروني","email","name@example.com","email")}${field("كلمة المرور","password","8 أحرف على الأقل","password")}</div><div class="form-actions"><button class="btn primary" type="button" onclick="cloudAuth('login').catch(e=>toast(e.message))">تسجيل الدخول</button><button class="btn soft" type="button" onclick="cloudAuth('signup').catch(e=>toast(e.message))">إنشاء حساب</button></div></form>`}
 <p class="muted">إعداد الاتصال: ${configured?"تم حفظ الرابط والمفتاح":"لم يتم الإعداد بعد"}. عند أول تسجيل دخول، سيُطلب منك اختيار البيانات المحلية أو السحابية إذا كان كلاهما موجودًا.</p></div>
 <div class="card" style="margin-top:16px"><h2 class="section-title">النسخ الاحتياطي المحلي</h2><p class="muted">احتفظي بنسخة JSON قبل تغيير الجهاز أو المتصفح. البيانات المحلية تظل موجودة حتى بعد تسجيل الخروج.</p><div class="form-actions"><button class="btn primary" onclick="exportData()">تصدير نسخة احتياطية</button><label class="btn soft" for="import-file">استيراد نسخة</label><input id="import-file" type="file" accept="application/json" hidden></div><button class="btn danger" onclick="clearData()">مسح كل البيانات المحلية</button></div>
 <div class="card" style="margin-top:16px"><h2 class="section-title">حالة الميزات الحالية</h2><div class="list">${[["واجهة عربية متجاوبة","موجودة"],["حفظ محلي ونسخ احتياطي","موجود"],["تسجيل حساب ومزامنة Supabase","يتطلب إعداد الرابط والمفتاح وتشغيل SQL"],["الحسابات الغذائية التقديرية","محلية"],["مدير المطبخ والوصفات","أساسي"],["مساعد المدرب الذكي","يحتاج نشر Edge Function وإضافة Gemini API key"],["تحليل الطعام من الصور","يحتاج نشر Edge Function وإضافة Gemini API key"],["استخراج InBody من الصور","يحتاج نشر Edge Function وإضافة Gemini API key"],["مكتبة فيديوهات دون إنترنت","تتطلب ملفات فيديو مرخصة"]].map(x=>`<div class="list-row"><b>${x[0]}</b><span class="tag">${x[1]}</span></div>`).join("")}</div></div>`;
}
function removeItem(key,i){if(!confirm("متأكدة من الحذف؟"))return;if(!Array.isArray(data[key])||i<0||i>=data[key].length)return;data[key].splice(i,1);save();render(document.getElementById("main").dataset.currentPage||"home");toast("تم الحذف")}
function exportData(){const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json"});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="FitLifeAI-backup.json";a.click();URL.revokeObjectURL(a.href);toast("تم تجهيز النسخة الاحتياطية")}
function clearData(){if(!confirm("سيتم حذف كل بيانات FitLife AI من هذا المتصفح. هل صدّرت نسخة احتياطية؟"))return;data=structuredClone(initial);save();render("settings");toast("تم مسح البيانات")}
// Mobile: explicitly focus form controls during the user's direct touch/pointer gesture.
document.addEventListener("pointerdown",e=>{
 const field=e.target.closest("input:not([type=hidden]), textarea, select");
 if(!field || field.disabled || field.readOnly) return;
 try { field.focus({preventScroll:true}); } catch (_) { field.focus(); }
},true);
// Fallback for older mobile browsers without Pointer Events.
document.addEventListener("touchend",e=>{
 const field=e.target.closest && e.target.closest("input:not([type=hidden]), textarea, select");
 if(!field || field.disabled || field.readOnly) return;
 try { field.focus({preventScroll:true}); } catch (_) { field.focus(); }
},{capture:true,passive:true});

document.addEventListener("click",e=>{const b=e.target.closest("#nav [data-page], #mobile-nav [data-page]");if(b)render(b.dataset.page)});
document.addEventListener("submit",e=>{e.preventDefault();const f=e.target;const v=Object.fromEntries(new FormData(f).entries());
 if(f.id==="cloud-config-form"){
  const url=(v["supabase-url"]||"").trim().replace(/\/$/,""),key=(v["supabase-key"]||"").trim();
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)||key.length<20)return toast("راجعي رابط Supabase ومفتاح Publishable");
  localStorage.setItem(CLOUD_CFG_KEY,JSON.stringify({url,key}));toast("تم حفظ إعدادات Supabase");render("settings");return;
 }
 if(f.id==="profile-form"){data.profile={...data.profile,...v};toast("تم حفظ الملف الشخصي")}
 if(f.id==="inventory-form"){if(!v.name.trim())return toast("اكتبي اسم المكوّن");data.inventory.push(v);toast("تمت إضافة المكوّن")}
 if(f.id==="meal-form"){if(!v.name.trim())return toast("اكتبي اسم الوجبة");data.meals.push({...v,id:"meal_"+Date.now()});toast("تم حفظ الوصفة")}
 if(f.id==="meal-plan-form"){const chosen=data.meals.find(m=>(m.id||"")===v.mealId)||data.meals[Number(v.mealId)];if(!chosen)return toast("اختاري وصفة أولًا");data.mealPlan.push({slot:v.slot,mealId:chosen.id||String(data.meals.indexOf(chosen)),mealName:chosen.name});toast("تمت إضافة الوجبة للخطة")}
 if(f.id==="workout-form"){if(!v.name.trim())return toast("اكتبي اسم التمرين");data.workouts.push(v);toast("تم حفظ التمرين")}
 if(f.id==="inbody-form"){data.inbody.push(v);toast("تم حفظ قراءة InBody")}
 if(f.id==="food-form"){data.foodLogs.push({...v,date:new Date().toLocaleDateString("ar-EG")});toast("تم تسجيل الطعام")}
 if(f.id==="log-form"){data.logs.push(v);toast("تم حفظ المتابعة")}
 save();const p=document.getElementById("main").dataset.currentPage;render(p);
});
document.addEventListener("change",e=>{if(e.target.id==="import-file"){const file=e.target.files[0];if(!file)return;const r=new FileReader();r.onload=()=>{try{const x=JSON.parse(r.result);if(!x||typeof x!=="object"||Array.isArray(x))throw new Error("invalid backup");data={...structuredClone(initial),...x};for(const k of ["inbody","inventory","meals","workouts","logs","foodLogs","mealPlan","shoppingList"])if(!Array.isArray(data[k]))data[k]=[];if(!data.profile||typeof data.profile!=="object")data.profile=structuredClone(initial.profile);if(!save())throw new Error("save failed");render("settings");toast("تم استيراد البيانات")}catch(err){toast("ملف النسخة غير صالح")}};r.readAsText(file)}});
document.getElementById("theme-btn").addEventListener("click",()=>{document.body.classList.toggle("dark");localStorage.setItem("fitlife_dark",document.body.classList.contains("dark"))});
if(localStorage.getItem("fitlife_dark")==="true")document.body.classList.add("dark");
function network(){const el=document.getElementById("net-status");el.textContent=navigator.onLine?"● متصل":"● دون إنترنت";el.classList.toggle("off",!navigator.onLine)}
window.addEventListener("online",network);window.addEventListener("offline",network);network();
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();deferredInstall=e;const b=document.getElementById("install-btn");b.hidden=false;b.onclick=async()=>{deferredInstall.prompt();await deferredInstall.userChoice;deferredInstall=null;b.hidden=true}});
if("serviceWorker" in navigator && location.protocol.startsWith("http"))navigator.serviceWorker.register("./sw.js").catch(()=>{});
render("home");

window.syncCloud=syncCloud;window.restoreCloud=restoreCloud;window.cloudLogout=cloudLogout;window.cloudAuth=cloudAuth;window.buildShoppingList=buildShoppingList;window.toggleShopping=toggleShopping;window.removePlanItem=(i)=>{data.mealPlan.splice(i,1);save();render("coach")};

window.runCoachAI=runCoachAI;window.runFoodPhoto=runFoodPhoto;window.runInBodyPhoto=runInBodyPhoto;window.acceptFoodAI=acceptFoodAI;window.acceptInBodyAI=acceptInBodyAI;
