import crypto from 'node:crypto';
import { funnel } from '../config/funnel.mjs';
import { verifiedPurchase } from '../lib/purchase-receipt.mjs';
import { sendMetaPurchase } from '../lib/meta-capi.mjs';

const commasBase='https://www.fanbasis.com/public-api';
const creatorId=process.env.COMMAS_CREATOR_ID||'impact-edge-llc';
const cookieName='mpp_checkout';
const json=(response,status,payload)=>response.status(status).json(payload);
const clean=value=>String(value??'').trim();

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

export default async function handler(request,response){
  try{
    const url=new URL(request.url,`https://${request.headers.host||'localhost'}`),route=url.pathname.replace(/^\/api\/?/,'/');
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
      const profile=await commasProfile(email),tracking=metaTracking(request,input.tracking),prior=decode(request),alreadyDelivered=prior?.purchases?.front?.transactionId===transactionId&&prior?.metaDelivered?.[transactionId]===true,meta=alreadyDelivered?{sent:true}:await deliverMeta(purchase,{email,phone:clean(input.phone)},tracking),session={id:crypto.randomUUID(),email,first_name:clean(input.first_name),last_name:clean(input.last_name),phone:clean(input.phone),customerId:profile.customerId,paymentMethodId:profile.paymentMethodId,purchased:['front'],purchases:{front:purchase},metaDelivered:{[purchase.transactionId]:meta.sent===true},createdAt:Date.now()};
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
      const result=await commas(`/customers/${encodeURIComponent(session.customerId)}/charge`,{method:'POST',idempotencyKey:`mpp-${session.id}-${offer.key}`,body:{payment_method_id:session.paymentMethodId,amount_cents:Math.round(offer.amount*100),description:`Mobile Profit Pro — ${offer.key}`,metadata:{offer:'mobile-profit-pro',product:offer.key,session_id:session.id}}});
      const transactionId=String(result.transaction_id||result.id||result.transaction?.id||'');if(!transactionId)throw Error('Commas did not return an approval confirmation.');
      let verifiedResult=result;if(!hasTransactionTime(result)){try{verifiedResult={...result,...await commas(`/transactions/${encodeURIComponent(transactionId)}`)}}catch{}}
      const purchase=verifiedPurchase(verifiedResult,{transactionId,expectedAmount:offer.amount,productId:offer.productId,productName:offer.name,defaultCurrency:offer.currency});
      const meta=await deliverMeta(purchase,{email:session.email,phone:session.phone},tracking);
      setSession(response,{...session,purchased:[...session.purchased,offer.key],purchases:{...(session.purchases||{}),[offer.key]:purchase},metaDelivered:{...(session.metaDelivered||{}),[purchase.transactionId]:meta.sent===true}});return json(response,200,{ok:true,next:offer.accept,transactionId,purchase});
    }
    return json(response,404,{error:'Not found'});
  }catch(error){return json(response,409,{error:error.message||'Payment request failed.'})}
}

