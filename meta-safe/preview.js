document.getElementById('interest-form').addEventListener('submit',event=>{
  event.preventDefault();
  const form=event.currentTarget;
  const error=form.querySelector('.form-error');
  if(!form.checkValidity()){
    error.hidden=false;
    form.reportValidity();
    return;
  }
  error.hidden=true;
  const params=new URLSearchParams({
    first_name:form.elements.first_name.value.trim(),
    email:form.elements.email.value.trim()
  });
  window.location.assign(`/apply-1?${params.toString()}`);
});
