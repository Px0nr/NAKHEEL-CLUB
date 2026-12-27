// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { hasBiometric, removeBiometric, dismissBiometric, biometricDismissed, biometricSupported, biometricErrorText } from "./biometric.js";

describe("biometric helpers", () => {
  beforeEach(() => localStorage.clear());

  it("لا بصمة مسجّلة افتراضياً، ويمكن إزالتها", () => {
    expect(hasBiometric(1)).toBe(false);
    localStorage.setItem("nk_biometric_v1", JSON.stringify({ 1: { id: "abc", at: "x" } }));
    expect(hasBiometric(1)).toBe(true);
    removeBiometric(1);
    expect(hasBiometric(1)).toBe(false);
  });

  it("يتذكّر اختيار ليس الآن لكل مستخدم على حدة", () => {
    dismissBiometric(2);
    expect(biometricDismissed(2)).toBe(true);
    expect(biometricDismissed(3)).toBe(false);
  });

  it("يعيد false حين لا يدعم المتصفح البصمة", async () => {
    expect(await biometricSupported()).toBe(false);
  });

  it("يترجم أخطاء المتصفح إلى رسائل مفهومة", () => {
    expect(biometricErrorText({ name: "NotAllowedError" })).toMatch(/أُلغيت/);
    expect(biometricErrorText({})).toMatch(/تعذّر/);
  });
});
