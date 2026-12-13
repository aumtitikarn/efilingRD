import { NextResponse } from "next/server";
import {
  closeBrowser,
  getStatus,
  IS_CLOUD,
  openBrowser,
  rebuildAllExcel,
  requestStop,
  startRun,
  type RunOptions,
} from "@/lib/bot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(getStatus());
}

export async function POST(req: Request) {
  if (IS_CLOUD) {
    return NextResponse.json(
      { error: "แอปนี้ต้องรันบนเครื่องของคุณเอง (ดับเบิลคลิก start.bat) — บน cloud เปิดเบราว์เซอร์และบันทึกไฟล์ลงเครื่องไม่ได้" },
      { status: 501 },
    );
  }
  const body = (await req.json().catch(() => ({}))) as { action?: string } & Partial<RunOptions>;
  try {
    switch (body.action) {
      case "open":
        await openBrowser();
        break;
      case "run":
        await startRun({
          formTypes: Array.isArray(body.formTypes) ? body.formTypes : [],
          dateFrom: body.dateFrom || undefined,
          dateTo: body.dateTo || undefined,
        });
        break;
      case "stop":
        requestStop();
        break;
      case "excel":
        await rebuildAllExcel();
        break;
      case "close":
        await closeBrowser();
        break;
      default:
        return NextResponse.json({ error: "unknown action" }, { status: 400 });
    }
    return NextResponse.json(getStatus());
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
