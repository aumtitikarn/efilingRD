import fs from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import { getDocumentProxy } from "unpdf";

export type ReceiptData = {
  ref: string;
  payDate: string; // วันชำระเงิน/วันนำส่ง (ตามที่พิมพ์บนใบเสร็จ)
  receiptNo: string; // เลขที่ใบเสร็จรับเงิน
  amount: number | null; // จำนวนเงิน (บาท)
  file: string;
  ok: boolean;
};

/* ------------------------------------------------------------------ */
/* อ่านข้อความจาก PDF แล้วจัดเป็นบรรทัดตามตำแหน่ง                       */
/* ------------------------------------------------------------------ */

export async function pdfLines(file: string): Promise<string[]> {
  const buf = await fs.readFile(file);
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const lines: string[] = [];
  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const rows: { y: number; items: { x: number; s: string }[] }[] = [];
      for (const it of tc.items as { str?: string; transform?: number[] }[]) {
        if (!it.str || !it.str.trim() || !it.transform) continue;
        const x = it.transform[4];
        const y = it.transform[5];
        let row = rows.find((r) => Math.abs(r.y - y) < 3);
        if (!row) {
          row = { y, items: [] };
          rows.push(row);
        }
        row.items.push({ x, s: it.str });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) {
        lines.push(
          r.items
            .sort((a, b) => a.x - b.x)
            .map((i) => i.s)
            .join(" ")
            .replace(/\s+/g, " ")
            .trim(),
        );
      }
    }
  } finally {
    await pdf.cleanup().catch(() => {});
  }
  return lines;
}

/* ------------------------------------------------------------------ */
/* ดึงค่าจากข้อความ                                                    */
/* ------------------------------------------------------------------ */

/**
 * ข้อความไทยจาก PDF มักเพี้ยน: สระอำแตกเป็น ํ+า, คำถูกแยกด้วยช่องว่าง ("ใบเส ร็ จ")
 * และวรรณยุกต์บางตัวหาย ("เลขที ใบเสร็จ") -> ทำความสะอาดก่อน
 */
function cleanLine(s: string): string {
  return s
    .replace(/ํา/g, "ำ") // ํา -> ำ
    .replace(/[\u0000-\u001F-​-‍﻿]/g, "") // glyph วรรณยุกต์แบบ private-use ของฟอนต์ไทย + อักขระล่องหน
    .replace(/([฀-๿])\s+(?=[฀-๿])/g, "$1") // ตัดช่องว่างระหว่างอักษรไทย
    .replace(/\s+/g, " ")
    .trim();
}

const SKIP_CHAR = /[\s่-๋]/; // ช่องว่าง + วรรณยุกต์ (ไม่ใช้ตอนเทียบป้าย)

/** หาตำแหน่งท้ายป้ายในบรรทัด โดยไม่สนช่องว่าง/วรรณยุกต์; คืน index ในบรรทัดเดิม หรือ -1 */
function findLabelEnd(line: string, label: string): number {
  const norm: string[] = [];
  const map: number[] = [];
  for (let i = 0; i < line.length; i++) {
    if (SKIP_CHAR.test(line[i])) continue;
    norm.push(line[i]);
    map.push(i);
  }
  const want = [...label].filter((c) => !SKIP_CHAR.test(c)).join("");
  const pos = norm.join("").indexOf(want);
  return pos < 0 ? -1 : map[pos + want.length - 1] + 1;
}

const TH_MONTHS =
  "ม\\.ค\\.|ก\\.พ\\.|มี\\.ค\\.|เม\\.ย\\.|พ\\.ค\\.|มิ\\.ย\\.|ก\\.ค\\.|ส\\.ค\\.|ก\\.ย\\.|ต\\.ค\\.|พ\\.ย\\.|ธ\\.ค\\.|" +
  "มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม";

const DATE_RE = new RegExp(`\\d{1,2}\\/\\d{1,2}\\/\\d{4}|\\d{1,2}\\s*(?:${TH_MONTHS})\\s*\\d{4}`);
const AMOUNT_RE = /\d{1,3}(?:,\d{3})+\.\d{2}|\d+\.\d{2}/;
const RECEIPT_NO_RE = /[A-Z0-9][A-Z0-9\-\/]{5,}/i;

