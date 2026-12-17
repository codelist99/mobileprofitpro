import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const root=path.resolve(import.meta.dirname,'..');
const routes=['optin-1','apply-1','processing-mpp1','approved-mpp','approved-27-mpp','disclaimer'];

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
});
