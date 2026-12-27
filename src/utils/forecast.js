/* =========================================================================
   تنبؤ بسيط بالإيراد اليومي — بلا مكتبات خارجية.
   الفكرة: مزيج من (1) متوسط نفس يوم الأسبوع في التاريخ المتاح، لأن إيراد
   النادي يتكرّر أسبوعياً (الجمعة ليست كالإثنين)، و(2) الاتجاه الخطي العام
   (هل الإيراد يصعد أم ينزل). النطاق (low/high) تقدير لمدى عدم اليقين مبني
   على تشتّت الأيام الماضية حول هذا النموذج — ليس ضماناً، بل دليل تقريبي.
   كل التواريخ بصيغة YYYY-MM-DD بتوقيت UTC لتطابق todayISO() وتواريخ الفواتير.
   ========================================================================= */

const DAY_MS = 86400000;
const toDate = (iso) => new Date(iso + "T00:00:00Z");
const toISO = (d) => d.toISOString().split("T")[0];
export const addDays = (iso, n) => toISO(new Date(toDate(iso).getTime() + n * DAY_MS));

// إيراد كل يوم (الفواتير المدفوعة فقط) لعدد `days` من الأيام تنتهي بـ endISO — الأقدم أولاً
export function dailyRevenue(invoices, endISO, days) {
  const byDate = new Map();
  for (const v of invoices || []) {
    if (v.status !== "مدفوعة" || !v.date) continue;
    byDate.set(v.date, (byDate.get(v.date) || 0) + (Number(v.total) || 0));
  }
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = addDays(endISO, -i);
    out.push({ date, value: byDate.get(date) || 0 });
  }
  return out;
}

// انحدار خطي بأقل المربعات على الفهرس: value ≈ a + b·i
function linearFit(values) {
  const n = values.length;
  const mx = (n - 1) / 2;
  const my = values.reduce((s, v) => s + v, 0) / n;
  let num = 0, den = 0;
  values.forEach((v, i) => { num += (i - mx) * (v - my); den += (i - mx) ** 2; });
  const b = den ? num / den : 0;
  return { a: my - b * mx, b };
}

const MIN_HISTORY = 7;   // أقل من أسبوع لا يكفي لمعرفة نمط الأيام
const W_WEEKDAY = 0.6;   // وزن نمط يوم الأسبوع مقابل الاتجاه العام
const Z80 = 1.28;        // نطاق ثقة تقريبي 80%

/* history: [{date, value}] الأقدم أولاً، متتالية يوماً بيوم.
   يعيد [{date, value, low, high}] للأيام `horizon` التالية لآخر يوم في history،
   أو [] إن كان التاريخ أقصر من أسبوع أو كله أصفار. */
export function forecastDaily(history, horizon = 7) {
  if (!history || history.length < MIN_HISTORY) return [];
  const values = history.map(h => Math.max(0, Number(h.value) || 0));
  if (values.every(v => v === 0)) return [];

  const { a, b } = linearFit(values);
  const weekdaySum = Array(7).fill(0), weekdayCnt = Array(7).fill(0);
  history.forEach((h, i) => { const wd = toDate(h.date).getUTCDay(); weekdaySum[wd] += values[i]; weekdayCnt[wd]++; });
  const overall = values.reduce((s, v) => s + v, 0) / values.length;
  const weekdayAvg = (wd) => (weekdayCnt[wd] ? weekdaySum[wd] / weekdayCnt[wd] : overall);

  const model = (i, wd) => Math.max(0, W_WEEKDAY * weekdayAvg(wd) + (1 - W_WEEKDAY) * (a + b * i));

  // تشتّت الأيام الماضية حول النموذج نفسه → عرض النطاق
  const resid = history.map((h, i) => values[i] - model(i, toDate(h.date).getUTCDay()));
  const sigma = Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / Math.max(1, resid.length - 1));

  const last = history[history.length - 1].date;
  const n = values.length;
  const out = [];
  for (let k = 1; k <= horizon; k++) {
    const date = addDays(last, k);
    const value = model(n - 1 + k, toDate(date).getUTCDay());
    // النطاق يتّسع قليلاً كلما ابتعدنا في المستقبل
    const spread = Z80 * sigma * Math.sqrt(1 + k / n);
    out.push({ date, value, low: Math.max(0, value - spread), high: value + spread });
  }
  return out;
}