/** หาค่าที่อยู่หลังป้าย (บรรทัดเดียวกัน หรือ 2 บรรทัดถัดไป) */
function findAfter(rawLines: string[], labels: string[], valueRe: RegExp, reject?: (v: string) => boolean): string {
  const lines = rawLines.map(cleanLine);
  for (const label of labels) {
    for (let i = 0; i < lines.length; i++) {
      const end = findLabelEnd(lines[i], label);
      if (end < 0) continue;
      const candidates = [lines[i].slice(end), lines[i + 1] ?? "", lines[i + 2] ?? ""];
      for (const c of candidates) {
        // ไล่ทุกค่าที่ตรงรูปแบบในบรรทัด (ไม่ใช่แค่ตัวแรก) แล้วข้ามค่าที่ถูก reject
        const g = new RegExp(valueRe.source, valueRe.flags.includes("g") ? valueRe.flags : valueRe.flags + "g");
        for (const m of c.matchAll(g)) {
          const v = m[0].trim();
          if (v && !(reject && reject(v))) return v;
        }
      }
    }
  }
  return "";
}

const MONTH_INDEX: [RegExp, number][] = [
  [/ม\.ค\.|มกราคม/, 1], [/ก\.พ\.|กุมภาพันธ์/, 2], [/มี\.ค\.|มีนาคม/, 3], [/เม\.ย\.|เมษายน/, 4],
  [/พ\.ค\.|พฤษภาคม/, 5], [/มิ\.ย\.|มิถุนายน/, 6], [/ก\.ค\.|กรกฎาคม/, 7], [/ส\.ค\.|สิงหาคม/, 8],
  [/ก\.ย\.|กันยายน/, 9], [/ต\.ค\.|ตุลาคม/, 10], [/พ\.ย\.|พฤศจิกายน/, 11], [/ธ\.ค\.|ธันวาคม/, 12],
];

/** "09/12/2569" หรือ "9 ธันวาคม 2569" -> Date (ค.ศ., UTC เพื่อไม่ให้ Excel เลื่อนวัน) */
export function toDate(text: string): Date | null {
  let d: number, m: number, y: number;
  const num = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (num) {
    [d, m, y] = [Number(num[1]), Number(num[2]), Number(num[3])];
  } else {
    const parts = text.match(/(\d{1,2})\s*(\S+?)\s*(\d{4})/);
    const month = parts && MONTH_INDEX.find(([re]) => re.test(parts[2]));
    if (!parts || !month) return null;
    [d, m, y] = [Number(parts[1]), month[1], Number(parts[3])];
  }
  if (y > 2400) y -= 543; // พ.ศ. -> ค.ศ.
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return new Date(Date.UTC(y, m - 1, d));
}

/** หมายเลขอ้างอิงการยื่นแบบ เช่น P360007114450 (อยู่บรรทัดเดียวกับเลขที่ใบเสร็จ ต้องข้าม) */
const FILING_REF_RE = /^P\d{9,}$/i;

export function parseReceiptLines(lines: string[], ref = "") {
  const payDate = findAfter(lines, ["วันชำระเงิน/วันนำส่ง", "วันชำระเงิน", "วันนำส่ง", "วันที่ชำระ"], DATE_RE);
  const receiptNo = findAfter(
    lines,
    ["เลขที่ใบเสร็จรับเงิน", "เลขที่ใบเสร็จ", "เลขที่ใบรับ"],
    RECEIPT_NO_RE,
    (v) =>
      DATE_RE.test(v) ||
      AMOUNT_RE.test(v) ||
      FILING_REF_RE.test(v) ||
      (!!ref && v.toUpperCase() === ref.toUpperCase()) ||
      /^\d{1,2}\/\d{4}$/.test(v), // เดือน/ปีภาษี
  );
  const amountText = findAfter(lines, ["จำนวนเงิน(บาท)", "จำนวนเงิน", "รวมเงิน", "ยอดชำระ"], AMOUNT_RE);
  const amount = amountText ? Number(amountText.replace(/,/g, "")) : null;
  return { payDate, receiptNo, amount };
}

export async function parseReceipt(file: string, ref: string): Promise<ReceiptData> {
  const lines = await pdfLines(file);
  const { payDate, receiptNo, amount } = parseReceiptLines(lines, ref);
  const ok = !!(payDate && toDate(payDate) && receiptNo && amount !== null);
  if (!ok) {
    // เก็บข้อความที่อ่านได้ไว้ดูว่าทำไมจับค่าไม่ได้
    const dbg = path.join(path.dirname(file), "_debug");
    await fs.mkdir(dbg, { recursive: true });
    await fs.writeFile(path.join(dbg, `${ref}_receipt.txt`), lines.join("\n"), "utf8");
  }
  return { ref, payDate, receiptNo, amount, file: path.basename(file), ok };
}

/* ------------------------------------------------------------------ */
/* ข้อมูลจากตารางหน้าเว็บ (วันที่ปรับปรุงสถานะล่าสุด) เก็บไว้ใน _meta.json */
/* ------------------------------------------------------------------ */

