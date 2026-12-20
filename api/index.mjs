import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { funnel } from '../config/funnel.mjs';
import { verifiedPurchase } from '../lib/purchase-receipt.mjs';
import { sendMetaPurchase } from '../lib/meta-capi.mjs';
import { handleAdminApi, adminOk } from '../lib/admin-api.mjs';
import { upsertLead, addEvent, one, run } from '../lib/database.mjs';

const commasBase='https://www.fanbasis.com/public-api';
const creatorId=process.env.COMMAS_CREATOR_ID||'impact-edge-llc';
const commasMerchantAccount=`commas:${creatorId}`;
const cookieName='mpp_checkout';
const json=(response,status,payload)=>response.status(status).json(payload);
const clean=value=>String(value??'').trim();
const databaseConfigured=()=>Boolean(process.env.DATABASE_URL);

async function readBody(request){
  if(request.body&&typeof request.body==='object')return request.body;
  return await new Promise((resolve,reject)=>{let raw='';request.on('data',chunk=>raw+=chunk);request.on('end',()=>{try{resolve(raw?JSON.parse(raw):{})}catch(error){reject(error)}});request.on('error',reject)});
}
async function commas(route,{method='GET',body,idempotencyKey}={}){
  const response=await fetch(`${commasBase}${route}`,{method,headers:{'x-api-key':process.env.COMMAS_API_KEY||'',...(body?{'content-type':'application/json'}:{}),...(idempotencyKey?{'idempotency-key':idempotencyKey}:{})},body:body?JSON.stringify(body):undefined});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(result.message||result.error||`Commas returned HTTP ${response.status}`);
  return result.data??result;
}
function productId(offer){return offer==='discount'?process.env.COMMAS_DISCOUNT_PRODUCT_ID:process.env.COMMAS_FRONT_PRODUCT_ID}
function sign(value){return crypto.createHmac('sha256',process.env.SESSION_SECRET||'').update(value).digest('base64url')}
function encode(payload){const value=Buffer.from(JSON.stringify(payload)).toString('base64url');return `${value}.${sign(value)}`}
function decode(request){
  const raw=(request.headers.cookie||'').split(';').map(value=>value.trim()).find(value=>value.startsWith(`${cookieName}=`))?.slice(cookieName.length+1);
  if(!raw)return null;const[value,signature]=raw.split('.');if(!value||!signature)return null;const supplied=Buffer.from(signature),expected=Buffer.from(sign(value));if(supplied.length!==expected.length||!crypto.timingSafeEqual(supplied,expected))return null;
  try{const payload=JSON.parse(Buffer.from(value,'base64url'));return Date.now()-payload.createdAt<1000*60*60*24?payload:null}catch{return null}
}
function setSession(response,payload){response.setHeader('set-cookie',`${cookieName}=${encode(payload)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=86400`)}
async function commasProfile(email){
  const found=await commas(`/customers?search=${encodeURIComponent(email)}&per_page=20`),customers=found.customers||found.data||[],customer=customers.find(item=>clean(item.email).toLowerCase()===clean(email).toLowerCase());
  if(!customer)throw Error('The approved customer profile is not available yet. Refresh this page in a moment.');
  const methods=await commas(`/customers/${encodeURIComponent(customer.id)}/payment-methods`),paymentMethods=methods.payment_methods||methods.data||[],payment=paymentMethods.find(item=>item.is_default)||paymentMethods[0];
  if(!payment)throw Error('The approved payment method is not available for one-click upgrades.');
  return{customerId:String(customer.id),paymentMethodId:String(payment.id||payment.payment_method_uuid)};
}
function offerByKey(key){return Object.values(funnel.offers).find(offer=>offer.key===key)}
function hasTransactionTime(value){return Boolean(value?.transaction_date??value?.paid_at??value?.completed_at??value?.created_at??value?.transaction?.transaction_date??value?.transaction?.created_at)}
function metaTracking(request,input={}){
  if(String(request.headers['sec-gpc']||'')==='1'||input?.consent!==true)return{consent:false};
  let eventSourceUrl='https://www.mobileprofitpro.dev/checkout';
  try{
    const source=new URL(clean(input.eventSourceUrl));
    if(source.protocol==='https:'&&(source.hostname==='mobileprofitpro.dev'||source.hostname==='www.mobileprofitpro.dev'||source.hostname.endsWith('.vercel.app')))eventSourceUrl=source.href.slice(0,2048);
  }catch{}
  return{
    consent:true,
    eventSourceUrl,
    fbp:clean(input.fbp),
    fbc:clean(input.fbc),
    clientIp:clean(request.headers['x-forwarded-for']).split(',')[0].trim()||clean(request.headers['x-real-ip']),
    userAgent:clean(request.headers['user-agent']).slice(0,1000)
  };
}
async function deliverMeta(purchase,customer,tracking){
  try{return await sendMetaPurchase({purchase,customer,tracking})}catch{return{sent:false,reason:'unavailable'}}
}
async function recordFront({input,offer,purchase,request}){
  if(!databaseConfigured())return null;
  const {lead}=await upsertLead({email:clean(input.email),phone:clean(input.phone),first_name:clean(input.first_name),last_name:clean(input.last_name),source:'checkout',landing_page:'/checkout',ip:clean(request.headers['x-forwarded-for']).split(',')[0].trim()});
  const productKey=offer==='discount'?'front_discount':'front',now=new Date((purchase.eventTime||Math.floor(Date.now()/1000))*1000).toISOString(),existing=await one('SELECT status,transaction_id FROM orders WHERE lead_id=$1 AND product_id=$2',[lead.id,productKey]),alreadyRecorded=existing?.status==='paid'&&String(existing.transaction_id)===String(purchase.transactionId);
  await run(`INSERT INTO orders(lead_id,product_id,product_name,amount,currency,status,gateway,merchant_account,transaction_id,response_code,response_message,created_at,updated_at) VALUES($1,$2,$3,$4,$5,'paid','commas',$6,$7,'succeeded','Approved',$8,$8) ON CONFLICT(lead_id,product_id) DO UPDATE SET product_name=excluded.product_name,amount=excluded.amount,currency=excluded.currency,status='paid',gateway='commas',merchant_account=excluded.merchant_account,transaction_id=excluded.transaction_id,response_code='succeeded',response_message='Approved',updated_at=excluded.updated_at`,[lead.id,productKey,purchase.productName,purchase.amount,purchase.currency,commasMerchantAccount,purchase.transactionId,now]);
  if(!alreadyRecorded)await addEvent(lead.id,'sale',{value:purchase.amount,currency:purchase.currency,product_id:productKey,transaction_id:purchase.transactionId,metadata:{gateway:'commas'}});
  return Number(lead.id);
}
async function saveProfile(leadId,profile){
  if(!databaseConfigured()||!leadId)return;
  await run(`INSERT INTO gateway_profiles(lead_id,gateway,customer_profile_id,payment_profile_id,created_at,updated_at) VALUES($1,'commas',$2,$3,NOW(),NOW()) ON CONFLICT(lead_id) DO UPDATE SET gateway='commas',customer_profile_id=excluded.customer_profile_id,payment_profile_id=excluded.payment_profile_id,updated_at=NOW()`,[leadId,profile.customerId,profile.paymentMethodId]);
}
let commasSaleSyncAt=0,commasSaleSyncPromise;
async function syncCommasFrontSales(){
  if(!databaseConfigured()||!process.env.COMMAS_API_KEY)return{imported:0};
  if(Date.now()-commasSaleSyncAt<30000)return{imported:0};
  if(commasSaleSyncPromise)return commasSaleSyncPromise;
  commasSaleSyncPromise=(async()=>{
    const result=await commas('/checkout-sessions/transactions?per_page=100'),transactions=result.transactions||result.data?.transactions||[],standardIds=new Set([String(productId('standard')||''),'E3vLk']),discountIds=new Set([String(productId('discount')||'')]);let imported=0;
    for(const transaction of transactions){
      const transactionId=clean(transaction.id||transaction.public_transaction_id),gatewayProduct=clean(transaction.product?.id),amount=Number(transaction.amount);let offer,front,productKey;
      if(standardIds.has(gatewayProduct)&&Math.abs(amount-funnel.frontEnd.standard.amount)<.001){offer='standard';front=funnel.frontEnd.standard;productKey='front'}else if(discountIds.has(gatewayProduct)&&Math.abs(amount-funnel.frontEnd.discount.amount)<.001){offer='discount';front=funnel.frontEnd.discount;productKey='front_discount'}else continue;
      if(!transactionId)continue;
      const existing=await one('SELECT id FROM orders WHERE transaction_id=$1 OR ($2<>\'\' AND transaction_id=$2) LIMIT 1',[transactionId,clean(transaction.public_transaction_id)]);
      if(existing){await run("UPDATE orders SET gateway='commas',merchant_account=$1 WHERE id=$2",[commasMerchantAccount,existing.id]);continue}
      const buyer=transaction.fan||transaction.buyer||{},email=clean(buyer.email).toLowerCase();if(!email)continue;
      const names=clean(buyer.name).split(/\s+/),firstName=names.shift()||'',lastName=names.join(' '),eventTime=Math.floor(new Date(transaction.transaction_date||Date.now()).getTime()/1000),purchase={transactionId,amount:front.amount,currency:front.currency,productId:gatewayProduct,productName:front.name,eventTime};
      await recordFront({input:{email,phone:clean(buyer.phone),first_name:firstName,last_name:lastName},offer,purchase,request:{headers:{}}});imported++;
    }
    commasSaleSyncAt=Date.now();return{imported};
  })().catch(error=>{console.error('Commas sale synchronization failed',error.message);return{imported:0,error:error.message}}).finally(()=>{commasSaleSyncPromise=null});
  return commasSaleSyncPromise;
}
async function pendingUpgrade(session,offer){
  if(!databaseConfigured())return null;
  const {lead}=await upsertLead({email:session.email,phone:session.phone,first_name:session.first_name,last_name:session.last_name,source:'checkout'});
  const existing=await one('SELECT * FROM orders WHERE lead_id=$1 AND product_id=$2',[lead.id,offer.key]);
  if(existing?.status==='paid')return{lead,order:existing,paid:true};
  const order=(await run(`INSERT INTO orders(lead_id,product_id,product_name,amount,currency,status,gateway,merchant_account,created_at,updated_at) VALUES($1,$2,$3,$4,$5,'pending','commas',$6,NOW(),NOW()) ON CONFLICT(lead_id,product_id) DO UPDATE SET product_name=excluded.product_name,amount=excluded.amount,currency=excluded.currency,status='pending',gateway='commas',merchant_account=excluded.merchant_account,response_code='',response_message='',updated_at=NOW() RETURNING *`,[lead.id,offer.key,offer.name,offer.amount,offer.currency,commasMerchantAccount]))[0];
  return{lead,order,paid:false};
}
async function recordUpgrade(result,offer,purchase){
  if(!result)return;
  await run(`UPDATE orders SET status='paid',merchant_account=$1,transaction_id=$2,response_code='succeeded',response_message='Approved',updated_at=NOW() WHERE id=$3`,[commasMerchantAccount,purchase.transactionId,result.order.id]);
  await addEvent(result.lead.id,'sale',{value:purchase.amount,currency:purchase.currency,product_id:offer.key,transaction_id:purchase.transactionId,metadata:{gateway:'commas',one_click:true}});
}
async function recordUpgradeFailure(result,error){
  if(!result||result.paid)return;
  await run(`UPDATE orders SET status='declined',response_code=$1,response_message=$2,updated_at=NOW() WHERE id=$3`,[clean(error.status||error.code),clean(error.message).slice(0,500),result.order.id]);
}

