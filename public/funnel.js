(()=>{
  const query=new URLSearchParams(location.search),withQuery=path=>query.toString()?`${path}?${query}`:path;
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
})();
