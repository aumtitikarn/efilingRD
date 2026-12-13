"use client";

import { useEffect, useRef, useState } from "react";
import { FORM_TYPES, toEnglishFormType } from "@/lib/formTypes";

type Status = {
  cloud?: boolean;
  browserOpen: boolean;
  running: boolean;
  stats: { scanned: number; matched: number; downloaded: number; skipped: number; failed: number };
  logs: { t: string; level: string; msg: string }[];
  outputDir: string;
  url: string | null;
};

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const DATE_PRESETS: { label: string; range: () => [string, string] }[] = [
  { label: "วันนี้", range: () => [iso(new Date()), iso(new Date())] },
  {
    label: "7 วันล่าสุด",
    range: () => {
      const d = new Date();
      d.setDate(d.getDate() - 6);
      return [iso(d), iso(new Date())];
    },
  },
  {
    label: "เดือนนี้",
    range: () => {
      const n = new Date();
      return [iso(new Date(n.getFullYear(), n.getMonth(), 1)), iso(n)];
    },
  },
  {
    label: "เดือนที่แล้ว",
    range: () => {
      const n = new Date();
      return [iso(new Date(n.getFullYear(), n.getMonth() - 1, 1)), iso(new Date(n.getFullYear(), n.getMonth(), 0))];
    },
  },
];

