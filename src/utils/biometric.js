/* =========================================================================
   الدخول بالبصمة (WebAuthn) — بصمة الإصبع أو الوجه المدمجة في الجهاز نفسه:
   Windows Hello، بصمة أندرويد، Touch ID / Face ID.

   كل مستخدم يفعّلها مرة على كل جهاز بعد دخوله برمزه. يُحفظ على الجهاز معرّف
   المفتاح فقط (لا بصمة ولا صورة — البصمة لا تغادر الجهاز أبداً، والمتصفح يعطينا
   فقط تأكيداً بأن صاحب الجهاز تحقّق منها).

   ملاحظة أمنية: النظام يعمل بلا خادم تحقّق، فالتحقق هنا يتم في المتصفح — بنفس
   مستوى رمز الدخول الحالي الذي يُفحص في المتصفح أيضاً. هي وسيلة دخول سريعة
   مريحة على جهاز النادي، لا بديل عن تأمين الجهاز نفسه.
   ========================================================================= */

const KEY = "nk_biometric_v1";        // { [userId]: { id: base64url, at: ISO } }
const DISMISS_KEY = "nk_biometric_skip"; // { [userId]: true } — من اختار "ليس الآن"

const readMap = (k) => { try { return JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch { return {}; } };
const writeMap = (k, m) => { try { localStorage.setItem(k, JSON.stringify(m)); } catch { /* التخزين غير متاح */ } };

const toB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = (s) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
};
const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

// هل يدعم هذا الجهاز بصمة مدمجة؟ (يتطلب HTTPS ومتصفحاً حديثاً)
export async function biometricSupported() {
  try {
    if (typeof window === "undefined" || !window.PublicKeyCredential || !window.isSecureContext) return false;
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch { return false; }
}

export const hasBiometric = (userId) => !!readMap(KEY)[userId];
export const biometricDismissed = (userId) => !!readMap(DISMISS_KEY)[userId];
export const dismissBiometric = (userId) => { const m = readMap(DISMISS_KEY); m[userId] = true; writeMap(DISMISS_KEY, m); };

export function removeBiometric(userId) {
  const m = readMap(KEY); delete m[userId]; writeMap(KEY, m);
}

// تسجيل بصمة الجهاز لهذا المستخدم — يُستدعى من نقرة زر (المتصفح يشترط تفاعل المستخدم)
export async function enrollBiometric(user, clubName = "نادي النخيل") {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32),
      rp: { name: clubName },
      user: { id: new TextEncoder().encode(String(user.id)).slice(0, 64), name: String(user.name || user.id), displayName: String(user.name || user.id) },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
      timeout: 60000,
      attestation: "none",
    },
  });
  if (!cred) throw new Error("لم يكتمل التسجيل");
  const m = readMap(KEY);
  m[user.id] = { id: toB64u(cred.rawId), at: new Date().toISOString() };
  writeMap(KEY, m);
  const d = readMap(DISMISS_KEY); delete d[user.id]; writeMap(DISMISS_KEY, d);
  return true;
}

// التحقق بالبصمة: يعيد true فقط إن أكّد الجهاز التحقق من صاحب البصمة (علَم UV)
export async function verifyBiometric(userId) {
  const rec = readMap(KEY)[userId];
  if (!rec) return false;
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      allowCredentials: [{ type: "public-key", id: fromB64u(rec.id), transports: ["internal"] }],
      userVerification: "required",
      timeout: 60000,
    },
  });
  if (!assertion?.response?.authenticatorData) return false;
  const flags = new Uint8Array(assertion.response.authenticatorData)[32];
  return (flags & 0x04) === 0x04; // UV: تحقّق المستخدم بالبصمة/الوجه/رمز الجهاز
}

// رسالة مفهومة لأخطاء المتصفح الشائعة
export function biometricErrorText(e) {
  const n = e?.name;
  if (n === "NotAllowedError") return "أُلغيت البصمة أو انتهت مهلتها";
  if (n === "InvalidStateError") return "هذه البصمة مسجّلة مسبقاً على هذا الجهاز";
  if (n === "NotSupportedError") return "هذا الجهاز لا يدعم الدخول بالبصمة";
  if (n === "SecurityError") return "البصمة تعمل فقط على الموقع الآمن (https)";
  return "تعذّر استخدام البصمة على هذا الجهاز";
}
