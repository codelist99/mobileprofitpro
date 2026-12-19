(()=>{
  if(window.__mppOfferTracking)return;window.__mppOfferTracking=true;
  const params=new URLSearchParams(location.search),attribution=Object.fromEntries(['aid','tid','utm_source','utm_campaign'].map(key=>[key,params.get(key)||localStorage.getItem(`mpp_${key}`)||'']));
  Object.entries(attribution).forEach(([key,value])=>value&&localStorage.setItem(`mpp_${key}`,value));
  let sessionId=sessionStorage.getItem('mpp_tracking_session');if(!sessionId){sessionId=crypto.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`;sessionStorage.setItem('mpp_tracking_session',sessionId)}
  const context={...attribution,session_id:sessionId,device:innerWidth<768?'Mobile':innerWidth<1100?'Tablet':'Desktop'},send=(type,extra={})=>fetch('/api/events',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type,page:location.pathname,...context,...extra}),keepalive:true}).catch(()=>{});
  send('page_view');
  if(location.pathname==='/checkout'){let started=false;document.addEventListener('focusin',event=>{if(!started&&event.target.matches('input,select')){started=true;send('checkout_start')}},true)}
})();
