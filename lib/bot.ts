import { chromium, type BrowserContext, type Download, type Locator, type Page } from "playwright";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { normalizeFormType, toEnglishFormType } from "./formTypes";
import { buildReceiptExcel, saveMeta } from "./receipt";

/** ประเภทแบบที่ต้องสร้าง Excel สรุปใบเสร็จ */
const EXCEL_FORM_TYPES = new Set(["PP36"]);

/** รันบน cloud/serverless (Vercel, Netlify, AWS Lambda) — บอทใช้งานไม่ได้ ต้องรันบนเครื่องตัวเอง */
export const IS_CLOUD = !!(process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);

export const FORM_STATUS_URL ="https://efiling.rd.go.th/rd-efiling-web/form-status";

/** โฟลเดอร์ปลายทาง: ~/Documents/efilingRD (เปลี่ยนได้ด้วย env EFILING_OUTPUT_DIR) */
export const OUTPUT_DIR =
  process.env.EFILING_OUTPUT_DIR || path.join(os.homedir(), "Documents", "efilingRD");

/** โปรไฟล์เบราว์เซอร์ถาวร: ล็อกอินครั้งเดียว ครั้งต่อไปไม่ต้องล็อกอินใหม่ (ถ้า session ยังไม่หมด) */
const PROFILE_DIR = path.join(process.cwd(), ".browser-profile");

/** msedge (มีในทุกเครื่อง Windows), chrome หรือ chromium (ต้อง npx playwright install chromium) */
const BROWSER_CHANNEL = process.env.BROWSER_CHANNEL || "msedge";

export type RunOptions = {
  formTypes: string[]; // เช่น ["ภ.พ.36", "ภ.พ.30"] (ว่าง = ทุกประเภท)
  dateFrom?: string; // YYYY-MM-DD (ค.ศ.) — วันที่ปรับปรุงสถานะล่าสุด
  dateTo?: string; // YYYY-MM-DD (ค.ศ.)
};

type Stats = { scanned: number; matched: number; downloaded: number; skipped: number; failed: number };

type BotState = {
  context: BrowserContext | null;
  page: Page | null;
  running: boolean;
  stopRequested: boolean;
  logs: { t: string; level: "info" | "warn" | "error" | "ok"; msg: string }[];
  stats: Stats;
};

// เก็บ state ไว้บน globalThis เพื่อไม่ให้หายตอน Next.js hot reload
const g = globalThis as unknown as { __efilingBot?: BotState };
const state: BotState =
  g.__efilingBot ??
  (g.__efilingBot = {
    context: null,
    page: null,
    running: false,
    stopRequested: false,
    logs: [],
    stats: { scanned: 0, matched: 0, downloaded: 0, skipped: 0, failed: 0 },
  });

function log(msg: string, level: BotState["logs"][number]["level"] = "info") {
  const t = new Date().toLocaleTimeString("th-TH", { hour12: false });
  state.logs.push({ t, level, msg });
  if (state.logs.length > 1000) state.logs.splice(0, state.logs.length - 1000);
  console.log(`[efiling-bot] ${t} ${level.toUpperCase()} ${msg}`);
}

export function getStatus() {
  return {
    cloud: IS_CLOUD,
    browserOpen: !!state.context,
    running: state.running,
    stats: state.stats,
    logs: state.logs.slice(-300),
    outputDir: OUTPUT_DIR,
    url: state.page && !state.page.isClosed() ? state.page.url() : null,
  };
}

/* ------------------------------------------------------------------ */
/* Browser                                                            */
/* ------------------------------------------------------------------ */

async function getPage(): Promise<Page> {
  if (!state.context) {
    log(`เปิดเบราว์เซอร์ (${BROWSER_CHANNEL})...`);
    const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
      headless: false,
      channel: BROWSER_CHANNEL === "chromium" ? undefined : BROWSER_CHANNEL,
      acceptDownloads: true,
      viewport: null,
      args: ["--start-maximized"],
    });
    ctx.on("close", () => {
      state.context = null;
      state.page = null;
      log("เบราว์เซอร์ถูกปิด", "warn");
    });
    state.context = ctx;
  }
  if (!state.page || state.page.isClosed()) {
    state.page = state.context.pages()[0] ?? (await state.context.newPage());
  }
  return state.page;
}

