import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildMetaPurchaseEvent, normalizeEmail, normalizePhone, sendMetaPurchase } from '../lib/meta-capi.mjs';

const purchase={transactionId:'txn_capi_1',amount:97,currency:'USD',productId:'638893',productName:'Mobile Profit Pro Upgrade',eventTime:1797595200};
const customer={email:' Test.Buyer@Example.COM ',phone:'(555) 123-4567'};
const tracking={consent:true,eventSourceUrl:'https://www.mobileprofitpro.dev/upgrade1-mpp1',fbp:'fb.1.123.456',fbc:'fb.1.123.click',clientIp:'203.0.113.10',userAgent:'Test Browser'};
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');

test('normalizes and hashes permitted customer data in a valid Purchase payload',()=>{
  assert.equal(normalizeEmail(customer.email),'test.buyer@example.com');
  assert.equal(normalizePhone(customer.phone),'15551234567');
  const event=buildMetaPurchaseEvent({purchase,customer,tracking});
  assert.equal(event.event_name,'Purchase');
  assert.equal(event.event_time,1797595200);
  assert.equal(event.event_id,'txn_capi_1');
  assert.equal(event.action_source,'website');
  assert.equal(event.event_source_url,tracking.eventSourceUrl);
  assert.deepEqual(event.user_data.em,[hash('test.buyer@example.com')]);
  assert.deepEqual(event.user_data.ph,[hash('15551234567')]);
  assert.equal(event.user_data.fbp,tracking.fbp);
  assert.equal(event.user_data.fbc,tracking.fbc);
  assert.equal(event.user_data.client_ip_address,tracking.clientIp);
  assert.equal(event.user_data.client_user_agent,tracking.userAgent);
  assert.deepEqual(event.custom_data.content_ids,['638893']);
  assert.equal(event.custom_data.content_name,'Mobile Profit Pro Upgrade');
  assert.equal(event.custom_data.value,97);
  assert.equal(event.custom_data.currency,'USD');
  assert.doesNotMatch(JSON.stringify(event),/Test\.Buyer@Example|555\) 123/);
});

test('sends to current Graph API without exposing the access token in URL or body',async()=>{
  let captured;
  const result=await sendMetaPurchase({purchase,customer,tracking,pixelId:'1163640129625529',accessToken:'server-secret-token',sleep:async()=>{},fetchImpl:async(url,options)=>{captured={url,options};return{ok:true,status:200,json:async()=>({events_received:1})}}});
  assert.equal(result.sent,true);
  assert.equal(captured.url,'https://graph.facebook.com/v27.0/1163640129625529/events');
  assert.equal(captured.options.headers.authorization,'Bearer server-secret-token');
  assert.doesNotMatch(captured.url,/server-secret-token/);
  assert.doesNotMatch(captured.options.body,/server-secret-token/);
  const event=JSON.parse(captured.options.body).data[0];
  assert.equal(event.event_id,purchase.transactionId);
  assert.equal(Object.hasOwn(JSON.parse(captured.options.body),'test_event_code'),false);
});

test('skips CAPI entirely without consent and retries transient failures safely',async()=>{
  let calls=0;
  const skipped=await sendMetaPurchase({purchase,customer,tracking:{consent:false},pixelId:'1163640129625529',accessToken:'secret',fetchImpl:async()=>{calls++;throw Error('must not send')}});
  assert.equal(skipped.sent,false);
  assert.equal(calls,0);
  const failed=await sendMetaPurchase({purchase,customer,tracking,pixelId:'1163640129625529',accessToken:'secret',sleep:async()=>{},fetchImpl:async()=>{calls++;return{ok:false,status:503,json:async()=>({})}}});
  assert.equal(failed.sent,false);
  assert.equal(failed.reason,'unavailable');
  assert.equal(calls,3);
});

test('does not fabricate a CAPI event when the verified transaction has no timestamp',()=>{
  assert.equal(buildMetaPurchaseEvent({purchase:{...purchase,eventTime:null},customer,tracking}),null);
});
