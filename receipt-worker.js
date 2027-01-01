'use strict';

// Only static resources are opened. No image, filename or recognized text leaves this worker over the network.
async function recognize({width,height,pixels}) {
  importScripts('./tesseract-core-lstm.js');
  const asset=async name=>{
    const response=await caches.match(new URL(name,self.location.href).href);
    if(!response?.ok) throw Error();
    return new Uint8Array(await response.arrayBuffer());
  };
  const core=await TesseractCore({
    wasmBinary:await asset('./tesseract-core-lstm.wasm'),
    print:()=>{}, printErr:()=>{}
  });
  core.FS.writeFile('/eng.traineddata',await asset('./eng.traineddata'));
  const api=new core.TessBaseAPI();
  if(api.Init('/','eng',1)!==0) throw Error();
  const ptr=core._malloc(pixels.length);
  if(!ptr) throw Error();
  core.HEAPU8.set(pixels,ptr);
  api.SetImage(ptr,width,height,1,width);
  api.SetPageSegMode(6);
  return api.GetUTF8Text();
}

function receiptDate(line) {
  let m=line.match(/\b(20\d\d)[./-](\d{1,2})[./-](\d{1,2})\b/);
  if(m) return [m[1],m[2],m[3]];
  m=line.match(/\b(\d{1,2})[./-](\d{1,2})[./-](20\d\d|\d\d)\b/);
  if(m) {
    const [,a,b,y]=m;
    if(+a!==+b && +a<=12 && +b<=12) return;
    return [y.length===2?'20'+y:y,+a>12?b:a,+a>12?a:b];
  }
  m=line.match(/\b(?:(\d{1,2})[\s-]+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s-]+(?:(\d{1,2})[,\s-]+)?(20\d\d)\b/i);
  if(m && !!m[1]!==!!m[3]) return [m[4],String(1+'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(m[2].toLowerCase())),m[1]||m[3]];
}
function suggestions(text) {
  const lines=text.split(/\r?\n/).map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean);
  const name=lines.slice(0,4).find(s=>s.length<=65 && /^[a-z]/i.test(s) &&
    !/(receipt|invoice|welcome|thank you|cashier|terminal|customer|payment|subtotal|total|date|order|phone|tax|visa|debit|credit|account|www\.|https|@|\d{4}|\d[.,]\d\d\b)/i.test(s))||'';
  let amount=null, date='', rank=0;
  for(const s of lines) {
    const parts=receiptDate(s);
    if(!date && parts) date=parts.map(n=>n.padStart(2,'0')).join('-');
    const label=s.match(/^(?:[*#\s]*)(grand total|total(?: amount| due| paid)?|amount (?:paid|due)|balance due|net payable)\b/i);
    if(!label) continue;
    const rest=s.slice(label[0].length).trim();
    const price=rest.match(/^[:=*\s]*(?:(?:CAD|USD|EUR|GBP|AUD|[$£€])\s*)?(-?)\s*[$£€]?\s*(\d{1,3}(?:,\d{3})*|\d+)[.,](\d{2})(?:\s*(?:CAD|USD|EUR|GBP|AUD|[$£€*]))?$/i);
    if(!price) continue;
    const priority=/grand total|total due|total amount/i.test(label[1])?3:/balance due/i.test(label[1])?1:2;
    const value=Number(price[1]+price[2].replaceAll(',','')+price[3]);
    if(priority>=rank && value && Math.abs(value)<1e11) {rank=priority;amount=value;}
  }
  return {name,date,amount};
}
self.onmessage=async event=>{
  try {self.postMessage(suggestions(await recognize(event.data)));}
  catch {self.postMessage(null);}
  self.close();
};
