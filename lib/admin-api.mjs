import crypto from 'node:crypto';
import { funnel } from '../config/funnel.mjs';
import { one, many, run, upsertLead, addEvent } from './database.mjs';

const clean=value=>String(value??'').trim();
const json=(response,status,payload)=>response.status(status).json(payload);
const secret=()=>process.env.SESSION_SECRET||'configure-session-secret';
const secureEqual=(a,b)=>{const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&crypto.timingSafeEqual(x,y)};
const token=()=>crypto.createHmac('sha256',secret()).update('mobileprofitpro-admin').digest('base64url');
const pin=()=>String(process.env.ADMIN_PIN||'67');
const commasMerchantAccount=`commas:${process.env.COMMAS_CREATOR_ID||'impact-edge-llc'}`;
const currentMerchant=commasMerchantAccount.replaceAll("'","''");
const cookie=(request,name)=>(request.headers.cookie||'').split(';').map(value=>value.trim()).find(value=>value.startsWith(`${name}=`))?.slice(name.length+1);
export const adminOk=request=>secureEqual(decodeURIComponent(cookie(request,'mpp_admin')||''),token());
const setAdmin=response=>response.setHeader('set-cookie',`mpp_admin=${encodeURIComponent(token())}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=604800`);
const range=url=>{const end=new Date(url.searchParams.get('end')||Date.now()),start=new Date(url.searchParams.get('start')||end-86400000);return{start:start.toISOString(),end:end.toISOString()}};
const csvCell=value=>`"${String(value??'').replace(/"/g,'""')}"`;
const catalog=()=>({
  front:{name:funnel.frontEnd.standard.name,amount:funnel.frontEnd.standard.amount,next:funnel.frontEnd.firstUpsell},
  front_discount:{name:funnel.frontEnd.discount.name,amount:funnel.frontEnd.discount.amount,next:funnel.frontEnd.firstUpsell},
  ...Object.fromEntries(Object.values(funnel.offers).map(offer=>[offer.key,{name:offer.name,amount:offer.amount,next:offer.accept}]))
});
async function readBody(request){
  if(request.body&&typeof request.body==='object')return request.body;
  return await new Promise((resolve,reject)=>{let raw='';request.on('data',chunk=>raw+=chunk);request.on('end',()=>{try{resolve(raw?JSON.parse(raw):{})}catch(error){reject(error)}});request.on('error',reject)});
}
async function commasRefund(transactionId,amount,idempotencyKey){
  const response=await fetch(`https://www.fanbasis.com/public-api/checkout-sessions/transactions/${encodeURIComponent(transactionId)}/refund`,{method:'POST',headers:{'x-api-key':process.env.COMMAS_API_KEY||'','content-type':'application/json','idempotency-key':idempotencyKey},body:JSON.stringify({amount_cents:Math.round(amount*100),reason:'Customer requested refund'})});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(payload.message||payload.error||`Commas returned HTTP ${response.status}`);
  const data=payload.data??payload;
  return String(data.refund_id||data.transaction_id||transactionId);
}

