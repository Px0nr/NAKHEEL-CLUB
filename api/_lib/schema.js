// تحقق بسيط من مدخلات الأدوات بنفس JSON Schema الذي يُعرض على المساعد (بلا مكتبات).
export class ToolError extends Error {}

const DAY = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
export const S = {
  day: (description) => ({ ...DAY, description }),
  str: (description, max = 200) => ({ type: "string", maxLength: max, description }),
  num: (description, extra = {}) => ({ type: "number", description, ...extra }),
  int: (description, extra = {}) => ({ type: "integer", description, ...extra }),
  oneOf: (values, description) => ({ type: "string", enum: values, description }),
  id: (description) => ({ type: ["string", "number"], description }),
  obj: (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false }),
};

function typeOk(t, v) {
  const types = Array.isArray(t) ? t : [t];
  return types.some(x => (x === "integer" ? Number.isInteger(v) : x === "number" ? typeof v === "number" && Number.isFinite(v) : typeof v === x));
}

/** يعيد نسخة نظيفة من المدخلات أو يرمي ToolError بوصف واضح */
export function validate(schema, input) {
  const a = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const out = {};
  for (const k of schema.required || []) if (a[k] === undefined || a[k] === null || a[k] === "") throw new ToolError(`Invalid arguments: ${k} is required`);
  for (const [k, v] of Object.entries(a)) {
    const p = schema.properties?.[k];
    if (!p) { if (schema.additionalProperties === false) continue; out[k] = v; continue; }
    if (v === undefined || v === null || v === "") continue;
    let val = v;
    // بعض التطبيقات ترسل الأرقام كنصوص
    if ((p.type === "number" || p.type === "integer") && typeof val === "string" && val.trim() !== "" && !isNaN(Number(val))) val = Number(val);
    if (!typeOk(p.type, val)) throw new ToolError(`Invalid arguments: ${k} must be ${[].concat(p.type).join(" or ")}`);
    if (p.enum && !p.enum.includes(val)) throw new ToolError(`Invalid arguments: ${k} must be one of: ${p.enum.join(", ")}`);
    if (p.pattern && !new RegExp(p.pattern).test(val)) throw new ToolError(`Invalid arguments: ${k} has the wrong format`);
    if (p.maxLength && typeof val === "string" && val.length > p.maxLength) throw new ToolError(`Invalid arguments: ${k} is too long`);
    if (p.minimum !== undefined && val < p.minimum) throw new ToolError(`Invalid arguments: ${k} must be at least ${p.minimum}`);
    if (p.maximum !== undefined && val > p.maximum) throw new ToolError(`Invalid arguments: ${k} must be at most ${p.maximum}`);
    out[k] = typeof val === "string" ? val.trim() : val;
  }
  return out;
}
