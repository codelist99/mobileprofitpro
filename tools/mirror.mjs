import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root=path.resolve(import.meta.dirname,'..');
const routes=[
  'optin-1','apply-1','processing-mpp1','approved-mpp','approved-27-mpp',
  'upgrade1-mpp1','upgrade2-mpp1','ecash-mpp1','ecash-mpp3','iiebooks1','disclaimer'
];
const origin='https://go.mobileprofitpro.com';
const replacements=new Map([
  ['https://rdr.mobileprofitpro.com/rdr/femTkQFfZj','/approved-mpp'],
  ['https://rdr.mobileprofitpro.com/rdr/WOOgXJMIoe','/checkout'],
  ['https://rdr.mobileprofitpro.com/rdr/8BCj7GbMm3','/approved-27-mpp'],
  ['https://www.checkout-ds24.com/product/638877','/checkout'],
  ['https://www.checkout-ds24.com/product/638888','/checkout?offer=discount'],
  ['https://go.mobileprofitpro.com/approved-mpp1','/approved-mpp'],
  ['https://go.mobileprofitpro.com/approved-27-mpp1','/approved-27-mpp'],
  ['https://go.mobileprofitpro.com/upgrade1-mpp1','/upgrade1-mpp1'],
  ['https://go.mobileprofitpro.com/upgrade2-mpp1','/upgrade2-mpp1'],
  ['https://go.mobileprofitpro.com/ecash-mpp1','/ecash-mpp1'],
  ['https://go.mobileprofitpro.com/ecash-mpp3','/ecash-mpp3'],
  ['https://go.mobileprofitpro.com/iiebooks1','/iiebooks1'],
  ['https://go.mobileprofitpro.com/processing-mpp1','/processing-mpp1'],
  ['https://go.mobileprofitpro.com/apply-1','/apply-1'],
  ['https://go.mobileprofitpro.com/apply-0','/apply-1'],
  ['https://go.mobileprofitpro.com/optin-1','/optin-1'],
  ['https://go.mobileprofitpro.com/optin','/optin-1'],
  ['https://go.mobileprofitpro.com/disclaimer','/disclaimer']
]);

const assetPaths=new Set();
assetPaths.add('/images/background.png');
assetPaths.add('/vendor.js');

function localizeAssets(source){
  const localized=source
    .replaceAll('//go.mobileprofitpro.com/','/')
    .replaceAll('https://go.mobileprofitpro.com/','/')
    .replaceAll('http://go.mobileprofitpro.com/','/');
  for(const match of localized.matchAll(/(?:src|href)=["'](\/(?!\/)(?:assets|hosted|images)\/[^"'#?]+|\/vendor\.js)/gi)){
    assetPaths.add(match[1]);
  }
  for(const match of localized.matchAll(/url\(["']?(\/(?!\/)(?:assets|hosted|images)\/[^)'"?#]+)["']?\)/gi)){
    assetPaths.add(match[1]);
  }
  return localized;
}

for(const route of routes){
  const response=await fetch(`${origin}/${route}`);
  if(!response.ok)throw Error(`${route}: HTTP ${response.status}`);
  let html=await response.text();
  for(const[from,to]of replacements)html=html.replaceAll(from,to);
  html=localizeAssets(html);
  html=html.replace(/\s*<script[^>]+src=["']\/assets\/(?:userevents\/application|pushcrew)\.js["'][^>]*><\/script>/gi,'');
  html=html.replace(/<\/body>/i,'<script src="/local/funnel.js" defer></script></body>');
  const directory=path.join(root,route);
  await mkdir(directory,{recursive:true});
  await writeFile(path.join(directory,'index.html'),html);
  console.log(`Mirrored /${route}`);
}

const downloaded=new Set();
while(assetPaths.size){
  const assetPath=assetPaths.values().next().value;
  assetPaths.delete(assetPath);
  if(downloaded.has(assetPath))continue;
  downloaded.add(assetPath);
  const response=await fetch(`${origin}${assetPath}`);
  if(!response.ok){
    console.warn(`Skipped ${assetPath}: HTTP ${response.status}`);
    continue;
  }
  const contentType=response.headers.get('content-type')||'';
  let body;
  if(/(?:text|javascript|json|css)/i.test(contentType)){
    body=localizeAssets(await response.text());
    if(assetPath.endsWith('.css')){
      for(const match of body.matchAll(/url\(["']?(\/(?!\/)[^)'"?#]+)["']?\)/gi))assetPaths.add(match[1]);
    }
  }else body=Buffer.from(await response.arrayBuffer());
  const target=path.join(root,assetPath.replace(/^\/+/,''));
  await mkdir(path.dirname(target),{recursive:true});
  await writeFile(target,body);
  console.log(`Downloaded ${assetPath}`);
}
