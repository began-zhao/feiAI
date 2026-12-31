import { publicAudioRequest } from "@feiai/core";
import { v1 } from "@/lib/api-v1";
import { audioOptions, submitAudio } from "@/lib/audio-jobs";

export const GET = v1(async ({ user }) => audioOptions(user.id));

export const POST = v1(async ({ user, req, tokenId }) =>
  submitAudio(user.id, publicAudioRequest.parse(await req.json()), tokenId),
);
