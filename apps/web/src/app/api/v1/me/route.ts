import { NextResponse } from "next/server";
import { v1 } from "@/lib/api-v1";
import { toV1Me } from "@/lib/v1-views";

/** 当前 token 的主人和剩余额度。 */
export const GET = v1(async ({ user }) => NextResponse.json({ user: toV1Me(user) }));
