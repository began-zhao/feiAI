import {apiUser} from "@/lib/session";
import {route} from "@/lib/http";
import {retouch} from "@/lib/retouch";
export const POST=route(async(req:Request)=>retouch(req,(await apiUser()).id));
