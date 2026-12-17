const base='https://go.mobileprofitpro.com/';
const roots=['oto','upsell','downsell','thankyou','thank-you','members','member','access','welcome','delivery','upgrade','upgrade-offer','special-offer'];
const qualifiers=['mpp','mpp1','mobile-profit-pro','mobileprofitpro','profit-pro'];
const candidates=new Set();
for(const root of roots){candidates.add(root);for(let n=1;n<=8;n++){candidates.add(`${root}${n}`);candidates.add(`${root}-${n}`)}for(const q of qualifiers){candidates.add(`${root}-${q}`);candidates.add(`${q}-${root}`);for(let n=1;n<=8;n++){candidates.add(`${root}${n}-${q}`);candidates.add(`${root}-${n}-${q}`);candidates.add(`${q}-${root}${n}`);candidates.add(`${q}-${root}-${n}`)}}}
const items=[...candidates];
for(let i=0;i<items.length;i+=12){await Promise.all(items.slice(i,i+12).map(async route=>{try{const response=await fetch(base+route,{redirect:'manual'});if(response.status===200)console.log(`${response.status}\t${route}\t${response.headers.get('content-length')||''}`)}catch{}}));}
