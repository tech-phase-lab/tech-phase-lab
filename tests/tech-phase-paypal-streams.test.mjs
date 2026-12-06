import test from 'node:test';
import assert from 'node:assert/strict';
import { createPaypal, RETURN_URL } from '../services/tech-phase-billing/paypal.mjs';
const config={environment:'sandbox',returnUrl:RETURN_URL,base:'https://api-m.sandbox.paypal.com',clientId:'fixture',secret:'fixture',webhookId:'fixture',plans:{JPY:'P-'+'J'.repeat(24),USD:'P-'+'U'.repeat(24)}};
test('only an authenticated subscription GET 404 is classified as missing',async()=>{
 for(const status of [401,403,404,429,500]){
  const api=createPaypal(config,async url=>url.endsWith('/token')?Response.json({access_token:'fixture',expires_in:300}):new Response('private-provider-data',{status}));
  await assert.rejects(api.get('I-ABCDEFGHIJKL'),{message:status===404?'PAYPAL_SUBSCRIPTION_NOT_FOUND':'PAYPAL_UNAVAILABLE'});
  await assert.rejects(api.transactions('I-ABCDEFGHIJKL','2026-10-01Z','2026-10-02Z'),{message:'PAYPAL_UNAVAILABLE'});
 }
 const auth404=createPaypal(config,async()=>new Response('private-token-error',{status:404}));
 await assert.rejects(auth404.get('I-ABCDEFGHIJKL'),{message:'PAYPAL_UNAVAILABLE'});
 const thrown=createPaypal(config,async()=>{throw Error('PAYPAL_SUBSCRIPTION_NOT_FOUND');});
 await assert.rejects(thrown.get('I-ABCDEFGHIJKL'),{message:'PAYPAL_UNAVAILABLE'});
});
test('PayPal reads release locks on success, invalid JSON and oversize responses',async()=>{
 for(const payload of ['{}','invalid','x'.repeat(262145)]) {
  let cancelled=0;
  const response=new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(payload));if(payload.length<262144)c.close();},cancel(){cancelled++;}}),{headers:{'content-type':'application/json'}});
  const token=Response.json({access_token:'fixture',expires_in:300});
  const api=createPaypal(config,async url=>url.endsWith('/token')?token:response);
  if(payload==='{}')assert.deepEqual(await api.get('I-ABCDEFGHIJKL'),{});
  else await assert.rejects(api.get('I-ABCDEFGHIJKL'),{message:'PAYPAL_UNAVAILABLE'});
  assert.equal(token.body.locked,false);assert.equal(response.body.locked,false);
  assert.equal(cancelled,payload.length>262144?1:0);
 }
});
test('non-JSON provider response is cancelled without exposing its body',async()=>{
 let cancelled=0;
 const response=new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('private-provider-data'));},cancel(){cancelled++;}}),{headers:{'content-type':'application/jsonp'}});
 const api=createPaypal(config,async()=>response);
 await assert.rejects(api.get('I-ABCDEFGHIJKL'),{message:'PAYPAL_UNAVAILABLE'});
 assert.equal(cancelled,1);assert.equal(response.body.locked,false);
});
test('PAYPAL_UNAVAILABLE carries only the failing stage and bare HTTP status',async()=>{
 for(const status of [401,403,422,429,500,503]){
  const api=createPaypal(config,async url=>url.endsWith('/token')?Response.json({access_token:'fixture',expires_in:300}):new Response('private-provider-data',{status}));
  const error=await api.get('I-ABCDEFGHIJKL').catch(e=>e);
  assert.equal(error.message,'PAYPAL_UNAVAILABLE');assert.deepEqual({...error.detail},{stage:'request',status,op:'subscription-read',paypalAnswered:false});
 }
 const auth=await createPaypal(config,async()=>new Response('private-token-error',{status:401})).get('I-ABCDEFGHIJKL').catch(e=>e);
 assert.deepEqual({message:auth.message,...auth.detail},{message:'PAYPAL_UNAVAILABLE',stage:'auth',status:401});
 const slow=await createPaypal(config,async url=>{if(url.endsWith('/token'))return Response.json({access_token:'fixture',expires_in:300});throw new DOMException('timed out','TimeoutError');}).get('I-ABCDEFGHIJKL').catch(e=>e);
 assert.deepEqual({message:slow.message,...slow.detail},{message:'PAYPAL_UNAVAILABLE',stage:'timeout'});
 const down=await createPaypal(config,async()=>{throw Error('private-network-detail');}).get('I-ABCDEFGHIJKL').catch(e=>e);
 assert.deepEqual({message:down.message,...down.detail},{message:'PAYPAL_UNAVAILABLE',stage:'network'});
 const badJson=await createPaypal(config,async url=>url.endsWith('/token')?Response.json({access_token:'fixture',expires_in:300}):new Response('private',{headers:{'content-type':'text/html'}})).get('I-ABCDEFGHIJKL').catch(e=>e);
 assert.deepEqual({message:badJson.message,...badJson.detail},{message:'PAYPAL_UNAVAILABLE',stage:'response',status:200});
 assert.doesNotMatch(JSON.stringify([auth.detail,slow.detail,down.detail,badJson.detail]),/private|fixture|I-ABC/);
});

test('a refused PayPal call names the call and PayPal\'s short error codes, never the body (live create 403, Dec 6)',async()=>{
 const plan={id:'P-'+'J'.repeat(24),status:'ACTIVE',billing_cycles:[{tenure_type:'REGULAR',sequence:1,total_cycles:0,frequency:{interval_unit:'MONTH',interval_count:1},
  pricing_scheme:{fixed_price:{currency_code:'JPY',value:'2980'}}}],payment_preferences:{auto_bill_outstanding:false}};
 const refused=Response.json({name:'NOT_AUTHORIZED',message:'private buyer@example.com',debug_id:'f00dbabe12345',details:[{issue:'PERMISSION_DENIED',description:'private'}]},{status:403});
 const create=async refuse=>{
  const api=createPaypal(config,async(url,init)=>url.endsWith('/token')?Response.json({access_token:'fixture',expires_in:300})
   :url.includes('/v1/billing/plans/')?(refuse==='plan'?refuse403():Response.json(plan)):refuse403());
  return api.create({id:'00000000-0000-4000-8000-000000000000',currency:'JPY'}).catch(e=>e);
 };
 let refuse403=()=>refused.clone();
 const atCreate=await create('create');
 assert.deepEqual({...atCreate.detail},{stage:'request',status:403,op:'subscription-create',name:'NOT_AUTHORIZED',issue:'PERMISSION_DENIED',debugId:'f00dbabe12345',paypalAnswered:true});
 const atPlan=await create('plan');
 assert.equal(atPlan.detail.op,'plan-read');
 // An answer from the network edge (no JSON, no PayPal debug id) says so.
 refuse403=()=>new Response('<html>private</html>',{status:403,headers:{'content-type':'text/html'}});
 const edge=await create('create');
 assert.deepEqual({...edge.detail},{stage:'request',status:403,op:'subscription-create',paypalAnswered:false});
 // The debug id header alone also counts as PayPal's answer.
 refuse403=()=>new Response('',{status:403,headers:{'paypal-debug-id':'abc123def456'}});
 assert.deepEqual({...(await create('create')).detail},{stage:'request',status:403,op:'subscription-create',debugId:'abc123def456',paypalAnswered:true});
 assert.doesNotMatch(JSON.stringify([atCreate.detail,atPlan.detail,edge.detail]),/private|example|fixture|00000000/);
});
