import { v1 } from "@/lib/api-v1";
import { saveRecording } from "@/lib/save-recording";
import { toV1Task } from "@/lib/v1-views";
export const POST = v1(async ({ req, user, tokenId, origin }) =>
  Response.json({ task: toV1Task(await saveRecording(user.id, req, tokenId), origin) }, { status: 201 }),
);
