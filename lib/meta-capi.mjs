import crypto from 'node:crypto';

const graphVersion='v27.0';
const testEventCode='TEST34118';
const clean=value=>String(value??'').trim();
const sha256=value=>crypto.createHash('sha256').update(value).digest('hex');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export function normalizeEmail(value){return clean(value).toLowerCase()}
export function normalizePhone(value){
  let digits=clean(value).replace(/\D/g,'');
  if(digits.startsWith('00'))digits=digits.slice(2);
  if(digits.length===10)digits=`1${digits}`;
  return digits;
}

function identifier(value){
  const normalized=clean(value);
  return normalized.startsWith('fb.')&&normalized.length<=250?normalized:undefined;
}

export function buildMetaPurchaseEvent({purchase,customer={},tracking={}}){
  if(tracking.consent!==true||!purchase?.transactionId||!Number.isInteger(Number(purchase.eventTime))||Number(purchase.eventTime)<=0)return null;
  const email=normalizeEmail(customer.email),phone=normalizePhone(customer.phone);
  const userData={};
  if(email)userData.em=[sha256(email)];
  if(phone)userData.ph=[sha256(phone)];
  const fbp=identifier(tracking.fbp),fbc=identifier(tracking.fbc);
  if(fbp)userData.fbp=fbp;
  if(fbc)userData.fbc=fbc;
  if(clean(tracking.clientIp))userData.client_ip_address=clean(tracking.clientIp);
  if(clean(tracking.userAgent))userData.client_user_agent=clean(tracking.userAgent);
  return{
    event_name:'Purchase',
    event_time:Number(purchase.eventTime),
    event_id:String(purchase.transactionId),
    action_source:'website',
    event_source_url:clean(tracking.eventSourceUrl),
    user_data:userData,
    custom_data:{
      value:Number(purchase.amount),
      currency:String(purchase.currency).toUpperCase(),
      content_ids:[String(purchase.productId)],
      content_name:String(purchase.productName),
      content_type:'product',
      contents:[{id:String(purchase.productId),quantity:1,item_price:Number(purchase.amount)}],
      order_id:String(purchase.transactionId)
    }
  };
}

export async function sendMetaPurchase({purchase,customer,tracking,fetchImpl=fetch,sleep=wait,pixelId=process.env.META_PIXEL_ID,accessToken=process.env.META_ACCESS_TOKEN}){
  const event=buildMetaPurchaseEvent({purchase,customer,tracking});
  if(!event)return{sent:false,reason:'consent'};
  if(!/^\d+$/.test(clean(pixelId))||!clean(accessToken))return{sent:false,reason:'configuration'};

  const endpoint=`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(clean(pixelId))}/events`;
  for(let attempt=0;attempt<3;attempt++){
    try{
      const response=await fetchImpl(endpoint,{
        method:'POST',
        headers:{authorization:`Bearer ${accessToken}`,'content-type':'application/json'},
        body:JSON.stringify({data:[event],test_event_code:testEventCode}),
        signal:AbortSignal.timeout(4000)
      });
      if(response.ok){
        const result=await response.json().catch(()=>({}));
        return{sent:Number(result.events_received??1)>0};
      }
      if(response.status<500&&response.status!==429)return{sent:false,reason:'rejected'};
    }catch{}
    if(attempt<2)await sleep(150*(2**attempt));
  }
  return{sent:false,reason:'unavailable'};
}
