'use strict';

function attachScanner() {
  const fields=$('#fields');
  const manual=document.createElement('div');
  manual.append(...Array.from(fields.children).slice(1));
  const panel=document.createElement('div');
  panel.innerHTML='<div class="entry-tabs"><button type="button" aria-pressed="true">Manual</button>'+
    '<button type="button" aria-pressed="false">Scan receipt</button></div>'+
    '<div class="scanner" hidden><p>Photograph the receipt upright in good light. Include the store, date and final total.</p>'+
    '<button type="button" class="primary">Take photo</button><input type="file" accept="image/*" capture="environment" hidden>'+
    '<button type="button">Choose image</button><input type="file" accept="image/*" hidden>'+
    '<p role="status">Read on this device. The app never uploads or saves the photo.</p></div>'+
    '<p class="scan-review" role="status" hidden></p>';
  fields.append(panel,manual);
  const [type,scan,camera,gallery]=panel.querySelectorAll('button');
  const box=panel.querySelector('.scanner'), status=box.querySelector('[role=status]');
  const review=panel.querySelector('.scan-review'), submit=form.querySelector('[type=submit]');
  const hint=status.textContent;
  let job=0, worker, deadline;
  function stop() {
    ++job;
    clearTimeout(deadline);
    worker?.terminate();
    worker=null;
    camera.disabled=gallery.disabled=false;
  }
  function mode(scanning) {
    stop();
    status.textContent=hint;
    type.setAttribute('aria-pressed',String(!scanning));
    scan.setAttribute('aria-pressed',String(scanning));
    manual.hidden=submit.hidden=scanning;
    box.hidden=!scanning;
    review.hidden=scanning || !review.textContent;
    $('[role=alert]').textContent='';
    dialog.scrollTop=0;
  }
  type.onclick=()=>mode(false);
  scan.onclick=()=>mode(true);
  dialog.addEventListener('close',()=>{stop();submit.hidden=false;},{once:true});
  function retry() {
    stop();
    status.textContent='Could not read the photo. Try a smaller, clearer image or use Manual. Connect once to finish offline setup.';
  }
  function showDraft(result) {
    if(!result || (!result.amount && !result.name && !validDate(result.date))) return retry();
    const el=form.elements;
    el.amount.value=result.amount?(result.amount/100).toFixed(2):'';
    el.name.value=result.name;
    const hasDate=validDate(result.date);
    if(hasDate) el.date.value=result.date;
    const plans=activePlans(data,el.date.value.slice(0,7)).filter(p=>p.kind==='Expense');
    const recent=data.entries.findLast(e=>!e.skip && e.kind==='Expense' && e.name.toLowerCase()===result.name.toLowerCase());
    const categories=[...new Set([...plans.map(p=>p.name),'Other'])];
    const category=[filter,recent?.category].find(c=>categories.includes(c))||'Other';
    el.category.replaceChildren(...categories.map(c=>new Option(c,c,false,c===category)));
    el.kind.value='Expense';
    el.category.onchange=()=>{el.kind.value='Expense';};
    review.textContent='Review the amount, category, date and description before saving.'+
      (result.amount?'':' Enter the total manually.')+(hasDate?'':' Date unclear. Check the original date below.');
    mode(false);
  }
  async function readPhoto(file) {
    if(!file) return;
    stop();
    const id=job;
    const current=()=>id===job && dialog.open && panel.isConnected;
    camera.disabled=gallery.disabled=true;
    status.textContent='Reading receipt on this device…';
    deadline=setTimeout(retry,60000);
    try {
      if(!file.type.startsWith('image/') || file.type.includes('svg') || file.size>25000000) return retry();
      const bitmap=await createImageBitmap(file);
      const canvas=document.createElement('canvas');
      try {
        if(!current()) return;
        const scale=Math.min(2,1500/bitmap.width,3000/bitmap.height,Math.sqrt(3200000/(bitmap.width*bitmap.height)));
        const width=canvas.width=Math.round(bitmap.width*scale), height=canvas.height=Math.round(bitmap.height*scale);
        const ctx=canvas.getContext('2d',{alpha:false});
        ctx.fillStyle='white';
        ctx.fillRect(0,0,width,height);
        ctx.drawImage(bitmap,0,0,width,height);
        const rgba=ctx.getImageData(0,0,width,height).data;
        const pixels=new Uint8Array(width*height);
        for(let i=0,j=0;i<pixels.length;i++,j+=4) pixels[i]=(rgba[j]+2*rgba[j+1]+rgba[j+2])>>2;
        worker=new Worker('./receipt-worker.js');
        worker.onerror=event=>{event.preventDefault();if(current()) retry();};
        worker.onmessage=event=>{if(current()) showDraft(event.data);};
        worker.postMessage({width,height,pixels},[pixels.buffer]);
      } finally {
        bitmap.close();
        canvas.width=canvas.height=0;
      }
    } catch {if(current()) retry();}
  }
  for(const button of [camera,gallery]) {
    const picker=button.nextElementSibling;
    button.onclick=()=>picker.click();
    picker.onchange=event=>{
      event.stopPropagation();
      const file=picker.files[0];
      picker.value='';
      readPhoto(file);
    };
  }
}
