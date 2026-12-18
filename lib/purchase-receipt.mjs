const clean=value=>String(value??'').trim();
const successfulStatuses=new Set(['approved','complete','completed','paid','success','succeeded','successful']);

export function paymentStatus(payment={}){
  return clean(payment.status??payment.payment_status??payment.transaction_status??payment.state??payment.result?.status).toLowerCase();
}

export function verifiedPurchase(payment,{transactionId,expectedAmount,productId,productName,defaultCurrency='USD'}={}){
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

  return{transactionId:id,amount,currency,productId:clean(productId),productName:clean(productName)};
}
