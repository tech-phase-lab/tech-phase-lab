import 'server-only';
/** The owner's RIZEL line page (/resolute/rizel-line, owner Dec 11) to resolute-api: the link's token is checked there
 * (services/resolute-api/owner-line.mjs); this only adds the service token. No sign-in: the signed mail link or the bookmark token is
 * the authorization. The text is never logged. */
export const OWNER_LINE_BODY_LIMIT=8000;
export async function forwardOwnerLine(body:string,base:string|undefined,secret:string|undefined,fetcher:typeof fetch=fetch){
 if(!base||!secret||secret.length<43)throw Error('unavailable');
 const u=new URL(base);
 if(u.protocol!=='https:'||!u.hostname.endsWith('.up.railway.app')||u.pathname!=='/'||u.username||u.password||u.search||u.hash)throw Error('unavailable');
 u.pathname='/internal/v1/owner-line';
 const r=await fetcher(u,{method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000),headers:{'X-Resolute-Service-Token':secret,'Content-Type':'application/json'},body});
 const t=await r.text();
 if(t.length>50000||!r.headers.get('content-type')?.startsWith('application/json'))throw Error('unavailable');
 return {status:r.status,value:JSON.parse(t) as unknown};
}
