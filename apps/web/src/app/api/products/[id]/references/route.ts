import {apiUser} from "@/lib/session";
import {route} from "@/lib/http";
import {z} from "zod";
import {readReferences,addReference,removeReference} from "@/lib/productReferences";
type Context={params:Promise<{id:string}>};
export const GET=route(async(_:Request,{params}:Context)=>{await apiUser();return readReferences(z.uuid().parse((await params).id))});
export const POST=route(async(req:Request,{params}:Context)=>addReference(req,z.uuid().parse((await params).id),(await apiUser()).id));
export const DELETE=route(async(req:Request,{params}:Context)=>{await apiUser();return removeReference(req,z.uuid().parse((await params).id))});