export default async function handler(request,response){
  try{
    const url=new URL(request.url,`https://${request.headers.host||'localhost'}`);
    if(url.searchParams.get('__admin')==='1'){
      const file=adminOk(request)?'admin.html':'admin-login.html',html=await readFile(new URL(`../public/${file}`,import.meta.url),'utf8');
      response.setHeader('content-type','text/html; charset=utf-8');response.setHeader('cache-control','no-store');return response.status(200).send(html);
    }
    if(url.pathname.startsWith('/api/admin/')){
      if(adminOk(request)&&request.method==='GET')await syncCommasFrontSales();
      return await handleAdminApi(request,response,url);
    }
    const route=url.pathname.replace(/^\/api\/?/,'/');
    if(request.method==='GET'&&route==='/checkout-config'){
      const offer=url.searchParams.get('offer')==='discount'?'discount':'standard',front=funnel.frontEnd[offer],id=productId(offer);
      if(!process.env.COMMAS_API_KEY||!process.env.COMMAS_EMBED_SECRET||!id)return json(response,503,{error:'Secure checkout is still being configured.'});
      return json(response,200,{gateway:'commas',creatorId,productId:id,checkoutSessionSecret:process.env.COMMAS_EMBED_SECRET,environment:'production',offer,product:{name:front.name,amount:front.amount}});
    }
    if(request.method==='GET'&&route==='/meta-config'){
      const pixelId=clean(process.env.META_PIXEL_ID);
      if(!/^\d+$/.test(pixelId))return json(response,503,{error:'Tracking is unavailable.'});
      return json(response,200,{pixelId});
    }
    if(request.method==='POST'&&route==='/checkout-complete'){
      const input=await readBody(request),offer=input.offer==='discount'?'discount':'standard',front=funnel.frontEnd[offer],expectedProduct=productId(offer),transactionId=clean(input.transactionId),email=clean(input.email).toLowerCase();
      if(!transactionId||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json(response,400,{error:'The approved order is missing its confirmation details.'});
      const transaction=await commas(`/transactions/${encodeURIComponent(transactionId)}`),transactionProduct=String(transaction.product?.id||transaction.service?.id||''),amount=Number(transaction.amount);
      if(transactionProduct!==String(expectedProduct)||Math.abs(amount-front.amount)>.001)return json(response,409,{error:'Payment confirmation did not match this Mobile Profit Pro offer.'});
      const purchase=verifiedPurchase(transaction,{transactionId,expectedAmount:front.amount,productId:expectedProduct,productName:front.name,defaultCurrency:front.currency});
      const leadId=await recordFront({input,offer,purchase,request}),tracking=metaTracking(request,input.tracking),prior=decode(request),alreadyDelivered=prior?.purchases?.front?.transactionId===transactionId&&prior?.metaDelivered?.[transactionId]===true,meta=alreadyDelivered?{sent:true}:await deliverMeta(purchase,{email,phone:clean(input.phone)},tracking);let profile;try{profile=await commasProfile(email)}catch(error){console.error('Approved Commas sale has no reusable payment method',transactionId,error.message);const session={id:crypto.randomUUID(),leadId,email,first_name:clean(input.first_name),last_name:clean(input.last_name),phone:clean(input.phone),purchased:['front'],purchases:{front:purchase},metaDelivered:{[purchase.transactionId]:meta.sent===true},createdAt:Date.now()};setSession(response,session);return json(response,200,{ok:true,next:'/thank-you',purchase,oneClick:false})}await saveProfile(leadId,profile);const session={id:crypto.randomUUID(),leadId,email,first_name:clean(input.first_name),last_name:clean(input.last_name),phone:clean(input.phone),customerId:profile.customerId,paymentMethodId:profile.paymentMethodId,purchased:['front'],purchases:{front:purchase},metaDelivered:{[purchase.transactionId]:meta.sent===true},createdAt:Date.now()};
      setSession(response,session);return json(response,200,{ok:true,next:funnel.frontEnd.firstUpsell,purchase});
    }
    if(request.method==='POST'&&route==='/purchase'){
      const session=decode(request);if(!session)return json(response,401,{error:'Your secure checkout session expired. Return to checkout before adding this upgrade.'});
      const input=await readBody(request),offer=offerByKey(clean(input.product));if(!offer)return json(response,400,{error:'Unknown upgrade.'});
      const tracking=metaTracking(request,input.tracking);
      if(session.purchased.includes(offer.key)){
        const purchase=session.purchases?.[offer.key]||null;
        if(purchase&&!session.metaDelivered?.[purchase.transactionId]){
          const meta=await deliverMeta(purchase,{email:session.email,phone:session.phone},tracking);
          if(meta.sent){setSession(response,{...session,metaDelivered:{...(session.metaDelivered||{}),[purchase.transactionId]:true}})}
        }
        return json(response,200,{ok:true,next:offer.accept,alreadyPurchased:true,purchase});
      }
      const pending=await pendingUpgrade(session,offer);
      if(pending?.paid){const purchase={transactionId:pending.order.transaction_id,amount:Number(pending.order.amount),currency:pending.order.currency,productId:offer.productId,productName:pending.order.product_name,eventTime:Math.floor(new Date(pending.order.updated_at).getTime()/1000)};setSession(response,{...session,purchased:[...new Set([...session.purchased,offer.key])],purchases:{...(session.purchases||{}),[offer.key]:purchase}});return json(response,200,{ok:true,next:offer.accept,alreadyPurchased:true,purchase})}
      let result,purchase,transactionId;
      try{
        result=await commas(`/customers/${encodeURIComponent(session.customerId)}/charge`,{method:'POST',idempotencyKey:`mpp-${session.id}-${offer.key}`,body:{payment_method_id:session.paymentMethodId,amount_cents:Math.round(offer.amount*100),description:`Mobile Profit Pro — ${offer.key}`,metadata:{offer:'mobile-profit-pro',product:offer.key,session_id:session.id}}});
        transactionId=String(result.transaction_id||result.id||result.transaction?.id||'');if(!transactionId)throw Error('Commas did not return an approval confirmation.');
        let verifiedResult=result;if(!hasTransactionTime(result)){try{verifiedResult={...result,...await commas(`/transactions/${encodeURIComponent(transactionId)}`)}}catch{}}
        purchase=verifiedPurchase(verifiedResult,{transactionId,expectedAmount:offer.amount,productId:offer.productId,productName:offer.name,defaultCurrency:offer.currency});
        await recordUpgrade(pending,offer,purchase);
      }catch(error){await recordUpgradeFailure(pending,error);throw error}
      const meta=await deliverMeta(purchase,{email:session.email,phone:session.phone},tracking);
      setSession(response,{...session,purchased:[...session.purchased,offer.key],purchases:{...(session.purchases||{}),[offer.key]:purchase},metaDelivered:{...(session.metaDelivered||{}),[purchase.transactionId]:meta.sent===true}});return json(response,200,{ok:true,next:offer.accept,transactionId,purchase});
    }
    if(request.method==='POST'&&route==='/events'){
      const input=await readBody(request);if(databaseConfigured())await addEvent(null,clean(input.type)||'event',{page:clean(input.page),product_id:clean(input.product_id),metadata:input});
      return json(response,201,{ok:true});
    }
    if(request.method==='POST'&&route==='/leads'){
      const input=await readBody(request);if(!databaseConfigured())return json(response,201,{ok:true});
      const result=await upsertLead(input);await addEvent(result.lead.id,'opt_in',{page:input.landing_page,metadata:input});return json(response,201,{ok:true,id:Number(result.lead.id)});
    }
    return json(response,404,{error:'Not found'});
  }catch(error){return json(response,409,{error:error.message||'Payment request failed.'})}
}

