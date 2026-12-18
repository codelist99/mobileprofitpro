import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/index.mjs';

process.env.COMMAS_API_KEY='test-key';
process.env.COMMAS_EMBED_SECRET='test-embed';
process.env.COMMAS_FRONT_PRODUCT_ID='commas-front';
process.env.SESSION_SECRET='test-session-secret';
process.env.META_PIXEL_ID='1163640129625529';
process.env.META_ACCESS_TOKEN='test-meta-token';

const request=(url,body={},cookie='',headers={})=>({method:'POST',url,headers:{host:'example.test',cookie,...headers},body});
const getRequest=url=>({method:'GET',url,headers:{host:'example.test'}});
const response=()=>({
  statusCode:0,payload:null,headers:{},
  status(code){this.statusCode=code;return this},
  json(payload){this.payload=payload;return payload},
  setHeader(name,value){this.headers[name.toLowerCase()]=value}
});
const ok=data=>({ok:true,status:200,json:async()=>({data})});
const customer={first_name:'Test',last_name:'Buyer',email:'buyer@example.com',phone:'5551234567'};

test('public Meta config exposes only the dataset ID and never the access token',async()=>{
  const res=response();
  await handler(getRequest('/api/meta-config'),res);
  assert.equal(res.statusCode,200);
  assert.deepEqual(res.payload,{pixelId:'1163640129625529'});
  assert.doesNotMatch(JSON.stringify(res.payload),/test-meta-token/);
});

test('checkout API returns Purchase data only after a successful verified Commas transaction',async()=>{
  const calls=[];
  global.fetch=async url=>{
    calls.push(String(url));
    if(String(url).includes('/transactions/txn_front'))return ok({id:'txn_front',status:'succeeded',amount:37,currency:'usd',created_at:'2026-12-18T12:00:00Z',product:{id:'commas-front'}});
    if(String(url).includes('/customers?'))return ok({customers:[{id:'customer_1',email:customer.email}]});
    if(String(url).includes('/payment-methods'))return ok({payment_methods:[{id:'payment_1',is_default:true}]});
    throw Error(`Unexpected request: ${url}`);
  };
  const res=response();
  await handler(request('/api/checkout-complete',{transactionId:'txn_front',offer:'standard',...customer}),res);
  assert.equal(res.statusCode,200);
  assert.deepEqual(res.payload.purchase,{transactionId:'txn_front',amount:37,currency:'USD',productId:'commas-front',productName:'Mobile Profit Pro',eventTime:1797595200});
  assert.equal(res.payload.next,'/upgrade1-mpp1');
  assert.ok(res.headers['set-cookie']?.includes('mpp_checkout='));
  assert.equal(calls.length,3);
});

test('checkout API never returns Purchase data for pending, declined or failed payments',async()=>{
  for(const status of ['pending','declined','failed']){
    global.fetch=async()=>ok({id:`txn_${status}`,status,amount:37,currency:'USD',product:{id:'commas-front'}});
    const res=response();
    await handler(request('/api/checkout-complete',{transactionId:`txn_${status}`,offer:'standard',...customer}),res);
    assert.equal(res.statusCode,409);
    assert.equal(res.payload.purchase,undefined);
    assert.match(res.payload.error,/not approved/);
  }
});

