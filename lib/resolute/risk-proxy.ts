import 'server-only';
import {auth} from '@clerk/nextjs/server';
import {membershipConfigured} from '@/lib/membership/server';
import {isOwnerAccount} from '@/lib/membership/entitlements';
import {withRizelLine} from '@/lib/resolute/rizel-line';
import {withImpactHints} from '@/lib/resolute/impact-hints.server';
import {PROXY_BODY_LIMIT} from '@/lib/resolute/owner-save';
export async function riskProxy(request:Request,owner=false,rizel=false,aiCheck=false){const headers={'Cache-Control':'private, no-store'};try{
 if(!membershipConfigured())throw Error();const session=await auth();if(!session.userId)return Response.json({error:'AUTH_REQUIRED'},{status:401,headers});if((owner||rizel||aiCheck)&&!isOwnerAccount(session.userId))return Response.json({error:'FORBIDDEN'},{status:403,headers});
 if(request.method!=='GET'&&(request.headers.get('origin')!==new URL(request.url).origin||!request.headers.get('content-type')?.startsWith('application/json')))return Response.json({error:'INVALID_REQUEST'},{status:403,headers});
 const token=await session.getToken(),secret=process.env.RESOLUTE_API_SERVICE_TOKEN,base=process.env.RESOLUTE_API_URL;if(!base||!secret||secret.length<43||!token)throw Error();const u=new URL(base);if(u.protocol!=='https:'||!u.hostname.endsWith('.up.railway.app')||u.pathname!=='/'||u.username||u.password||u.search||u.hash)throw Error();u.pathname=aiCheck?'/internal/v1/ai-check':rizel?'/internal/v1/rizel/owner':'/internal/v1/risk'+(owner?'/owner':'');
 let body:Uint8Array|undefined;if(request.method!=='GET'){const reader=request.body?.getReader();if(!reader)throw Error();const chunks:Uint8Array[]=[];let size=0;for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>PROXY_BODY_LIMIT){await reader.cancel();return Response.json({error:'TOO_LARGE'},{status:413,headers});}chunks.push(r.value);}body=new Uint8Array(size);let n=0;for(const c of chunks){body.set(c,n);n+=c.length;}}
 const r=await fetch(u,{method:request.method,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000),headers:{Authorization:`Bearer ${token}`,'X-Resolute-Service-Token':secret,'Content-Type':'application/json'},body:body as BodyInit|undefined});const t=await r.text();if(t.length>200000||!r.headers.get('content-type')?.startsWith('application/json'))throw Error();const value=JSON.parse(t);return Response.json(!owner&&!rizel&&!aiCheck&&r.status===200?withImpactHints(withRizelLine(value,session.userId)):value,{status:r.status,headers});
 }catch{return Response.json({error:'RISK_UNAVAILABLE'},{status:503,headers});}}
