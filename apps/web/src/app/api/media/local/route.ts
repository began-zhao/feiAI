import { apiUser } from "@/lib/session";
import { route } from "@/lib/http";
import { saveRecording } from "@/lib/save-recording";
import { toTaskView } from "@/lib/views";

export const POST = route(async (req: Request) => {
  const { id } = await apiUser();
  return Response.json({ task: toTaskView(await saveRecording(id, req)) }, { status: 201 });
});
