import { audioRequest } from "@feiai/core";
import { apiUser } from "@/lib/session";
import { route } from "@/lib/http";
import { audioOptions, submitAudio } from "@/lib/audio-jobs";

export const GET = route(async (req?: Request) =>
  audioOptions((await apiUser()).id, req && new URL(req.url).searchParams.get("canvas")),
);

export const POST = route(async (req: Request) =>
  submitAudio((await apiUser()).id, audioRequest.parse(await req.json())),
);
