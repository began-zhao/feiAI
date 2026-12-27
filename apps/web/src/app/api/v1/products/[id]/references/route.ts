import {v1} from "@/lib/api-v1";
import {z} from "zod";
import {readReferences,addReference,removeReference} from "@/lib/productReferences";
export const GET=v1<{id:string}>(async({origin},{id})=>readReferences(z.uuid().parse(id),origin));
export const POST=v1<{id:string}>(async({req,user},{id})=>addReference(req,z.uuid().parse(id),user.id));
export const DELETE=v1<{id:string}>(async({req},{id})=>removeReference(req,z.uuid().parse(id)));
