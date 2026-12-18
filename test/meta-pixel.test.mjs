import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source=await readFile(new URL('../public/meta-pixel.js',import.meta.url),'utf8');
const receipt={transactionId:'txn_unique_1',amount:147,currency:'USD',productId:'638899',productName:'E-Cash Generator'};

async function browser({consent='granted',gpc=false}={}){
  const values=new Map(consent?[["mpp_meta_consent",consent]]:[]);
  const localStorage={
    getItem:key=>values.has(key)?values.get(key):null,
    setItem:(key,value)=>values.set(key,String(value)),
    removeItem:key=>values.delete(key)
  };
  const context={
    localStorage,
    location:{pathname:'/checkout',search:'',href:'https://www.mobileprofitpro.dev/checkout'},
    navigator:{globalPrivacyControl:gpc},
    history:{pushState(){},replaceState(){}},
    document:{
      readyState:'complete',cookie:'',
      getElementById(){return null},
      createElement(){return{}},
      getElementsByTagName(){return[{parentNode:{insertBefore(){}}}]}
    },
    addEventListener(){},
    queueMicrotask:callback=>callback(),
    fetch:async()=>({ok:true,json:async()=>({pixelId:'1163640129625529'})}),
    console
  };
  context.window=context;
  vm.runInNewContext(source,context);
  await new Promise(resolve=>setImmediate(resolve));
  return{context,values};
}

test('fires one Purchase for repeated verified API receipts and uses transaction ID as eventID',async()=>{
  const{context,values}=await browser();
  assert.equal(context.MobileProfitProTracking.purchase(receipt),true);
  assert.equal(context.MobileProfitProTracking.purchase(receipt),false);
  const calls=context.fbq.queue.map(args=>Array.from(args));
  const purchases=calls.filter(call=>call[0]==='track'&&call[1]==='Purchase');
  assert.equal(purchases.length,1);
  assert.deepEqual(Array.from(purchases[0][2].content_ids),['638899']);
  assert.equal(purchases[0][2].value,147);
  assert.equal(purchases[0][2].currency,'USD');
  assert.equal(purchases[0][2].content_name,'E-Cash Generator');
  assert.equal(purchases[0][3].eventID,'txn_unique_1');
  assert.equal(values.get('mpp_meta_purchase_sent:txn_unique_1'),'1');
});

test('does not initialize or queue Purchase after consent is declined',async()=>{
  const{context,values}=await browser({consent:'declined'});
  assert.equal(context.MobileProfitProTracking.purchase(receipt),false);
  assert.equal(context.fbq,undefined);
  assert.equal(values.has('mpp_meta_pending_purchases'),false);
});

test('does not initialize or queue Purchase when Global Privacy Control is enabled',async()=>{
  const{context,values}=await browser({consent:'granted',gpc:true});
  assert.equal(context.MobileProfitProTracking.purchase(receipt),false);
  assert.equal(context.fbq,undefined);
  assert.equal(values.has('mpp_meta_pending_purchases'),false);
});
