import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentStatus, verifiedPurchase } from '../lib/purchase-receipt.mjs';

const product={expectedAmount:97,productId:'638893',productName:'Mobile Profit Pro Upgrade',defaultCurrency:'USD',now:1800000000000};

test('normalizes an explicitly successful Commas charge into Meta purchase data',()=>{
  assert.deepEqual(verifiedPurchase({status:'succeeded',transaction_id:'txn_123',amount_cents:9700,currency:'usd',created_at:'2026-12-18T12:00:00Z'},product),{
    transactionId:'txn_123',amount:97,currency:'USD',productId:'638893',productName:'Mobile Profit Pro Upgrade',eventTime:1797595200
  });
});

test('uses verified checkout transaction values and supports Commas records without a status field',()=>{
  assert.deepEqual(verifiedPurchase({id:'txn_456',amount:'37.00',currency_code:'USD'},{expectedAmount:37,productId:'commas-front',productName:'Mobile Profit Pro',now:1800000000000}),{
    transactionId:'txn_456',amount:37,currency:'USD',productId:'commas-front',productName:'Mobile Profit Pro',eventTime:1800000000
  });
});

test('rejects declined, failed and pending Commas payments',()=>{
  for(const status of ['declined','failed','pending','processing']){
    assert.throws(()=>verifiedPurchase({status,transaction_id:`txn_${status}`,amount:97,currency:'USD'},product),/not approved/);
  }
});

test('rejects mismatched amounts and incomplete transaction data',()=>{
  assert.throws(()=>verifiedPurchase({status:'succeeded',transaction_id:'txn_wrong',amount:96,currency:'USD'},product),/did not match/);
  assert.throws(()=>verifiedPurchase({status:'succeeded',amount:97,currency:'USD'},product),/incomplete/);
});

test('recognizes supported Commas success status fields',()=>{
  assert.equal(paymentStatus({payment_status:'approved'}),'approved');
  assert.equal(paymentStatus({transaction_status:'completed'}),'completed');
  assert.equal(paymentStatus({result:{status:'succeeded'}}),'succeeded');
});
