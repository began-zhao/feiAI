import {v1} from "@/lib/api-v1";
import {retouch} from "@/lib/retouch";
export const POST=v1(async({req,user})=>retouch(req,user.id));
