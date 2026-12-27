import { describe, it, expect } from "vitest";
import { dailyRevenue, forecastDaily, addDays } from "./forecast.js";

const series = (start, vals) => vals.map((value, i) => ({ date: addDays(start, i), value }));

describe("dailyRevenue", () => {
  it("يجمع الفواتير المدفوعة فقط ويملأ الأيام الفارغة بصفر", () => {
    const inv = [
      { date: "2026-12-25", total: 10, status: "مدفوعة" },
      { date: "2026-12-25", total: 5, status: "مدفوعة" },
      { date: "2026-12-26", total: 99, status: "ملغاة" },
      { date: "2026-12-27", total: 7, status: "مدفوعة" },
    ];
    expect(dailyRevenue(inv, "2026-12-27", 3)).toEqual([
      { date: "2026-12-25", value: 15 },
      { date: "2026-12-26", value: 0 },
      { date: "2026-12-27", value: 7 },
    ]);
  });
});

describe("forecastDaily", () => {
  it("لا يتنبأ بأقل من أسبوع من البيانات", () => {
    expect(forecastDaily(series("2026-12-01", [1, 2, 3]))).toEqual([]);
  });

  it("لا يتنبأ إن كانت كل الأيام صفراً", () => {
    expect(forecastDaily(series("2026-12-01", Array(14).fill(0)))).toEqual([]);
  });

  it("يعيد عدد الأيام المطلوب بتواريخ متتالية بعد آخر يوم", () => {
    const f = forecastDaily(series("2026-12-01", Array(14).fill(100)), 7);
    expect(f).toHaveLength(7);
    expect(f[0].date).toBe("2026-12-15");
    expect(f[6].date).toBe("2026-12-21");
  });

  it("إيراد ثابت يُتنبأ به كما هو بنطاق ضيق", () => {
    const f = forecastDaily(series("2026-12-01", Array(21).fill(50)));
    f.forEach(d => { expect(d.value).toBeCloseTo(50, 5); expect(d.high - d.low).toBeLessThan(1e-6); });
  });

  it("يلتقط نمط يوم الأسبوع", () => {
    // 2026-12-04 جمعة: يوم الجمعة 300 وباقي الأيام 100
    const vals = Array.from({ length: 28 }, (_, i) => (new Date(Date.UTC(2026, 11, 1 + i)).getUTCDay() === 5 ? 300 : 100));
    const f = forecastDaily(series("2026-12-01", vals));
    const fri = f.find(d => new Date(d.date + "T00:00:00Z").getUTCDay() === 5);
    const other = f.find(d => new Date(d.date + "T00:00:00Z").getUTCDay() === 1);
    expect(fri.value).toBeGreaterThan(other.value * 1.8);
  });

  it("لا يعطي قيماً سالبة مع اتجاه هابط", () => {
    const vals = Array.from({ length: 14 }, (_, i) => Math.max(0, 130 - i * 10));
    forecastDaily(series("2026-12-01", vals)).forEach(d => { expect(d.value).toBeGreaterThanOrEqual(0); expect(d.low).toBeGreaterThanOrEqual(0); });
  });
});