export async function openBrowser() {
  const page = await getPage();
  if (!page.url().includes("efiling.rd.go.th")) {
    await page.goto(FORM_STATUS_URL, { waitUntil: "domcontentloaded" });
  }
  await page.bringToFront();
  log("กรุณาเข้าสู่ระบบในหน้าต่างเบราว์เซอร์ แล้วไปที่หน้า 'ติดตามสถานะแบบ' (form-status) ให้ตารางแสดงขึ้นมา จากนั้นกด 'เริ่มดาวน์โหลด'");
}

export async function closeBrowser() {
  state.stopRequested = true;
  if (state.context) await state.context.close().catch(() => {});
  state.context = null;
  state.page = null;
}

export function requestStop() {
  if (state.running) {
    state.stopRequested = true;
    log("ได้รับคำสั่งหยุด จะหยุดหลังรายการปัจจุบัน", "warn");
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

/** "09/12/2569 15:23" (พ.ศ.) -> "2026-12-09" (ค.ศ.) */
function parseThaiDate(text: string): string | null {
  const m = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  let year = Number(m[3]);
  if (year > 2400) year -= 543;
  return `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

/** "2026-12-09" -> "09/12/2026" (วัน/เดือน/ปี ค.ศ.) */
function fmtCE(iso: string | null | undefined): string {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "-";
}

type RowInfo = { formType: string; ref: string; result: string; dateText: string; dateISO: string | null };

/** อ่านข้อมูลแต่ละแถวจากข้อความในเซลล์ (ไม่ยึดลำดับคอลัมน์ ใช้รูปแบบข้อความแทน) */
async function readRow(row: Locator): Promise<RowInfo> {
  const cells = (await row.locator("td").allInnerTexts()).map((s) => s.replace(/\s+/g, " ").trim());
  const formType =
    cells.map((c) => normalizeFormType(c)).find((c) => /^(ภ\.|อ\.|ภ\S*\.)/.test(c)) ?? normalizeFormType(cells[0] ?? "");
  const ref = cells.find((c) => /^[A-Z]{0,3}\d{6,}$/.test(c.replace(/\s/g, ""))) ?? "";
  const result = cells.find((c) => c.includes("ยื่นแบบ")) ?? "";
  const dateText = cells.find((c) => /\d{1,2}\/\d{1,2}\/\d{4}/.test(c)) ?? "";
  return { formType, ref: ref.replace(/\s/g, ""), result, dateText, dateISO: parseThaiDate(dateText) };
}

function rowMatches(info: RowInfo, opts: RunOptions, wanted: Set<string>): string | null {
  if (wanted.size > 0 && !wanted.has(info.formType)) return `ประเภทแบบ ${info.formType} ไม่ได้เลือก`;
  if (!info.result.includes("ยื่นแบบสำเร็จ")) return `ผลการยื่นแบบ = ${info.result || "-"}`;
  if (opts.dateFrom || opts.dateTo) {
    if (!info.dateISO) return "อ่านวันที่ไม่ได้";
    if (opts.dateFrom && info.dateISO < opts.dateFrom) return `วันที่ ${fmtCE(info.dateISO)} อยู่นอกช่วง`;
    if (opts.dateTo && info.dateISO > opts.dateTo) return `วันที่ ${fmtCE(info.dateISO)} อยู่นอกช่วง`;
  }
  return null;
}

async function exists(p: string) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * กดปุ่มดาวน์โหลด แล้วรอผลลัพธ์ ซึ่งเว็บอาจ:
 *  (ก) ส่งไฟล์มาเป็น download ตรง ๆ
 *  (ข) เปิดแท็บใหม่ที่แสดง PDF (blob: หรือ URL) หรือแท็บใหม่ที่ดาวน์โหลดเอง
 */
async function clickAndCapture(page: Page, button: Locator, targetNoExt: string): Promise<string> {
  const ctx = page.context();
  const timeout = 90_000;
  const dlP = page.waitForEvent("download", { timeout }).then((d) => ({ kind: "download" as const, d }));
  const popP = ctx.waitForEvent("page", { timeout }).then((p) => ({ kind: "popup" as const, p }));
  dlP.catch(() => {});
  popP.catch(() => {});

  await button.click();
  const first = await Promise.race([dlP, popP]);

  if (first.kind === "download") return saveDownload(first.d, targetNoExt);

  // (ข) แท็บใหม่
  const popup = first.p;
  try {
    const popupDl = await popup
      .waitForEvent("download", { timeout: 8_000 })
      .catch(() => null);
    if (popupDl) return await saveDownload(popupDl, targetNoExt);

    await popup.waitForLoadState("load", { timeout: 30_000 }).catch(() => {});
    const url = popup.url();
    let buf: Buffer;
    if (url.startsWith("blob:")) {
      const b64 = await popup.evaluate(async (u) => {
        const blob = await (await fetch(u)).blob();
        return await new Promise<string>((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
          r.readAsDataURL(blob);
        });
      }, url);
      buf = Buffer.from(b64, "base64");
    } else if (url.startsWith("data:")) {
      buf = Buffer.from(url.split(",")[1] ?? "", "base64");
    } else {
      const res = await ctx.request.get(url);
      buf = await res.body();
    }
    const target = `${targetNoExt}.pdf`;
    await fs.writeFile(target, buf);
    return target;
  } finally {
    await popup.close().catch(() => {});
  }
}

async function saveDownload(d: Download, targetNoExt: string) {
  const ext = path.extname(d.suggestedFilename()) || ".pdf";
  const target = `${targetNoExt}${ext}`;
  await d.saveAs(target);
  const failure = await d.failure();
  if (failure) throw new Error(`ดาวน์โหลดล้มเหลว: ${failure}`);
  return target;
}

async function closeModal(page: Page) {
  const closeBtn = page
    .locator(".modal.show button.close, .modal.show .btn-close, .modal.show [aria-label='Close']")
    .first();
  if (await closeBtn.isVisible().catch(() => false)) {
    await closeBtn.click().catch(() => {});
  } else {
    await page.keyboard.press("Escape").catch(() => {});
  }
  await page
    .locator("button.button-box-clean-dowload:visible")
    .first()
    .waitFor({ state: "hidden", timeout: 10_000 })
    .catch(() => {});
}

/** เปิดเมนู ⋮ ของแถว แล้วกด "พิมพ์ภาพแบบ/ภาพใบเสร็จ" */
async function openPrintModal(page: Page, row: Locator) {
  const dot = row.locator("button.od-FieldRenderer-dot").first();
  await dot.scrollIntoViewIfNeeded();

  const menuItem = page.locator("a.dropdown-item:visible", { hasText: "พิมพ์ภาพแบบ/ภาพใบเสร็จ" }).first();

  // dropdown เปิดด้วย mouseenter -> hover ก่อน ถ้าไม่ขึ้นค่อยคลิก
  await dot.hover();
  if (!(await menuItem.isVisible().catch(() => false))) {
    await menuItem.waitFor({ state: "visible", timeout: 2_000 }).catch(() => {});
  }
  if (!(await menuItem.isVisible().catch(() => false))) {
    await dot.click();
    await menuItem.waitFor({ state: "visible", timeout: 5_000 });
  }
  // ใช้ dispatchEvent เพื่อไม่ให้เมาส์ขยับออกจากปุ่ม (เมนูจะปิดตอน mouseleave)
  await menuItem.dispatchEvent("click");

  await page.locator("button.button-box-clean-dowload:visible").first().waitFor({ state: "visible", timeout: 30_000 });
}

/** ดาวน์โหลดทั้ง "ภาพแบบ" และ "ภาพใบเสร็จรับเงิน/ใบรับ" ของแถว */
async function downloadRow(page: Page, row: Locator, info: RowInfo): Promise<string> {
  const folderName = `${toEnglishFormType(info.formType)}-${info.dateISO ?? "unknown-date"}`;
  const dir = path.join(OUTPUT_DIR, folderName);
  await fs.mkdir(dir, { recursive: true });
  await saveMeta(dir, info.ref, info.dateISO); // ใช้ใส่คอลัมน์ "วันที่ปรับปรุงสถานะล่าสุด" ใน Excel

  const baseName = info.ref || `row-${Date.now()}`;
  const formPath = path.join(dir, `${baseName}_form`);
  const receiptPath = path.join(dir, `${baseName}_receipt`);
  if ((await exists(`${formPath}.pdf`)) && (await exists(`${receiptPath}.pdf`))) {
    log(`ข้าม ${info.ref}: มีไฟล์อยู่แล้วใน ${folderName}`);
    state.stats.skipped++;
    return dir;
  }

  await openPrintModal(page, row);
  try {
    // แถวในตารางของ modal ที่มีปุ่มดาวน์โหลด
    const modalRows = page.locator("tr:visible").filter({ has: page.locator("button.button-box-clean-dowload") });
    const n = await modalRows.count();
    if (n === 0) throw new Error("ไม่พบปุ่มดาวน์โหลดใน popup");

    for (let i = 0; i < n; i++) {
      const mRow = modalRows.nth(i);
      const label = (await mRow.locator("td").first().innerText()).trim();
      const isReceipt = label.includes("ใบเสร็จ") || label.includes("ใบรับ");
      const target = isReceipt ? receiptPath : formPath;
      const btn = mRow.locator("button.button-box-clean-dowload");
      const saved = await clickAndCapture(page, btn, target);
      log(`✓ ${info.ref} ${label} -> ${path.join(folderName, path.basename(saved))}`, "ok");
      await page.waitForTimeout(500);
    }
    state.stats.downloaded++;
  } finally {
    await closeModal(page);
  }
  return dir;
}

/** สร้าง/อัปเดต Excel สรุปใบเสร็จของโฟลเดอร์ */
async function writeExcel(dir: string) {
  try {
    const { file, rows } = await buildReceiptExcel(dir);
    const bad = rows.filter((r) => !r.ok).length;
    log(
      `📊 Excel: ${path.join(path.basename(dir), path.basename(file))} (${rows.length} ใบเสร็จ` +
        (bad ? `, อ่านค่าไม่ครบ ${bad} ใบ — ดูข้อความที่อ่านได้ในโฟลเดอร์ _debug` : "") +
        ")",
      bad ? "warn" : "ok",
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log(
      `สร้าง Excel ไม่สำเร็จ (${path.basename(dir)}): ${/EBUSY|EPERM/.test(msg) ? "ไฟล์ Excel เปิดค้างอยู่ กรุณาปิดแล้วลองใหม่" : msg}`,
      "error",
    );
  }
}

/** สร้าง Excel ใหม่จากไฟล์ใบเสร็จที่ดาวน์โหลดไว้แล้วทุกโฟลเดอร์ (PP36-*) */
export async function rebuildAllExcel() {
  if (state.running) throw new Error("บอทกำลังทำงานอยู่");
  state.running = true;
  try {
    const entries = await fs.readdir(OUTPUT_DIR, { withFileTypes: true }).catch(() => []);
    const dirs = entries
      .filter((e) => e.isDirectory() && [...EXCEL_FORM_TYPES].some((t) => e.name.startsWith(`${t}-`)))
      .map((e) => path.join(OUTPUT_DIR, e.name));
    if (!dirs.length) log("ไม่พบโฟลเดอร์ PP36 ที่ดาวน์โหลดไว้", "warn");
    for (const d of dirs) await writeExcel(d);
  } finally {
    state.running = false;
  }
}

/** ไปหน้าถัดไปของตาราง (รองรับ pagination แบบ ant / bootstrap / ngx) */
async function goNextPage(page: Page): Promise<boolean> {
  const candidates = [
    "li.ant-pagination-next:not(.ant-pagination-disabled)",
    "li.pagination-next:not(.disabled) a",
    "li.page-item:not(.disabled) a[aria-label='Next']",
    "li.page-item:not(.disabled) a:has-text('›')",
    "li.page-item:not(.disabled) a:has-text('»')",
    "pagination-template .pagination-next:not(.disabled) a",
  ];
  for (const sel of candidates) {
    const el = page.locator(sel).first();
    if (await el.isVisible().catch(() => false)) {
      await el.click();
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(1_000);
      return true;
    }
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Main run                                                           */
/* ------------------------------------------------------------------ */

export async function startRun(opts: RunOptions) {
  if (state.running) throw new Error("บอทกำลังทำงานอยู่");
  state.running = true;
  state.stopRequested = false;
  state.stats = { scanned: 0, matched: 0, downloaded: 0, skipped: 0, failed: 0 };

  // ไม่ await: ให้ API ตอบกลับทันที แล้วดูความคืบหน้าผ่าน getStatus()
  run(opts)
    .catch((e) => log(`หยุดทำงานเพราะข้อผิดพลาด: ${e instanceof Error ? e.message : e}`, "error"))
    .finally(() => {
      state.running = false;
      const s = state.stats;
      log(
        `เสร็จสิ้น — ตรวจ ${s.scanned} แถว, ตรงเงื่อนไข ${s.matched}, ดาวน์โหลด ${s.downloaded}, ข้าม ${s.skipped}, ล้มเหลว ${s.failed}`,
        "ok",
      );
    });
}

async function run(opts: RunOptions) {
  const page = await getPage();
  await page.bringToFront();

  if (!page.url().includes("/form-status")) {
    log("ไปที่หน้า form-status...");
    await page.goto(FORM_STATUS_URL, { waitUntil: "domcontentloaded" });
  }

  const wanted = new Set(opts.formTypes.map(normalizeFormType).filter(Boolean));
  log(
    `เงื่อนไข: ประเภทแบบ = ${wanted.size ? [...wanted].join(", ") : "ทั้งหมด"}, ผลการยื่นแบบ = ยื่นแบบสำเร็จ, ` +
      `วันที่ปรับปรุงสถานะ = ${opts.dateFrom ? fmtCE(opts.dateFrom) : "…"} ถึง ${opts.dateTo ? fmtCE(opts.dateTo) : "…"}`,
  );
  log(`บันทึกไฟล์ที่ ${OUTPUT_DIR}`);

  log("รอตารางรายการแบบ (ถ้ายังไม่ล็อกอิน กรุณาล็อกอินในเบราว์เซอร์ — รอสูงสุด 10 นาที)...");
  await page.locator("button.od-FieldRenderer-dot").first().waitFor({ state: "visible", timeout: 10 * 60_000 });

  const excelDirs = new Set<string>();
  try {
    await scanPages(page, opts, wanted, excelDirs);
  } finally {
    // สร้าง Excel ให้ทุกโฟลเดอร์ PP36 ที่แตะในรอบนี้ (แม้จะกดหยุดกลางทาง)
    for (const d of excelDirs) await writeExcel(d);
  }
}

async function scanPages(page: Page, opts: RunOptions, wanted: Set<string>, excelDirs: Set<string>) {
  const done = new Set<string>();
  let pageNo = 1;
  let lastFirstRef = "";

  while (!state.stopRequested) {
    const rows = page.locator("tr").filter({ has: page.locator("button.od-FieldRenderer-dot") });
    const count = await rows.count();
    const firstRef = count ? (await readRow(rows.first())).ref : "";
    if (pageNo > 1 && firstRef === lastFirstRef) break; // เปลี่ยนหน้าไม่สำเร็จ
    lastFirstRef = firstRef;
    log(`หน้า ${pageNo}: พบ ${count} แถว`);

    for (let i = 0; i < count && !state.stopRequested; i++) {
      const row = rows.nth(i);
      const info = await readRow(row);
      state.stats.scanned++;
      const key = `${info.formType}|${info.ref}|${info.dateText}`;
      if (done.has(key)) continue;
      done.add(key);

      const reason = rowMatches(info, opts, wanted);
      if (reason) continue;

      state.stats.matched++;
      log(`ดาวน์โหลด ${info.formType} ${info.ref} (ปรับปรุงสถานะ ${fmtCE(info.dateISO)})`);
      try {
        const dir = await downloadRow(page, row, info);
        if (EXCEL_FORM_TYPES.has(toEnglishFormType(info.formType))) excelDirs.add(dir);
      } catch (e) {
        state.stats.failed++;
        log(`✗ ${info.ref}: ${e instanceof Error ? e.message.split("\n")[0] : e}`, "error");
        await closeModal(page);
      }
    }

    if (state.stopRequested) break;
    if (!(await goNextPage(page))) break;
    pageNo++;
  }
}
