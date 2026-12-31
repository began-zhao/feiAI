import { filmRequest } from "@feiai/core";
import { v1 } from "@/lib/api-v1";
import { submitFilm } from "@/lib/film-jobs";

export const POST = v1(async ({ user, req, tokenId }) =>
  submitFilm(user.id, filmRequest.parse(await req.json()), tokenId),
);
