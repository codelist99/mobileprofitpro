import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=path.dirname(fileURLToPath(import.meta.url)),port=Number(process.env.PORT||3000);
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml'};
const json=(res,status,payload)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(payload))};
async function handler(req,res){
  try{
    const url=new URL(req.url,`http://${req.headers.host||'localhost'}`),rewritten=url.searchParams.get('__path');if(rewritten)url.pathname='/'+rewritten.replace(/^\//,'');let rel=decodeURIComponent(url.pathname);
    if(rel==='/'){res.writeHead(307,{location:`/optin-1${url.search}`});return res.end()}
    if(rel==='/checkout'||rel==='/checkout/')return json(res,503,{error:'Checkout gateway is being connected; no charge was attempted.'});
    if(rel.startsWith('/local/'))rel='/public/'+rel.slice(7);
    else if(!path.extname(rel))rel=rel.replace(/\/$/,'')+'/index.html';
    const file=path.resolve(root,'.'+rel);if(!file.startsWith(root))return json(res,403,{error:'Forbidden'});
    const info=await stat(file);if(!info.isFile())throw Error('Not found');
    res.writeHead(200,{'content-type':types[path.extname(file)]||'application/octet-stream','cache-control':path.extname(file)==='.html'?'no-store':'public, max-age=300'});createReadStream(file).pipe(res);
  }catch{return json(res,404,{error:'Not found'})}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))http.createServer(handler).listen(port,()=>console.log(`Mobile Profit Pro listening on ${port}`));
export default handler;
