const clean=value=>String(value??'').trim();
const successfulStatuses=new Set(['approved','complete','completed','paid','success','succeeded','successful']);

function eventTime(payment,now){
  const raw=payment.transaction_date??payment.paid_at??payment.completed_at??payment.created_at??payment.transaction?.transaction_date??payment.transaction?.created_at;
  if(raw!=null&&raw!==''){
    if(typeof raw==='number'||/^\d+(?:\.\d+)?$/.test(String(raw))){
      const numeric=Number(raw);
      if(Number.isFinite(numeric)&&numeric>0)return Math.floor(numeric>1e12?numeric/1000:numeric);
    }
    const parsed=Date.parse(String(raw));
    if(Number.isFinite(parsed))return Math.floor(parsed/1000);
  }
  return Math.floor(now/1000);
}

export function paymentStatus(payment={}){
  return clean(payment.status??payment.payment_status??payment.transaction_status??payment.state??payment.result?.status).toLowerCase();
}

export function verifiedPurchase(payment,{transactionId,expectedAmount,productId,productName,defaultCurrency='USD',now=Date.now()}={}){
  const status=paymentStatus(payment);
  // Commas checkout transaction lookups may omit status after returning a settled
  // transaction. When status is present, only an explicit success is accepted.
  if(status&&!successfulStatuses.has(status))throw Error('Payment was not approved.');

  const id=clean(transactionId??payment.transaction_id??payment.charge_id??payment.id??payment.transaction?.id);
  const amountValue=payment.amount??payment.transaction_amount??(payment.amount_cents!=null?Number(payment.amount_cents)/100:expectedAmount);
  const amount=Number(amountValue);
  const currency=clean(payment.currency??payment.currency_code??payment.transaction_currency??defaultCurrency).toUpperCase();
  if(!id||!Number.isFinite(amount)||amount<=0||!currency||!clean(productId)||!clean(productName))throw Error('Approved payment details were incomplete.');
  if(expectedAmount!=null&&Math.abs(amount-Number(expectedAmount))>.001)throw Error('Payment confirmation did not match this Mobile Profit Pro offer.');

  return{transactionId:id,amount,currency,productId:clean(productId),productName:clean(productName),eventTime:eventTime(payment,now)};
}
