// ประเภทแบบที่ให้เลือกในหน้าเว็บ + ชื่อภาษาอังกฤษที่ใช้ตั้งชื่อโฟลเดอร์
export const FORM_TYPES: { th: string; en: string }[] = [
  { th: "ภ.พ.30", en: "PP30" },
  { th: "ภ.พ.36", en: "PP36" },
  { th: "ภ.ง.ด.1", en: "PND1" },
  { th: "ภ.ง.ด.1ก", en: "PND1K" },
  { th: "ภ.ง.ด.2", en: "PND2" },
  { th: "ภ.ง.ด.3", en: "PND3" },
  { th: "ภ.ง.ด.53", en: "PND53" },
  { th: "ภ.ง.ด.54", en: "PND54" },
  { th: "ภ.ง.ด.50", en: "PND50" },
  { th: "ภ.ง.ด.51", en: "PND51" },
  { th: "ภ.ง.ด.90", en: "PND90" },
  { th: "ภ.ง.ด.91", en: "PND91" },
  { th: "ภ.ง.ด.94", en: "PND94" },
  { th: "ภ.ธ.40", en: "PT40" },
];

/** ตัดช่องว่าง/ตัวอักษรที่มองไม่เห็นออก เพื่อเทียบชื่อแบบ */
export function normalizeFormType(s: string): string {
  return s.replace(/[\s​ >›]/g, "").trim();
}

/** แปลงชื่อแบบภาษาไทยเป็นภาษาอังกฤษ (ใช้ตั้งชื่อโฟลเดอร์) */
export function toEnglishFormType(th: string): string {
  const n = normalizeFormType(th);
  const known = FORM_TYPES.find((f) => normalizeFormType(f.th) === n);
  if (known) return known.en;
  // แบบที่ไม่อยู่ในรายการ: แปลงแบบทั่วไป
  const out = n
    .replace(/^ภ\.ง\.ด\./, "PND")
    .replace(/^ภ\.พ\./, "PP")
    .replace(/^ภ\.ธ\./, "PT")
    .replace(/^ภ\.อ\./, "PA")
    .replace(/ก/g, "K")
    .replace(/ข/g, "KH")
    .replace(/[^A-Za-z0-9_-]/g, "");
  return out || "FORM";
}
