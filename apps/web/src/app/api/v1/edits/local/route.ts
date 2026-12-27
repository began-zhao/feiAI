import {v1} from "@/lib/api-v1";
import {saveImages} from "@/lib/saveImages";import {toV1Task} from "@/lib/v1-views";
export const POST=v1(async({req,user,tokenId,origin})=>Response.json({task:toV1Task(await saveImages(req,user.id,tokenId),origin)},{status:201}));
