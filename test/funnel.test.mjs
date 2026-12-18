import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { funnel } from '../config/funnel.mjs';

const root=path.resolve(import.meta.dirname,'..');
const routes=[
  'optin-1','apply-1','processing-mpp1','approved-mpp','approved-27-mpp',
  'upgrade1-mpp1','upgrade2-mpp1','ecash-mpp1','ecash-mpp3','iiebooks1','disclaimer'
];

test('Meta Pixel is loaded once through the shared consent-aware module on every page',async()=>{
  for(const route of [...routes,'checkout','thank-you']){
    const html=await readFile(path.join(root,route,'index.html'),'utf8');
    assert.equal((html.match(/\/meta-pixel\.js/g)||[]).length,1,`${route} must load one Pixel module`);
    assert.doesNotMatch(html,/fbq\s*\(/,`${route} must not contain a second inline Pixel`);
  }
  const pixel=await readFile(path.join(root,'public','meta-pixel.js'),'utf8');
  assert.doesNotMatch(pixel,/29329843126686432/);
  assert.doesNotMatch(pixel,/1163640129625529/);
  assert.match(pixel,/\/api\/meta-config/);
  assert.match(pixel,/connect\.facebook\.net\/en_US\/fbevents\.js/);
  assert.match(pixel,/globalPrivacyControl/);
  assert.match(pixel,/pushState/);
  assert.match(pixel,/popstate/);
  assert.match(pixel,/fbq\('track','Purchase'/);
  assert.match(pixel,/eventID:purchase\.transactionId/);
  assert.match(pixel,/mpp_meta_purchase_sent:/);
});

test('every public funnel page is mirrored and uses local source assets',async()=>{
  for(const route of routes){
    const html=await readFile(path.join(root,route,'index.html'),'utf8');
    assert.match(html,/\/assets\/lander\.css/);
    assert.doesNotMatch(html,/(?:https?:)?\/\/go\.mobileprofitpro\.com\//);
    assert.match(html,/\/local\/funnel\.js/);
  }
});

test('critical visual assets exist locally',async()=>{
  const files=[
    'assets/lander.css',
    'assets/lander.js',
    'vendor.js',
    'hosted/images/f5/b918df5cee4aabb0b12d41fdac4237/Mobile-Profit-Pro-Logo.png'
  ];
  for(const file of files)assert.ok((await stat(path.join(root,file))).size>0,`${file} is empty`);
});

test('public route graph points to the recovered local pages',async()=>{
  const optin=await readFile(path.join(root,'public','funnel.js'),'utf8');
  assert.match(optin,/\/apply-1/);
  assert.match(optin,/\/approved-mpp/);
  const approved=await readFile(path.join(root,'approved-mpp','index.html'),'utf8');
  assert.match(approved,/href=["']\/checkout/);
  const discount=await readFile(path.join(root,'approved-27-mpp','index.html'),'utf8');
  assert.match(discount,/\/checkout\?offer=discount/);
  const confirmation=await readFile(path.join(root,'thank-you','index.html'),'utf8');
  assert.match(confirmation,/Your Order Is Complete/);
  assert.equal(funnel.offers['/iiebooks1'].accept,'/thank-you');
  assert.equal(funnel.offers['/iiebooks1'].decline,'/thank-you');
});

test('recovered paid offer graph preserves every upsell and downsell',()=>{
  assert.deepEqual(
    Object.values(funnel.offers).map(({amount})=>amount),
    [97,79,147,110,29]
  );
  assert.equal(funnel.offers['/upgrade1-mpp1'].decline,'/upgrade2-mpp1');
  assert.equal(funnel.offers['/ecash-mpp1'].decline,'/ecash-mpp3');
});

test('browser one-click routing matches the recovered paid offer graph',async()=>{
  const client=await readFile(path.join(root,'public','funnel.js'),'utf8');
  for(const[route,offer]of Object.entries(funnel.offers)){
    assert.match(client,new RegExp(route.replaceAll('/','\\/')));
    assert.match(client,new RegExp(offer.key));
    assert.match(client,new RegExp(offer.accept.replaceAll('/','\\/')));
    assert.match(client,new RegExp(offer.decline.replaceAll('/','\\/')));
  }
});
