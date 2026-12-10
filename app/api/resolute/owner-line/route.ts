import {forwardOwnerLine,OWNER_LINE_BODY_LIMIT} from '@/lib/resolute/owner-line-forward';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
/** The owner's RIZEL line (owner, Dec 11): same origin, JSON, small; the link token inside the body is checked by resolute-api. */
export async function POST(request:Request){
 if(request.headers.get('origin')!==new URL(request.url).origin||!request.headers.get('content-type')?.startsWith('application/json'))return Response.json({error:'INVALID_REQUEST'},{status:403,headers});
 const text=await request.text();
 if(text.length>OWNER_LINE_BODY_LIMIT)return Response.json({error:'TOO_LARGE'},{status:413,headers});
 try{const r=await forwardOwnerLine(text,process.env.RESOLUTE_API_URL,process.env.RESOLUTE_API_SERVICE_TOKEN);return Response.json(r.value,{status:r.status,headers});}
 catch{return Response.json({error:'LINE_UNAVAILABLE'},{status:503,headers});}
}