type Meta = Record<string, { statusDate: string }>; // ref -> YYYY-MM-DD (ค.ศ.)

async function readMeta(dir: string): Promise<Meta> {
  try {
    return JSON.parse(await fs.readFile(path.join(dir, "_meta.json"), "utf8")) as Meta;
  } catch {
    return {};
  }
}

export async function saveMeta(dir: string, ref: string, statusDate: string | null) {
  if (!ref || !statusDate) return;
  const meta = await readMeta(dir);
  meta[ref] = { statusDate };
  await fs.writeFile(path.join(dir, "_meta.json"), JSON.stringify(meta, null, 2), "utf8");
}

const isoToDate = (iso: string) => {
  const m = iso.match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
};

/* ------------------------------------------------------------------ */
/* สร้าง Excel จากใบเสร็จทั้งหมดในโฟลเดอร์                               */
/* ------------------------------------------------------------------ */

export async function buildReceiptExcel(dir: string): Promise<{ file: string; rows: ReceiptData[] }> {
  const names = (await fs.readdir(dir)).filter((n) => /_receipt\.pdf$/i.test(n)).sort();
  const meta = await readMeta(dir);
  const folderDate = path.basename(dir).match(/\d{4}-\d{2}-\d{2}$/)?.[0] ?? "";
  const rows: ReceiptData[] = [];
  for (const n of names) {
    const ref = n.replace(/_receipt\.pdf$/i, "");
    try {
      rows.push(await parseReceipt(path.join(dir, n), ref));
    } catch {
      rows.push({ ref, payDate: "", receiptNo: "", amount: null, file: n, ok: false });
    }
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("PP36");
  ws.columns = [
    { header: "ลำดับ", key: "no", width: 8 },
    { header: "หมายเลขอ้างอิง", key: "ref", width: 20 },
    { header: "วันที่ปรับปรุงสถานะล่าสุด", key: "statusDate", width: 26 },
    { header: "วันชำระเงิน/วันนำส่ง", key: "payDate", width: 22 },
    { header: "เลขที่ใบเสร็จรับเงิน", key: "receiptNo", width: 26 },
    { header: "จำนวนเงิน (บาท)", key: "amount", width: 18 },
    { header: "หมายเหตุ", key: "note", width: 30 },
  ];
  rows.forEach((r, i) =>
    ws.addRow({
      no: i + 1,
      ref: r.ref,
      statusDate: isoToDate(meta[r.ref]?.statusDate ?? folderDate),
      // เก็บเป็นค่าวันที่จริงของ Excel (เรียง/กรอง/คำนวณได้) ถ้าแปลงไม่ได้ใส่ข้อความเดิม
      payDate: toDate(r.payDate) ?? (r.payDate || null),
      receiptNo: r.receiptNo,
      amount: r.amount,
      note: r.ok ? "" : "อ่านค่าไม่ครบ — ตรวจสอบจากไฟล์ PDF",
    }),
  );
  const totalRow = ws.addRow({
    receiptNo: "รวม",
    amount: rows.reduce((s, r) => s + (r.amount ?? 0), 0),
  });

  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.alignment = { vertical: "middle", horizontal: "center" };
  header.height = 22;
  header.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F8A4C" } };
  });
  ws.getColumn("amount").numFmt = "#,##0.00";
  // วันที่เป็นค่า Date จริงของ Excel แสดงแบบ วัน/เดือน/ปี ค.ศ.
  for (const key of ["statusDate", "payDate"]) {
    ws.getColumn(key).numFmt = "dd/mm/yyyy";
    ws.getColumn(key).alignment = { horizontal: "center" };
  }
  ws.getColumn("no").alignment = { horizontal: "center" };
  totalRow.font = { bold: true };
  totalRow.getCell("receiptNo").alignment = { horizontal: "right" };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.eachRow((row) =>
    row.eachCell({ includeEmpty: true }, (c) => {
      c.border = {
        top: { style: "thin", color: { argb: "FFD9E2DC" } },
        bottom: { style: "thin", color: { argb: "FFD9E2DC" } },
        left: { style: "thin", color: { argb: "FFD9E2DC" } },
        right: { style: "thin", color: { argb: "FFD9E2DC" } },
      };
    }),
  );
  rows.forEach((r, i) => {
    if (!r.ok) ws.getRow(i + 2).getCell("note").font = { color: { argb: "FFC8372D" } };
  });

  const file = path.join(dir, `${path.basename(dir)}_receipts.xlsx`);
  await wb.xlsx.writeFile(file);
  return { file, rows };
}