export async function handleAdminApi(request,response,url){
  if(request.method==='POST'&&url.pathname==='/api/admin/login'){
    const input=await readBody(request);
    if(!secureEqual(input.pin,pin()))return json(response,401,{error:'Incorrect PIN'});
    setAdmin(response);return json(response,200,{ok:true});
  }
  if(!url.pathname.startsWith('/api/admin/'))return false;
  if(!adminOk(request))return json(response,401,{error:'Admin PIN required'});
  const r=range(url),q=clean(url.searchParams.get('q')).slice(0,100),page=Math.max(1,Number(url.searchParams.get('page'))||1),limit=50,offset=(page-1)*limit;

  if(request.method==='GET'&&url.pathname==='/api/admin/email-center'){
    const [audiences,stats,activity]=await Promise.all([
      one(`SELECT COUNT(*) FILTER(WHERE email IS NOT NULL AND email<>'' AND email_consent=TRUE AND unsubscribed=FALSE)::int all,COUNT(*) FILTER(WHERE email IS NOT NULL AND email<>'' AND email_consent=TRUE AND unsubscribed=FALSE AND NOT EXISTS(SELECT 1 FROM orders o WHERE o.lead_id=leads.id AND o.status='paid'))::int leads,COUNT(*) FILTER(WHERE email IS NOT NULL AND email<>'' AND email_consent=TRUE AND unsubscribed=FALSE AND EXISTS(SELECT 1 FROM orders o WHERE o.lead_id=leads.id AND o.status='paid'))::int buyers FROM leads`),
      one(`SELECT COUNT(*) FILTER(WHERE channel IN('email','transactional_email') AND status='scheduled')::int scheduled,COUNT(*) FILTER(WHERE channel IN('email','transactional_email') AND status='sent')::int sent,COUNT(*) FILTER(WHERE channel IN('email','transactional_email') AND status='failed')::int failed,COUNT(*) FILTER(WHERE channel IN('email','transactional_email') AND first_opened_at IS NOT NULL)::int opened FROM messages`),
      many(`SELECT m.id,m.channel,m.recipient,m.subject,m.status,m.provider_id,m.error,m.sent_at,m.created_at,m.first_opened_at,m.last_opened_at,m.open_count,l.first_name,l.last_name,a.name automation_name FROM messages m JOIN leads l ON l.id=m.lead_id LEFT JOIN automations a ON a.id=m.automation_id WHERE m.channel IN('email','transactional_email') ORDER BY m.created_at DESC LIMIT 200`)
    ]);
    return json(response,200,{configured:Boolean(process.env.RESEND_API_KEY&&process.env.EMAIL_FROM),audiences,stats,activity});
  }
  if(request.method==='POST'&&url.pathname==='/api/admin/email-send')return json(response,409,{error:'Email provider is not configured'});
  if(request.method==='GET'&&url.pathname==='/api/admin/report'){
    const [events,leads,orders,refunds,spend,routes,devices,payments,offers,attribution,trend,chargebacks]=await Promise.all([
      one(`SELECT COUNT(*) FILTER(WHERE type='page_view') views,COUNT(DISTINCT metadata->>'session_id') FILTER(WHERE type='page_view') visitors,COUNT(DISTINCT metadata->>'session_id') FILTER(WHERE type='page_view' AND page='/checkout') checkout_visitors,COUNT(DISTINCT metadata->>'session_id') FILTER(WHERE type='page_view' AND page='/thank-you') thankyou_visitors,COUNT(*) FILTER(WHERE type='checkout_start') checkout_started,COUNT(*) FILTER(WHERE type='video_unmute') video_engaged,COUNT(*) FILTER(WHERE type='video_25') video_25,COUNT(*) FILTER(WHERE type='video_50') video_50,COUNT(*) FILTER(WHERE type='video_75') video_75,COUNT(*) FILTER(WHERE type='video_100') video_100,0::bigint step2_webinar_clicks,0::bigint step2_webinar_clickers FROM events WHERE created_at BETWEEN $1 AND $2`,[r.start,r.end]),
      one('SELECT COUNT(*) leads FROM leads WHERE created_at BETWEEN $1 AND $2',[r.start,r.end]),
      one(`SELECT COUNT(*) attempts,COUNT(*) FILTER(WHERE status='paid') approvals,COUNT(*) FILTER(WHERE status='declined') declines,COUNT(*) FILTER(WHERE status='error') errors,COUNT(DISTINCT lead_id) payment_people,COUNT(DISTINCT lead_id) FILTER(WHERE status='paid') buyers,COUNT(DISTINCT lead_id) FILTER(WHERE status='declined') declined_people,COALESCE(SUM(amount) FILTER(WHERE status='paid'),0) revenue FROM orders WHERE gateway='commas' AND merchant_account='${currentMerchant}' AND updated_at BETWEEN $1 AND $2`,[r.start,r.end]),
      one(`SELECT COALESCE(SUM(r.amount),0) refunds FROM refunds r JOIN orders o ON o.id=r.order_id WHERE r.status='succeeded' AND o.gateway='commas' AND o.merchant_account='${currentMerchant}' AND r.created_at >= $1 AND r.created_at < $2`,[r.start,r.end]),
      one(`SELECT COALESCE(SUM(amount),0) traffic_spend,COALESCE(SUM(clicks),0) ad_clicks,COALESCE(SUM(impressions),0) ad_impressions FROM traffic_spend WHERE spend_date >= ($1::timestamptz AT TIME ZONE 'America/Chicago')::date AND spend_date < (($2::timestamptz AT TIME ZONE 'America/Chicago')::date+1)`,[r.start,r.end]),
      many(`SELECT page path,COUNT(DISTINCT metadata->>'session_id')::int visitors,COUNT(*)::int views FROM events WHERE type='page_view' AND created_at BETWEEN $1 AND $2 GROUP BY page ORDER BY views DESC`,[r.start,r.end]),
      many(`SELECT COALESCE(metadata->>'device','Unknown') device,COUNT(DISTINCT metadata->>'session_id')::int visitors FROM events WHERE type='page_view' AND created_at BETWEEN $1 AND $2 GROUP BY 1`,[r.start,r.end]),
      many(`SELECT COALESCE(response_code,'—') response_code,COALESCE(response_message,'No gateway message') response,status,COUNT(*)::int attempts,COUNT(DISTINCT lead_id)::int people,COALESCE(SUM(amount),0) amount FROM orders WHERE gateway='commas' AND merchant_account='${currentMerchant}' AND updated_at BETWEEN $1 AND $2 GROUP BY 1,2,3 ORDER BY attempts DESC`,[r.start,r.end]),
      many(`SELECT product_id offer_key,product_name,COUNT(DISTINCT lead_id)::int people,COUNT(*)::int attempts,COUNT(*) FILTER(WHERE status='paid')::int approvals,COUNT(*) FILTER(WHERE status='declined')::int declines,COALESCE(SUM(amount) FILTER(WHERE status='paid'),0) revenue FROM orders WHERE gateway='commas' AND merchant_account='${currentMerchant}' AND updated_at BETWEEN $1 AND $2 GROUP BY 1,2`,[r.start,r.end]),
      many(`SELECT COALESCE(NULLIF(utm_source,''),source,'direct') source,COALESCE(NULLIF(utm_campaign,''),'—') campaign,COUNT(*)::int leads,COUNT(*) FILTER(WHERE status='customer')::int buyers FROM leads WHERE created_at BETWEEN $1 AND $2 GROUP BY 1,2`,[r.start,r.end]),
      many(`SELECT date_trunc('hour',created_at) bucket,COUNT(*) FILTER(WHERE type='page_view')::int views,0::int leads,0::numeric revenue FROM events WHERE created_at BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`,[r.start,r.end]),
      many(`SELECT c.* FROM chargebacks c JOIN orders o ON o.id=c.order_id WHERE c.status NOT IN ('won','reversed') AND o.gateway='commas' AND o.merchant_account='${currentMerchant}' AND c.occurred_at >= $1 AND c.occurred_at < $2`,[r.start,r.end])
    ]);
    const n=value=>Number(value||0),chargebackTotal=chargebacks.reduce((sum,item)=>sum+n(item.amount),0),summary={...Object.fromEntries(Object.entries(events||{}).map(([key,value])=>[key,n(value)])),leads:n(leads?.leads),...Object.fromEntries(Object.entries(orders||{}).map(([key,value])=>[key,n(value)])),refunds:n(refunds?.refunds),chargebacks:chargebackTotal,chargebacks_count:chargebacks.length,chargeback_approvals:n(orders?.approvals),chargeback_connected:false,chargeback_stale:false,...Object.fromEntries(Object.entries(spend||{}).map(([key,value])=>[key,n(value)]))};
    summary.net_revenue=summary.revenue-summary.refunds-summary.chargebacks;summary.chargeback_rate=summary.chargeback_approvals?+(summary.chargebacks_count/summary.chargeback_approvals*100).toFixed(2):0;summary.approval_rate=summary.attempts?+(summary.approvals/summary.attempts*100).toFixed(1):0;summary.conversion=summary.visitors?+(summary.buyers/summary.visitors*100).toFixed(2):0;summary.lead_conversion=summary.leads?+(summary.buyers/summary.leads*100).toFixed(2):0;summary.aov=summary.buyers?summary.revenue/summary.buyers:0;summary.rpv=summary.visitors?summary.revenue/summary.visitors:0;summary.rpl=summary.leads?summary.revenue/summary.leads:0;
    return json(response,200,{range:r,summary,routes,devices,payments,offers,attribution,trend});
  }
  if(request.method==='POST'&&url.pathname==='/api/admin/sync-financials')return json(response,200,{ok:true,refundSyncStatus:{ok:true,message:'Commas refunds are synchronized at submission'},mxSyncStatus:{ok:null,message:'Not configured'}});
  if(request.method==='GET'&&url.pathname==='/api/admin/system-audit'){
    const identity=await one('SELECT current_database() database,current_user db_user'),orderProducts=await many('SELECT product_id,product_name,MIN(amount) min_amount,MAX(amount) max_amount,COUNT(*)::int records FROM orders GROUP BY 1,2 ORDER BY 1,2'),fingerprint=crypto.createHash('sha256').update(process.env.DATABASE_URL||'missing').digest('hex').slice(0,16);
    return json(response,200,{offer:'mobile-profit-pro',gateway:'commas',database:{...identity,fingerprint},catalog:catalog(),orderProducts});
  }
  if(request.method==='GET'&&url.pathname==='/api/admin/orders'){
    const params=[r.start,r.end,q],where=`o.gateway='commas' AND o.merchant_account='${currentMerchant}' AND o.updated_at BETWEEN $1 AND $2 AND ($3='' OR CONCAT_WS(' ',l.first_name,l.last_name) ILIKE '%'||$3||'%' OR l.email ILIKE '%'||$3||'%' OR l.phone ILIKE '%'||$3||'%')`,total=Number((await one(`SELECT COUNT(*) total FROM orders o JOIN leads l ON l.id=o.lead_id WHERE ${where}`,params)).total),items=await many(`SELECT o.*,l.first_name,l.last_name,l.email,l.phone FROM orders o JOIN leads l ON l.id=o.lead_id WHERE ${where} ORDER BY o.updated_at DESC LIMIT $4 OFFSET $5`,[...params,limit,offset]);
    return json(response,200,{items,pagination:{page,pageSize:limit,total,pages:Math.max(1,Math.ceil(total/limit))},range:r});
  }
  const sold=`SELECT l.id,l.first_name,l.last_name,l.email,l.phone,COUNT(o.id)::int purchase_count,COUNT(o.id) FILTER(WHERE o.transaction_id IS NOT NULL AND o.amount>o.refunded_amount)::int refundable_count,COALESCE(SUM(GREATEST(0,o.amount-o.refunded_amount)) FILTER(WHERE o.transaction_id IS NOT NULL),0) refundable_amount,COALESCE(SUM(o.amount),0) gross_sales,STRING_AGG(o.product_name,', ' ORDER BY o.created_at) products,MIN(o.created_at) first_purchase_at,MAX(o.updated_at) last_purchase_at,COUNT(o.id) FILTER(WHERE o.refunded_amount>0)::int refund_count,COALESCE(SUM(o.refunded_amount),0) refund_amount,COALESCE(SUM(o.amount-o.refunded_amount),0) net_sales FROM leads l JOIN orders o ON o.lead_id=l.id AND o.status='paid' AND o.gateway='commas' AND o.merchant_account='${currentMerchant}' GROUP BY l.id`;
  if(request.method==='GET'&&url.pathname==='/api/admin/leads'){
    const total=Number((await one(`SELECT COUNT(*) total FROM leads WHERE $1='' OR CONCAT_WS(' ',first_name,last_name) ILIKE '%'||$1||'%' OR email ILIKE '%'||$1||'%' OR phone ILIKE '%'||$1||'%'`,[q])).total),items=await many(`SELECT *,status display_status FROM leads WHERE $1='' OR CONCAT_WS(' ',first_name,last_name) ILIKE '%'||$1||'%' OR email ILIKE '%'||$1||'%' OR phone ILIKE '%'||$1||'%' ORDER BY created_at DESC LIMIT $2 OFFSET $3`,[q,limit,offset]);
    return json(response,200,{items,pagination:{page,pageSize:limit,total,pages:Math.max(1,Math.ceil(total/limit))}});
  }
  if(request.method==='GET'&&url.pathname==='/api/admin/buyer-orders'){
    const leadId=Number(url.searchParams.get('leadId'));if(!Number.isSafeInteger(leadId)||leadId<1)return json(response,400,{error:'Invalid buyer'});
    return json(response,200,{items:await many(`SELECT id,product_name,amount,refunded_amount,refund_status,transaction_id,updated_at FROM orders WHERE lead_id=$1 AND status='paid' AND gateway='commas' AND merchant_account=$2 ORDER BY updated_at DESC`,[leadId,commasMerchantAccount])});
  }
  if(request.method==='GET'&&url.pathname==='/api/admin/buyer-member-stats')return json(response,200,{created:false});
  if(request.method==='GET'&&url.pathname==='/api/admin/sales'){
    const filter=`($1='' OR CONCAT_WS(' ',s.first_name,s.last_name) ILIKE '%'||$1||'%' OR COALESCE(s.email,'') ILIKE '%'||$1||'%' OR COALESCE(s.phone,'') ILIKE '%'||$1||'%')`,total=Number((await one(`SELECT COUNT(*) total FROM (${sold}) s WHERE ${filter}`,[q])).total),items=await many(`SELECT * FROM (${sold}) s WHERE ${filter} ORDER BY last_purchase_at DESC LIMIT $2 OFFSET $3`,[q,limit,offset]);
    return json(response,200,{items,pagination:{page,pageSize:limit,total,pages:Math.max(1,Math.ceil(total/limit))}});
  }
  if(request.method==='GET'&&url.pathname==='/api/admin/dashboard')return json(response,200,{automations:await many('SELECT * FROM automations ORDER BY created_at DESC'),messages:await many('SELECT * FROM messages ORDER BY created_at DESC LIMIT 100')});
  if(request.method==='GET'&&url.pathname==='/api/admin/traffic-spend'){
    const [orders,refundTotal,spend,items,refundItems,chargebackItems]=await Promise.all([
      one(`SELECT COALESCE(SUM(amount),0) gross_revenue FROM orders WHERE status='paid' AND gateway='commas' AND merchant_account='${currentMerchant}' AND updated_at >= $1 AND updated_at < $2`,[r.start,r.end]),
      one(`SELECT COALESCE(SUM(r.amount),0) refunds FROM refunds r JOIN orders o ON o.id=r.order_id WHERE r.status='succeeded' AND o.gateway='commas' AND o.merchant_account='${currentMerchant}' AND r.created_at >= $1 AND r.created_at < $2`,[r.start,r.end]),
      one(`SELECT COALESCE(SUM(amount),0) total FROM traffic_spend WHERE spend_date >= ($1::timestamptz AT TIME ZONE 'America/Chicago')::date AND spend_date < (($2::timestamptz AT TIME ZONE 'America/Chicago')::date+1)`,[r.start,r.end]),
      many(`SELECT id,spend_date,amount,clicks,impressions,source,notes,created_at FROM traffic_spend WHERE spend_date >= ($1::timestamptz AT TIME ZONE 'America/Chicago')::date AND spend_date < (($2::timestamptz AT TIME ZONE 'America/Chicago')::date+1) ORDER BY spend_date DESC,id DESC`,[r.start,r.end]),
      many(`SELECT r.id,r.amount,r.action,r.created_at,l.first_name,l.last_name,l.email,o.product_name FROM refunds r JOIN orders o ON o.id=r.order_id JOIN leads l ON l.id=r.lead_id WHERE r.status='succeeded' AND o.gateway='commas' AND o.merchant_account='${currentMerchant}' AND r.created_at >= $1 AND r.created_at < $2 ORDER BY r.created_at DESC,r.id DESC`,[r.start,r.end]),
      many(`SELECT c.*,l.first_name,l.last_name,l.email,o.product_name FROM chargebacks c JOIN orders o ON o.id=c.order_id LEFT JOIN leads l ON l.id=c.lead_id WHERE c.status NOT IN ('won','reversed') AND o.gateway='commas' AND o.merchant_account='${currentMerchant}' AND c.occurred_at >= $1 AND c.occurred_at < $2 ORDER BY c.occurred_at DESC,c.id DESC`,[r.start,r.end])
    ]);
    const grossRevenue=Number(orders?.gross_revenue||0),refundTotalValue=Number(refundTotal?.refunds||0),chargebacks=chargebackItems.reduce((sum,item)=>sum+Number(item.amount||0),0),totalSpend=Number(spend?.total||0);
    return json(response,200,{grossRevenue,refunds:refundTotalValue,chargebacks,revenue:grossRevenue-refundTotalValue,totalSpend,profit:grossRevenue-refundTotalValue-chargebacks-totalSpend,items,refundItems,chargebackItems,refundSyncStatus:{ok:true,message:'Commas refunds are synchronized at submission'},mxSyncStatus:{ok:null,message:'Not configured'}});
  }
  if(request.method==='POST'&&url.pathname==='/api/admin/traffic-spend'){
    const input=await readBody(request),spendDate=clean(input.spend_date),amount=Math.round(Number(input.amount)*100)/100,clicks=input.clicks===''||input.clicks==null?0:Number(input.clicks),impressions=input.impressions===''||input.impressions==null?0:Number(input.impressions);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(spendDate)||!Number.isFinite(amount)||amount<=0||!Number.isSafeInteger(clicks)||clicks<0||!Number.isSafeInteger(impressions)||impressions<0)return json(response,400,{error:'Enter a valid traffic spend entry'});
    const item=await one(`INSERT INTO traffic_spend(spend_date,amount,clicks,impressions,source,notes) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,spend_date,amount,clicks,impressions,source,notes,created_at`,[spendDate,amount,clicks,impressions,clean(input.source).slice(0,120),clean(input.notes).slice(0,500)]);
    return json(response,201,{ok:true,item});
  }
  const spendMatch=url.pathname.match(/^\/api\/admin\/traffic-spend\/(\d+)$/);
  if(spendMatch&&request.method==='PUT'){
    const id=Number(spendMatch[1]),input=await readBody(request),spendDate=clean(input.spend_date),amount=Math.round(Number(input.amount)*100)/100,clicks=input.clicks===''||input.clicks==null?0:Number(input.clicks),impressions=input.impressions===''||input.impressions==null?0:Number(input.impressions);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(spendDate)||!Number.isFinite(amount)||amount<=0||!Number.isSafeInteger(clicks)||clicks<0||!Number.isSafeInteger(impressions)||impressions<0)return json(response,400,{error:'Enter a valid traffic spend entry'});
    const item=await one('UPDATE traffic_spend SET spend_date=$1,amount=$2,clicks=$3,impressions=$4,source=$5,notes=$6 WHERE id=$7 RETURNING *',[spendDate,amount,clicks,impressions,clean(input.source).slice(0,120),clean(input.notes).slice(0,500),id]);
    return item?json(response,200,{ok:true,item}):json(response,404,{error:'Traffic spend entry not found'});
  }
  if(spendMatch&&request.method==='DELETE'){
    const item=await one('DELETE FROM traffic_spend WHERE id=$1 RETURNING id',[Number(spendMatch[1])]);
    return item?json(response,200,{ok:true,id:Number(item.id)}):json(response,404,{error:'Traffic spend entry not found'});
  }
  if(request.method==='POST'&&url.pathname==='/api/admin/leads'){
    const input=await readBody(request),result=await upsertLead({...input,source:'admin'});await addEvent(result.lead.id,'opt_in',{metadata:{source:'admin'}});
    return json(response,201,{ok:true,id:Number(result.lead.id)});
  }
  if(request.method==='POST'&&url.pathname==='/api/admin/automations'){
    const input=await readBody(request),trigger=['opt_in','conversion'].includes(input.trigger_event)?input.trigger_event:'opt_in';
    if(!['email','sms'].includes(input.channel))return json(response,400,{error:'Invalid channel'});
    await run(`INSERT INTO automations(name,channel,delay_minutes,subject,message,enabled,trigger_event,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,NOW(),NOW())`,[clean(input.name),input.channel,Number(input.delay_minutes)||0,clean(input.subject),clean(input.message),Boolean(input.enabled),trigger]);
    return json(response,201,{ok:true});
  }
  if(request.method==='POST'&&url.pathname==='/api/admin/refunds'){
    const input=await readBody(request);if(!secureEqual(input.pin,pin()))return json(response,401,{error:'Incorrect confirmation PIN'});
    const orderId=Number(input.orderId);if(!Number.isSafeInteger(orderId)||orderId<1)return json(response,400,{error:'Invalid order'});
    const current=await one(`SELECT * FROM orders WHERE id=$1 AND status='paid'`,[orderId]);if(!current?.transaction_id)return json(response,409,{error:'Only approved Commas transactions can be refunded'});
    const remaining=Number(current.amount)-Number(current.refunded_amount||0),requested=input.amount==null||input.amount===''?remaining:Number(input.amount),amount=Math.round(requested*100)/100;if(!Number.isFinite(amount)||amount<=0||amount>remaining)return json(response,400,{error:'Invalid refund amount'});
    const reserved=(await run(`UPDATE orders SET refunded_amount=refunded_amount+$1,refund_status='processing',refund_updated_at=NOW() WHERE id=$2 AND status='paid' AND refund_status<>'processing' AND amount-refunded_amount >= $1 RETURNING *`,[amount,orderId]))[0];if(!reserved)return json(response,409,{error:'Refund exceeds the remaining balance or another refund is processing'});
    const audit=(await run(`INSERT INTO refunds(order_id,lead_id,amount,status,original_transaction_id,created_at,updated_at) VALUES($1,$2,$3,'processing',$4,NOW(),NOW()) RETURNING *`,[orderId,reserved.lead_id,amount,reserved.transaction_id]))[0];
    let refundId;try{refundId=await commasRefund(reserved.transaction_id,amount,`MPP-R-${audit.id}`)}catch(error){await run(`UPDATE refunds SET status='failed',response_message=$1,updated_at=NOW() WHERE id=$2`,[String(error.message).slice(0,500),audit.id]);await run(`UPDATE orders SET refunded_amount=GREATEST(0,refunded_amount-$1),refund_status=CASE WHEN refunded_amount-$1<=0 THEN '' ELSE 'partially_refunded' END,refund_updated_at=NOW() WHERE id=$2`,[amount,orderId]);return json(response,409,{error:error.message})}
    await run(`UPDATE refunds SET action='refund',status='succeeded',gateway_transaction_id=$1,response_message='Refunded successfully',updated_at=NOW() WHERE id=$2`,[refundId,audit.id]);await run(`UPDATE orders SET refund_status=CASE WHEN refunded_amount>=amount THEN 'refunded' ELSE 'partially_refunded' END,refund_updated_at=NOW() WHERE id=$1`,[orderId]);await addEvent(reserved.lead_id,'refund',{value:amount,product_id:reserved.product_id,transaction_id:refundId,metadata:{gateway:'commas',order_id:orderId,original_transaction_id:reserved.transaction_id}});
    return json(response,200,{ok:true,action:'refund',amount,transactionId:refundId});
  }
  if(request.method==='GET'&&(url.pathname==='/api/admin/leads/export'||url.pathname==='/api/admin/sales/export')){
    const rows=url.pathname.includes('sales')?await many(sold):await many('SELECT * FROM leads ORDER BY created_at DESC'),keys=rows[0]?Object.keys(rows[0]):[],csv='\uFEFF'+[keys.map(csvCell).join(','),...rows.map(item=>keys.map(key=>csvCell(item[key])).join(','))].join('\r\n');
    response.setHeader('content-type','text/csv');response.setHeader('content-disposition','attachment; filename="mobileprofitpro-export.csv"');return response.status(200).send(csv);
  }
  return json(response,404,{error:'Not found'});
}
