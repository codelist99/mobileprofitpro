(()=>{
  const query=new URLSearchParams(location.search),withQuery=path=>query.toString()?`${path}?${query}`:path;
  const offers={
    '/upgrade1-mpp1':{product:'mpp-upgrade-97',accept:'/ecash-mpp1',decline:'/upgrade2-mpp1'},
    '/upgrade2-mpp1':{product:'mpp-upgrade-79',accept:'/ecash-mpp1',decline:'/ecash-mpp1'},
    '/ecash-mpp1':{product:'ecash-generator-147',accept:'/iiebooks1',decline:'/ecash-mpp3'},
    '/ecash-mpp3':{product:'ecash-generator-110',accept:'/iiebooks1',decline:'/iiebooks1'},
    '/iiebooks1':{product:'infinite-income-ebooks-29',accept:'/thank-you',decline:'/thank-you'}
  };
  if(location.pathname==='/optin-1'||location.pathname==='/optin-1/'){
    document.addEventListener('click',event=>{
      const target=event.target.closest('a,button');if(!target)return;
      const text=target.textContent.replace(/\s+/g,' ').trim();
      if(!/start|access|get|continue|submit|activate/i.test(text))return;
      const first=document.querySelector('[name="first_name"], [name="contact[first_name]"]')?.value?.trim()||'';
      const email=document.querySelector('[name="email"], [name="contact[email]"]')?.value?.trim()||'';
      const phone=document.querySelector('[name="phone"], [name="contact[phone]"]')?.value?.trim()||'';
      if(!email)return;
      event.preventDefault();event.stopImmediatePropagation();
      sessionStorage.setItem('mpp_lead',JSON.stringify({first_name:first,email,phone}));
      location.assign(withQuery('/apply-1'));
    },true);
  }
  if(location.pathname==='/processing-mpp1'||location.pathname==='/processing-mpp1/')setTimeout(()=>location.assign(withQuery('/approved-mpp')),3000);
  const route=location.pathname.replace(/\/$/,'')||'/',offer=offers[route];
  if(offer)document.addEventListener('click',async event=>{
    const target=event.target.closest('a,button');if(!target)return;const href=target.getAttribute('href')||'',label=target.textContent.replace(/\s+/g,' ').trim();
    const decline=/no thank|do not want|don't want|not a fan/i.test(label)||/answer\/no|cbur=d/i.test(href);
    const accept=/answer\/yes|cbur=a|digistore24\.com\/product\/514112|pay\.clickbank\.net/i.test(href)||/add .*order|yes[, ]|get all 3 passive/i.test(label);
    if(!decline&&!accept)return;event.preventDefault();event.stopImmediatePropagation();
    if(decline)return location.assign(withQuery(offer.decline));if(target.dataset.mppProcessing==='true')return;
    const previous=target.innerHTML;target.dataset.mppProcessing='true';target.setAttribute('aria-busy','true');target.style.pointerEvents='none';target.style.opacity='.72';target.innerHTML='PROCESSING…';
    try{const response=await fetch('/api/purchase',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({product:offer.product,tracking:window.MobileProfitProTracking?.context?.()||{consent:false}})}),data=await response.json();if(!response.ok)throw Error(data.error||'The upgrade could not be completed');window.MobileProfitProTracking?.purchase(data.purchase);location.assign(withQuery(data.next))}catch(error){target.innerHTML=previous;target.style.pointerEvents='';target.style.opacity='';delete target.dataset.mppProcessing;target.removeAttribute('aria-busy');alert(error.message)}
  },true);
})();
(()=>{
  if(window.__mppOfferTracking)return;window.__mppOfferTracking=true;
  const params=new URLSearchParams(location.search),attribution=Object.fromEntries(['aid','tid','utm_source','utm_campaign'].map(key=>[key,params.get(key)||localStorage.getItem(`mpp_${key}`)||'']));
  Object.entries(attribution).forEach(([key,value])=>value&&localStorage.setItem(`mpp_${key}`,value));
  let sessionId=sessionStorage.getItem('mpp_tracking_session');if(!sessionId){sessionId=crypto.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`;sessionStorage.setItem('mpp_tracking_session',sessionId)}
  const context={...attribution,session_id:sessionId,device:innerWidth<768?'Mobile':innerWidth<1100?'Tablet':'Desktop'},send=(url,data)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data),keepalive:true}).catch(()=>{});
  send('/api/events',{type:'page_view',page:location.pathname,...context});
  document.addEventListener('submit',event=>{const form=event.target,data=Object.fromEntries(new FormData(form)),email=data.email||data.Email||form.querySelector('input[type=email]')?.value,phone=data.phone||data.Phone||form.querySelector('input[type=tel]')?.value;if(email||phone)send('/api/leads',{...data,email,phone,landing_page:location.pathname,...attribution})},true);
})();