/** "2026-12-09" -> "09/12/2026" (วัน/เดือน/ปี ค.ศ.) */
function fmtCE(isoStr: string) {
  const m = isoStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** "09/12/2026" -> "2026-12-09" (ถ้าใส่ปี พ.ศ. มาจะแปลงเป็น ค.ศ. ให้) */
function parseCE(text: string): string | null {
  const m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  let [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y > 2400) y -= 543;
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return iso(dt);
}

/** ช่องวันที่แบบ วัน/เดือน/ปี ค.ศ. + ปุ่มเปิดปฏิทิน */
function DateField({ label, value, onChange }: { label: string; value: string; onChange: (iso: string) => void }) {
  const [text, setText] = useState(fmtCE(value));
  const pickerRef = useRef<HTMLInputElement>(null);
  useEffect(() => setText(fmtCE(value)), [value]);

  const handle = (raw: string) => {
    // พิมพ์ตัวเลขอย่างเดียวได้ ระบบใส่ / ให้เอง
    const digits = raw.replace(/\D/g, "").slice(0, 8);
    const t = raw.includes("/")
      ? raw.replace(/[^\d/]/g, "").slice(0, 10)
      : [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join("/");
    setText(t);
    if (!t) onChange("");
    else {
      const p = parseCE(t);
      if (p) onChange(p);
    }
  };
  const invalid = text.length > 0 && !parseCE(text);

  return (
    <label className="field">
      <span>{label}</span>
      <div className={invalid ? "date-input invalid" : "date-input"}>
        <input
          type="text"
          inputMode="numeric"
          placeholder="วว/ดด/ปปปป"
          value={text}
          onChange={(e) => handle(e.target.value)}
          onBlur={() => !parseCE(text) && text && setText(fmtCE(value))}
        />
        <button type="button" className="cal-btn" onClick={() => pickerRef.current?.showPicker()} aria-label="เปิดปฏิทิน">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <rect x="3" y="4" width="18" height="18" rx="2" />
            <path d="M16 2v4M8 2v4M3 10h18" />
          </svg>
        </button>
        <input
          ref={pickerRef}
          type="date"
          className="hidden-picker"
          tabIndex={-1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    </label>
  );
}

export default function Home() {
  const [selected, setSelected] = useState<string[]>(["ภ.พ.36"]);
  const [extra, setExtra] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const res = await fetch("/api/bot", { cache: "no-store" });
        if (alive) setStatus(await res.json());
      } catch {}
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [status?.logs.length]);

  const allTypes = [...selected, ...extra.split(",").map((s) => s.trim()).filter(Boolean)];

  async function call(action: string, payload: object = {}) {
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/bot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error || "เกิดข้อผิดพลาด");
      else setStatus(data);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const toggle = (th: string) =>
    setSelected((s) => (s.includes(th) ? s.filter((x) => x !== th) : [...s, th]));

  const cloud = !!status?.cloud;
  const running = !!status?.running || cloud; // บน cloud ปิดปุ่มทั้งหมด
  const browserOpen = !!status?.browserOpen;
  const s = status?.stats;
  const previewFolder = `${allTypes[0] ? toEnglishFormType(allTypes[0]) : "PP36"}-${dateFrom || "2026-12-09"}`;
  const progress = s && s.matched > 0 ? Math.round(((s.downloaded + s.skipped + s.failed) / s.matched) * 100) : 0;

  const pill = cloud
    ? { cls: "pill idle", text: "ต้องรันบนเครื่อง" }
    : running
    ?{ cls: "pill run", text: "กำลังดาวน์โหลด" }
    : browserOpen
      ? { cls: "pill ready", text: "เบราว์เซอร์พร้อม" }
      : { cls: "pill idle", text: "ยังไม่เปิดเบราว์เซอร์" };

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="logo">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <path d="M14 2v6h6" />
                <path d="M12 18v-6" />
                <path d="m9 15 3 3 3-3" />
              </svg>
            </div>
            <div>
              <div className="brand-title">e-Filing Downloader</div>
              <div className="brand-sub">ดาวน์โหลดภาพแบบ & ใบเสร็จ กรมสรรพากร อัตโนมัติ</div>
            </div>
          </div>
          <span className={pill.cls}>
            <span className="dot" />
            {pill.text}
          </span>
        </div>
      </header>

      <main className="container">
        {cloud && (
          <section className="card cloud-banner">
            <div className="cloud-icon">⚠️</div>
            <div>
              <h2>แอปนี้ต้องรันบนเครื่องของคุณเอง</h2>
              <p>
                เว็บที่เปิดอยู่นี้อยู่บน cloud ซึ่ง<b>เปิดเบราว์เซอร์ให้ล็อกอิน e-Filing ไม่ได้</b> และ
                <b>บันทึกไฟล์ลงโฟลเดอร์ Documents ในเครื่องคุณไม่ได้</b> ปุ่มต่าง ๆ จึงถูกปิดไว้
              </p>
              <ol>
                <li>ติดตั้ง Node.js จาก <a href="https://nodejs.org" target="_blank" rel="noreferrer">nodejs.org</a></li>
                <li>
                  ดาวน์โหลดโค้ด:{" "}
                  <a href="https://github.com/aumtitikarn/efilingRD/archive/refs/heads/main.zip">ไฟล์ ZIP</a> หรือ{" "}
                  <code>git clone https://github.com/aumtitikarn/efilingRD.git</code>
                </li>
                <li>
                  ดับเบิลคลิก <code>start.bat</code> — จะติดตั้งแพ็กเกจและเปิด http://localhost:3000 ให้อัตโนมัติ
                </li>
              </ol>
            </div>
          </section>
        )}
        <div className="grid">
          {/* ---------- ซ้าย: ตั้งค่า ---------- */}
          <div className="col">
            <section className="card">
              <div className="card-head">
                <span className="step">1</span>
                <div>
                  <h2>ประเภทแบบ</h2>
                  <p className="hint">ไม่เลือกเลย = ดาวน์โหลดทุกประเภท</p>
                </div>
                <div className="head-actions">
                  <button className="ghost sm" onClick={() => setSelected(FORM_TYPES.map((f) => f.th))}>
                    ทั้งหมด
                  </button>
                  <button className="ghost sm" onClick={() => setSelected([])}>
                    ล้าง
                  </button>
                </div>
              </div>
              <div className="chips">
                {FORM_TYPES.map((f) => {
                  const on = selected.includes(f.th);
                  return (
                    <button key={f.th} className={on ? "chip on" : "chip"} onClick={() => toggle(f.th)} aria-pressed={on}>
                      <span className="chip-check">{on ? "✓" : ""}</span>
                      <span className="chip-th">{f.th}</span>
                      <span className="chip-en">{f.en}</span>
                    </button>
                  );
                })}
              </div>
              <label className="field">
                <span>แบบอื่น ๆ (คั่นด้วยเครื่องหมาย ,)</span>
                <input type="text" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="เช่น ภ.ง.ด.1ก พิเศษ" />
              </label>
            </section>

            <section className="card">
              <div className="card-head">
                <span className="step">2</span>
                <div>
                  <h2>วันที่ปรับปรุงสถานะล่าสุด</h2>
                  <p className="hint">ว่าง = ไม่กรองวันที่ · ใช้ ค.ศ. (เว็บสรรพากรแสดง พ.ศ. บอทแปลงให้อัตโนมัติ)</p>
                </div>
              </div>
              <div className="presets">
                {DATE_PRESETS.map((p) => {
                  const [f, t] = p.range();
                  const on = f === dateFrom && t === dateTo;
                  return (
                    <button
                      key={p.label}
                      className={on ? "preset on" : "preset"}
                      onClick={() => {
                        setDateFrom(f);
                        setDateTo(t);
                      }}
                    >
                      {p.label}
                    </button>
                  );
                })}
                <button
                  className={!dateFrom && !dateTo ? "preset on" : "preset"}
                  onClick={() => {
                    setDateFrom("");
                    setDateTo("");
                  }}
                >
                  ทุกวันที่
                </button>
              </div>
              <div className="date-row">
                <DateField label="ตั้งแต่ (วัน/เดือน/ปี ค.ศ.)" value={dateFrom} onChange={setDateFrom} />
                <span className="arrow">→</span>
                <DateField label="ถึง (วัน/เดือน/ปี ค.ศ.)" value={dateTo} onChange={setDateTo} />
              </div>
              {(dateFrom || dateTo) && (
                <p className="hint">
                  ช่วงที่เลือก: {fmtCE(dateFrom) || "…"} – {fmtCE(dateTo) || "…"} (ค.ศ.)
                </p>
              )}
            </section>
          </div>

          {/* ---------- ขวา: รัน + สถานะ ---------- */}
          <div className="col">
            <section className="card">
              <div className="card-head">
                <span className="step">3</span>
                <div>
                  <h2>รันบอท</h2>
                  <p className="hint">เงื่อนไขคงที่: ผลการยื่นแบบ = ยื่นแบบสำเร็จ</p>
                </div>
              </div>

              <ol className="steps-list">
                <li className={browserOpen ? "done" : ""}>เปิดเบราว์เซอร์ แล้วล็อกอิน e-Filing ด้วยตัวเอง</li>
                <li>ไปหน้า “ติดตามสถานะแบบ” ให้ตารางแสดงขึ้นมา</li>
                <li>กด “เริ่มดาวน์โหลด”</li>
              </ol>

              <div className="actions">
                <button className="btn secondary" onClick={() => call("open")} disabled={busy || running}>
                  {browserOpen ? "ไปหน้า e-Filing" : "เปิดเบราว์เซอร์ & ล็อกอิน"}
                </button>
                <button
                  className="btn primary"
                  onClick={() => call("run", { formTypes: allTypes, dateFrom, dateTo })}
                  disabled={busy || running}
                >
                  {running && !cloud ? "กำลังทำงาน…" : "▶ เริ่มดาวน์โหลด"}
                </button>
              </div>
              <div className="actions small">
                <button className="btn danger-outline" onClick={() => call("stop")} disabled={!running || cloud}>
                  ■ หยุด
                </button>
                <button className="btn ghost" onClick={() => call("close")} disabled={busy || !browserOpen}>
                  ปิดเบราว์เซอร์
                </button>
              </div>
              <div className="actions small">
                <button className="btn secondary" onClick={() => call("excel")} disabled={busy || running}>
                  📊 สร้าง Excel PP36 จากไฟล์ที่โหลดไว้
                </button>
              </div>
              {error && <div className="alert">{error}</div>}

              <div className="output">
                <div className="output-label">บันทึกไฟล์ที่</div>
                <code className="path">{status?.outputDir ?? "…"}</code>
                <div className="tree">
                  <div>📁 {previewFolder}</div>
                  <div className="indent">📄 [เลขอ้างอิง]_form.pdf</div>
                  <div className="indent">📄 [เลขอ้างอิง]_receipt.pdf</div>
                  <div className="indent">📊 {previewFolder}_receipts.xlsx <span className="tag">เฉพาะ PP36</span></div>
                </div>
              </div>
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <h2>ความคืบหน้า</h2>
                  <p className="hint">{running ? "บอทกำลังทำงาน…" : "อัปเดตทุก 1 วินาที"}</p>
                </div>
                <div className="head-actions">
                  <span className="pct">{progress}%</span>
                </div>
              </div>
              <div className={running ? "bar active" : "bar"}>
                <div className="bar-fill" style={{ width: `${progress}%` }} />
              </div>
              <div className="stats">
                <Stat label="ตรวจแล้ว" value={s?.scanned} />
                <Stat label="ตรงเงื่อนไข" value={s?.matched} />
                <Stat label="ดาวน์โหลด" value={s?.downloaded} tone="ok" />
                <Stat label="ข้าม (มีแล้ว)" value={s?.skipped} tone="muted" />
                <Stat label="ล้มเหลว" value={s?.failed} tone="bad" />
              </div>
            </section>
          </div>
        </div>

        <section className="card log-card">
          <div className="card-head">
            <div>
              <h2>Log</h2>
              <p className="hint">{status?.logs.length ?? 0} รายการ</p>
            </div>
          </div>
          <div className="log" ref={logRef}>
            {!status?.logs.length && <div className="log-empty">ยังไม่มีการทำงาน — เริ่มจากกด “เปิดเบราว์เซอร์ & ล็อกอิน”</div>}
            {status?.logs.map((l, i) => (
              <div key={i} className={`log-line ${l.level}`}>
                <span className="log-time">{l.t}</span>
                <span className="log-msg">{l.msg}</span>
              </div>
            ))}
          </div>
        </section>
      </main>
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value?: number; tone?: "ok" | "bad" | "muted" }) {
  return (
    <div className={`stat ${tone ?? ""}`}>
      <div className="stat-value">{value ?? 0}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}
