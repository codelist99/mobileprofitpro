(()=>{
  'use strict';

  let pixelId='';
  const consentKey='mpp_meta_consent';
  const pendingKey='mpp_meta_pending_purchases';
  const sentPrefix='mpp_meta_purchase_sent:';
  if(window.__mppMetaPixelBooted)return;
  window.__mppMetaPixelBooted=true;

  let initialized=false;
  let initialization=null;
  let lastPage='';
  const pageKey=()=>`${location.pathname}${location.search}`;
  const readConsent=()=>{try{return localStorage.getItem(consentKey)}catch{return null}};
  const saveConsent=value=>{try{localStorage.setItem(consentKey,value)}catch{}};
  const removeBanner=()=>document.getElementById('mpp-cookie-consent')?.remove();
  const storageGet=key=>{try{return localStorage.getItem(key)}catch{return null}};
  const storageSet=(key,value)=>{try{localStorage.setItem(key,value);return true}catch{return false}};
  const storageRemove=key=>{try{localStorage.removeItem(key)}catch{}};
  const cookie=name=>document.cookie.split(';').map(value=>value.trim()).find(value=>value.startsWith(`${name}=`))?.slice(name.length+1)||'';

  function trackingContext(){
    if(readConsent()!=='granted'||navigator.globalPrivacyControl===true)return{consent:false};
    const fbclid=new URLSearchParams(location.search).get('fbclid');
    return{
      consent:true,
      eventSourceUrl:location.href,
      fbp:cookie('_fbp'),
      fbc:cookie('_fbc')||(fbclid?`fb.1.${Date.now()}.${fbclid}`:'')
    };
  }

  function validPurchase(receipt){
    if(!receipt||typeof receipt!=='object')return null;
    const transactionId=String(receipt.transactionId||'').trim();
    const amount=Number(receipt.amount);
    const currency=String(receipt.currency||'').trim().toUpperCase();
    const productId=String(receipt.productId||'').trim();
    const productName=String(receipt.productName||'').trim();
    return transactionId&&Number.isFinite(amount)&&amount>0&&currency&&productId&&productName?{transactionId,amount,currency,productId,productName}:null;
  }

  function pendingPurchases(){
    try{const value=JSON.parse(storageGet(pendingKey)||'[]');return Array.isArray(value)?value:[]}catch{return[]}
  }

  function clearPending(){storageRemove(pendingKey)}

  function sendPurchase(receipt){
    const purchase=validPurchase(receipt);
    if(!purchase||!initialized||readConsent()!=='granted'||navigator.globalPrivacyControl===true)return false;
    const sentKey=`${sentPrefix}${purchase.transactionId}`;
    if(storageGet(sentKey)==='1')return false;
    storageSet(sentKey,'1');
    window.fbq('track','Purchase',{
      value:purchase.amount,
      currency:purchase.currency,
      content_ids:[purchase.productId],
      content_name:purchase.productName,
      content_type:'product',
      transaction_id:purchase.transactionId
    },{eventID:purchase.transactionId});
    return true;
  }

  function flushPurchases(){
    const queued=pendingPurchases();
    clearPending();
    for(const purchase of queued)sendPurchase(purchase);
  }

  function trackPurchase(receipt){
    const purchase=validPurchase(receipt);
    if(!purchase||navigator.globalPrivacyControl===true||readConsent()==='declined')return false;
    if(storageGet(`${sentPrefix}${purchase.transactionId}`)==='1')return false;
    if(initialized&&readConsent()==='granted')return sendPurchase(purchase);
    const queued=pendingPurchases().filter(item=>item?.transactionId!==purchase.transactionId);
    queued.push(purchase);
    storageSet(pendingKey,JSON.stringify(queued.slice(-50)));
    return true;
  }

  function trackPageView(){
    if(!initialized)return;
    const current=pageKey();
    if(current===lastPage)return;
    lastPage=current;
    window.fbq('track','PageView');
  }

  async function initialize(){
    if(initialized||navigator.globalPrivacyControl===true)return;
    if(initialization)return initialization;
    initialization=(async()=>{
      const response=await fetch('/api/meta-config',{credentials:'same-origin'});
      if(!response.ok)throw Error('Tracking configuration unavailable');
      const config=await response.json();
      if(!/^\d+$/.test(String(config.pixelId||'')))throw Error('Tracking configuration invalid');
      pixelId=String(config.pixelId);
    // Official Meta Pixel base loader, loaded only after cookie consent.
    !function(f,b,e,v,n,t,s){
      if(f.fbq)return;
      n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};
      if(!f._fbq)f._fbq=n;
      n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];
      t=b.createElement(e);t.async=!0;t.src=v;
      s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s);
    }(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
    window.fbq('init',pixelId);
    initialized=true;
    trackPageView();
    flushPurchases();
    })().catch(()=>{}).finally(()=>{initialization=null});
    return initialization;
  }

  function showConsent(){
    if(document.getElementById('mpp-cookie-consent'))return;
    const banner=document.createElement('aside');
    banner.id='mpp-cookie-consent';
    banner.setAttribute('role','dialog');
    banner.setAttribute('aria-label','Cookie preferences');
    banner.innerHTML='<p>We use optional cookies to measure website visits and improve our advertising. You can allow or decline these cookies.</p><div><button type="button" data-consent="declined">Decline</button><button type="button" data-consent="granted">Allow cookies</button></div>';
    Object.assign(banner.style,{position:'fixed',zIndex:'2147483647',left:'16px',right:'16px',bottom:'16px',maxWidth:'760px',margin:'auto',padding:'16px 18px',borderRadius:'10px',background:'#fff',color:'#17213a',boxShadow:'0 8px 32px rgba(0,0,0,.28)',font:'15px/1.4 Arial,sans-serif',display:'flex',alignItems:'center',gap:'16px'});
    Object.assign(banner.querySelector('p').style,{margin:'0',flex:'1'});
    Object.assign(banner.querySelector('div').style,{display:'flex',gap:'8px',flexWrap:'wrap'});
    banner.querySelectorAll('button').forEach(button=>Object.assign(button.style,{border:'1px solid #1b4f9c',borderRadius:'6px',padding:'9px 13px',background:button.dataset.consent==='granted'?'#1b4f9c':'#fff',color:button.dataset.consent==='granted'?'#fff':'#1b4f9c',font:'bold 14px Arial,sans-serif',cursor:'pointer'}));
    banner.addEventListener('click',event=>{
      const choice=event.target.closest('[data-consent]')?.dataset.consent;
      if(!choice)return;
      saveConsent(choice);
      removeBanner();
      if(choice==='granted')initialize();
      else clearPending();
    });
    document.body.appendChild(banner);
  }

  function boot(){
    const consent=readConsent();
    if(navigator.globalPrivacyControl===true){clearPending();return}
    if(consent==='granted')return initialize();
    if(consent==='declined'){clearPending();return}
    showConsent();
  }

  const notifyNavigation=()=>queueMicrotask(trackPageView);
  for(const method of ['pushState','replaceState']){
    const original=history[method];
    history[method]=function(...args){
      const result=original.apply(this,args);
      notifyNavigation();
      return result;
    };
  }
  addEventListener('popstate',notifyNavigation);

  window.MobileProfitProPrivacy={
    allow(){saveConsent('granted');removeBanner();initialize()},
    decline(){saveConsent('declined');removeBanner();clearPending()},
    reset(){try{localStorage.removeItem(consentKey)}catch{};if(document.readyState!=='loading')showConsent()}
  };
  window.MobileProfitProTracking={purchase:trackPurchase,context:trackingContext};

  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});
  else boot();
})();
