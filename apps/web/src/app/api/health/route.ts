import { getDb, sql } from "@feiai/db";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** 健康检查（Docker、负载均衡用，不需要登录）：能连上数据库就是正常。 */
export async function GET() {
  const version = process.env.FEIAI_VERSION || "dev";
  try {
    await getDb().execute(sql`select 1`);
    return NextResponse.json({ ok: true, version }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, version, error: "数据库连接失败" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
