import {apiUser} from "@/lib/session";
import {route} from "@/lib/http";
import {saveImages} from "@/lib/saveImages";import {toTaskView} from "@/lib/views";
export const POST=route(async(req:Request)=>Response.json({task:toTaskView(await saveImages(req,(await apiUser()).id))},{status:201}));