test('one-click API returns verified dynamic Purchase data and repeats the same receipt without recharging',async()=>{
  global.fetch=async url=>{
    if(String(url).includes('/transactions/txn_front_2'))return ok({id:'txn_front_2',status:'succeeded',amount:37,currency:'USD',created_at:'2026-12-18T12:01:00Z',product:{id:'commas-front'}});
    if(String(url).includes('/customers?'))return ok({customers:[{id:'customer_2',email:customer.email}]});
    if(String(url).includes('/payment-methods'))return ok({payment_methods:[{id:'payment_2',is_default:true}]});
    throw Error(`Unexpected setup request: ${url}`);
  };
  const setup=response();
  await handler(request('/api/checkout-complete',{transactionId:'txn_front_2',offer:'standard',...customer}),setup);
  const firstCookie=setup.headers['set-cookie'].split(';')[0];

  let charges=0,metaCalls=0;
  global.fetch=async url=>{
    if(String(url).includes('graph.facebook.com')){metaCalls++;return ok({events_received:1})}
    assert.match(String(url),/\/customers\/customer_2\/charge/);
    charges++;
    return ok({transaction_id:'txn_up_1',status:'succeeded',amount_cents:9700,currency:'usd',created_at:'2026-12-18T12:02:00Z'});
  };
  const purchase=response();
  await handler(request('/api/purchase',{product:'mpp-upgrade-97',tracking:{consent:true,eventSourceUrl:'https://www.mobileprofitpro.dev/upgrade1-mpp1',fbp:'fb.1.123.456'}},firstCookie,{'user-agent':'Test Browser','x-forwarded-for':'203.0.113.5'}),purchase);
  assert.equal(purchase.statusCode,200);
  assert.deepEqual(purchase.payload.purchase,{transactionId:'txn_up_1',amount:97,currency:'USD',productId:'638893',productName:'Mobile Profit Pro Upgrade',eventTime:1797595320});
  assert.equal(charges,1);
  assert.equal(metaCalls,1);

  const updatedCookie=purchase.headers['set-cookie'].split(';')[0];
  global.fetch=async()=>{throw Error('A repeated response must not charge again')};
  const repeated=response();
  await handler(request('/api/purchase',{product:'mpp-upgrade-97'},updatedCookie),repeated);
  assert.equal(repeated.statusCode,200);
  assert.equal(repeated.payload.alreadyPurchased,true);
  assert.deepEqual(repeated.payload.purchase,purchase.payload.purchase);
  assert.equal(charges,1);
  assert.equal(metaCalls,1);
});

test('Meta delivery failure never interrupts an approved customer payment',async()=>{
  let metaAttempts=0;
  global.fetch=async url=>{
    const value=String(url);
    if(value.includes('/transactions/txn_meta_failure'))return ok({id:'txn_meta_failure',status:'succeeded',amount:37,currency:'USD',created_at:'2026-12-18T12:03:00Z',product:{id:'commas-front'}});
    if(value.includes('/customers?'))return ok({customers:[{id:'customer_meta',email:customer.email}]});
    if(value.includes('/payment-methods'))return ok({payment_methods:[{id:'payment_meta',is_default:true}]});
    if(value.includes('graph.facebook.com')){metaAttempts++;return{ok:false,status:503,json:async()=>({})}}
    throw Error(`Unexpected request: ${url}`);
  };
  const res=response();
  await handler(request('/api/checkout-complete',{transactionId:'txn_meta_failure',offer:'standard',...customer,tracking:{consent:true,eventSourceUrl:'https://www.mobileprofitpro.dev/checkout',fbp:'fb.1.123.456'}},'',{'user-agent':'Test Browser','x-forwarded-for':'203.0.113.4'}),res);
  assert.equal(res.statusCode,200);
  assert.equal(res.payload.purchase.transactionId,'txn_meta_failure');
  assert.equal(metaAttempts,3);
});

test('Sec-GPC suppresses server-side Meta delivery even if browser consent says granted',async()=>{
  let metaAttempts=0;
  global.fetch=async url=>{
    const value=String(url);
    if(value.includes('/transactions/txn_gpc'))return ok({id:'txn_gpc',status:'succeeded',amount:37,currency:'USD',created_at:'2026-12-18T12:04:00Z',product:{id:'commas-front'}});
    if(value.includes('/customers?'))return ok({customers:[{id:'customer_gpc',email:customer.email}]});
    if(value.includes('/payment-methods'))return ok({payment_methods:[{id:'payment_gpc',is_default:true}]});
    if(value.includes('graph.facebook.com')){metaAttempts++;return ok({events_received:1})}
    throw Error(`Unexpected request: ${url}`);
  };
  const res=response();
  await handler(request('/api/checkout-complete',{transactionId:'txn_gpc',offer:'standard',...customer,tracking:{consent:true,eventSourceUrl:'https://www.mobileprofitpro.dev/checkout'}},'',{'sec-gpc':'1','user-agent':'Test Browser'}),res);
  assert.equal(res.statusCode,200);
  assert.equal(metaAttempts,0);
});
