'use strict';
const $=id=>document.getElementById(id), money=n=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(n/100), date=s=>new Date(s).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/London'});
let db, member=null, accounts=[], account=null, entries=[], shown=30, selected=null, busy=false, generation=0, activeUser=null;
const pending=new Map();
let receiptOnly=false, ledgerLoaded=false;
let receipts=new Set(), receiptLookupOK=false, receiptURL=null;
const receiptPath=(aid,id)=>aid+'/'+id+'.jpg';
function closeReceipt(){if($('receiptDialog').open)$('receiptDialog').close();if(receiptURL){URL.revokeObjectURL(receiptURL);receiptURL=null;}$('receiptImage').removeAttribute('src');}
$('closeReceipt').onclick=closeReceipt;
$('receiptDialog').addEventListener('close',()=>{if(receiptURL){URL.revokeObjectURL(receiptURL);receiptURL=null;}$('receiptImage').removeAttribute('src');});
async function preparePhoto(file){
  if(!file)return null;
  if(file.size>25000000)throw Error('Please choose a photo smaller than 25 MB.');
  const url=URL.createObjectURL(file);
  try{const img=new Image();img.src=url;await img.decode();const scale=Math.min(1,2400/Math.max(img.naturalWidth,img.naturalHeight));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);for(const quality of [.88,.75,.60]){const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));if(blob&&blob.size<=3000000)return blob;}throw Error('Photo is too large. Please choose a smaller image.');}catch(e){throw Error('Could not prepare receipt photo. Try a JPEG or PNG image, or save without a photo and attach it later.');}finally{URL.revokeObjectURL(url);}
}
async function uploadPhoto(aid,id,blob){const {error}=await db.storage.from('float-receipts').upload(receiptPath(aid,id),blob,{contentType:'image/jpeg',cacheControl:'0',upsert:false});if(error)throw error;}
async function viewReceipt(e){if(busy)return;const g=generation;setBusy(true);try{const {data,error}=await db.auth.getSession();if(error||!data.session)throw Error('Please sign in again.');const cfg=window.FLOAT_CONFIG;const res=await fetch(cfg.url.replace(/\/$/,'')+'/storage/v1/object/authenticated/float-receipts/'+receiptPath(e.account_id,e.id),{headers:{Authorization:'Bearer '+data.session.access_token,apikey:cfg.key},cache:'no-store'});if(!res.ok)throw Error('Receipt unavailable or access denied.');const blob=await res.blob();if(g!==generation||account?.id!==e.account_id)return;closeReceipt();receiptURL=URL.createObjectURL(blob);$('receiptImage').src=receiptURL;$('receiptDialog').showModal();}catch(err){status(err.message,true);}finally{setBusy(false);}}
function attachLater(e){if(busy)return;const input=document.createElement('input');input.type='file';input.accept='image/*';input.onchange=()=>{const file=input.files[0];if(!file||account?.id!==e.account_id)return;manage(async()=>{const blob=await preparePhoto(file);await uploadPhoto(e.account_id,e.id,blob);await load();},'Receipt attached.');};input.click();}

function status(msg='',err=false){const labels={'Administrator access required':'Funder access required','Administrators already have access to all accounts':'Funders already have access to all accounts','Create this carer login in Supabase Authentication first':'Create this spender login in Supabase Authentication first'};$('status').textContent=Object.hasOwn(labels,msg)?labels[msg]:msg;$('status').hidden=!msg;$('status').classList.toggle('error',err);}
function setBusy(v){busy=v;document.querySelectorAll('button, #accountSelect').forEach(b=>b.disabled=v);}
function parsePence(value){const s=value.trim();if(!/^\d{1,6}(?:\.\d{1,2})?$/.test(s))throw Error('Enter a valid amount, e.g. 8.50.');const [whole,frac='']=s.split('.');const n=Number(whole)*100+Number(frac.padEnd(2,'0'));if(n<1||n>10000000)throw Error('Enter an amount between £0.01 and £100,000.');return n;}
function safeText(tag,txt,cls){const node=document.createElement(tag);node.textContent=txt;if(cls)node.className=cls;return node;}
function setViewRole(role){const root=document.documentElement;if(role==='admin'||role==='carer')root.dataset.view=role==='admin'?'funder':'spender';else delete root.dataset.view;document.querySelector('meta[name="theme-color"]').content=getComputedStyle(root).getPropertyValue('--bg').trim();}
function showLogin(){$('expenseForm').reset();setViewRole(null);$('forgotPanel').hidden=true;$('resetPanel').hidden=true;$('forgotForm').reset();$('resetForm').reset();$('changeForm').reset();resetFunding();$('passwordDetails').open=false;receiptOnly=false;ledgerLoaded=false;$('bottomNav').hidden=true;syncReceiptFile();closeReceipt();$('receiptFile').value='';syncReceiptFile();receipts.clear();receiptLookupOK=false;generation++;activeUser=null;member=null;accounts=[];account=null;entries=[];pending.clear();$('accountSelect').replaceChildren();$('accountContent').hidden=true;$('carerList').replaceChildren();setAssignOpen(false);$('manualExpense').open=false;$('app').hidden=true;$('login').hidden=false;$('logout').hidden=true;$('entries').replaceChildren();$('recentEntries').replaceChildren();$('balance').textContent='—';$('recentEntries').replaceChildren();setNav('Dashboard');if($('reverseDialog').open)$('reverseDialog').close();}
const fundingLabels={bank:'Bank transfer',cash:'Cash',other:'Other'};
function syncFunding(){const method=$('fundingMethod').value;const configs={bank:['Bank transfer reference (optional)','e.g. Shopping float'],cash:['Source of cash (optional)','e.g. ATM withdrawal'],other:['Funding details (optional)','Describe how the funds were provided']};const config=configs[method];$('fundingDetails').hidden=!config;$('fundingDetail').disabled=!config;if(config){$('fundingDetailLabel').textContent=config[0];$('fundingDetail').placeholder=config[1];}}
function resetFunding(){$('topupForm').reset();syncFunding();}
function fundingDescription(method,detail,notes){if(!Object.hasOwn(fundingLabels,method))throw Error('Choose a method of funding.');const labels={bank:'Reference',cash:'Source',other:'Details'};return ['[Funding: '+fundingLabels[method]+']',detail.trim()?labels[method]+': '+detail.trim():'',notes.trim()?'Notes: '+notes.trim():''].filter(Boolean).join(' · ');}
function fundingInfo(e){if(e.kind!=='topup')return {method:'',description:e.description};const match=/^\[Funding: (Bank transfer|Cash|Other)\](?: · (.*))?$/s.exec(e.description);return match?{method:match[1],description:match[2]||'Funds provided'}:{method:'Not recorded',description:e.description};}
$('fundingMethod').addEventListener('change',()=>{$('fundingDetail').value='';syncFunding();});syncFunding();
function render(){const balance=entries.reduce((s,e)=>s+e.amount_pence,0);$('balance').textContent=money(balance);const topups=new Set(entries.filter(e=>e.kind==='topup').map(e=>e.id));$('floatProvided').textContent='Float provided: '+money(entries.reduce((s,e)=>s+(e.kind==='topup'||(e.kind==='reversal'&&topups.has(e.reverses))?e.amount_pence:0),0));$('low').hidden=balance>=2000;$('low').textContent=balance<0?'Spending exceeds the recorded float.':'Low balance – please let your funder know.';$('updated').textContent='Updated '+new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});const visible=receiptOnly?entries.filter(e=>e.kind==='expense'&&receipts.has(e.id)):entries;$('allHistory').hidden=!receiptOnly;$('summary').textContent=receiptOnly?(!receiptLookupOK?'Receipt list unavailable. Refresh to retry.':visible.length+' receipt'+(visible.length===1?'':'s')):entries.length+' transaction'+(entries.length===1?'':'s');const root=$('entries');root.replaceChildren();const reversed=new Set(entries.filter(e=>e.reverses).map(e=>e.reverses));for(const e of visible.slice(0,shown)){const row=document.createElement('div');row.className='entry';const left=document.createElement('div');const funding=fundingInfo(e);left.append(safeText('div',funding.description,'description'));if(funding.method)left.append(safeText('div','Funding method: '+funding.method,'entry-author'));left.append(safeText('div',`${e.kind==='topup'?'Funds recorded by':e.kind==='reversal'?'Correction recorded by':'Expense recorded by'}: ${e.entered_name}`,'entry-author'),safeText('small',`${date(e.created_at)}${reversed.has(e.id)?' · Reversed':''}`));if(e.kind==='expense'&&receiptLookupOK){const has=receipts.has(e.id);if(has||member.role==='admin'||e.entered_by===activeUser){const photo=safeText('button',has?'View receipt':'Photograph receipt','link');photo.type='button';photo.onclick=()=>has?viewReceipt(e):attachLater(e);left.append(document.createElement('br'),photo);}}if(member.role==='admin'&&e.kind!=='reversal'&&!reversed.has(e.id)){const b=safeText('button','Reverse','link');b.type='button';b.onclick=()=>{selected=e;$('reverseOriginal').textContent=e.description+' · '+money(e.amount_pence);$('reason').value='';$('reverseDialog').showModal();};left.append(document.createElement('br'),b);}row.append(left,safeText('div',(e.amount_pence>0?'+':'')+money(e.amount_pence),'amount '+(e.amount_pence>0?'positive':'negative')));root.append(row);}if(!visible.length)root.append(safeText('p',receiptOnly?'No receipts to display.':'No transactions yet.','sub'));$('more').hidden=visible.length<=shown;renderRecent();}
async function load(){if(!account)return;const g=generation, aid=account.id;const all=[];for(let start=0;;start+=500){const {data,error}=await db.from('float_ledger').select('*').eq('account_id',aid).order('created_at',{ascending:false}).order('id',{ascending:false}).range(start,start+499);if(error)throw error;all.push(...data);if(data.length<500)break;}if(g!==generation||account?.id!==aid)return;entries=[...new Map(all.map(e=>[e.id,e])).values()];const {data:photos,error:photoError}=await db.rpc('list_float_receipts',{p_account:aid});if(g!==generation||account?.id!==aid)return;receiptLookupOK=!photoError;receipts=new Set((photos||[]).map(p=>p.entry_id));ledgerLoaded=true;render();if(photoError)$('summary').textContent+=' · Receipt list unavailable; refresh to retry.';}
async function rpc(name,args={}){const {data,error}=await db.rpc(name,args);if(error)throw error;return data;}
async function loadAccounts(preferred=account?.id){const g=generation;const data=await rpc('list_float_accounts');if(g!==generation)return;accounts=data||[];const select=$('accountSelect');select.replaceChildren();for(const a of accounts){const opt=document.createElement('option');opt.value=a.id;opt.textContent=a.name+' ('+money(Number(a.balance_pence))+')';select.append(opt);}const admin=member?.role==='admin';$('accountTotal').textContent=admin?'Total across all accounts: '+money(accounts.reduce((s,a)=>s+Number(a.balance_pence),0)):'';$('accountPanel').hidden=false;$('noAccounts').hidden=accounts.length>0;select.hidden=!accounts.length;select.previousElementSibling.hidden=!accounts.length;const next=accounts.find(a=>a.id===preferred)||accounts[0];if(next)await selectAccount(next.id);else{account=null;entries=[];ledgerLoaded=false;$('accountContent').hidden=true;}}
async function selectAccount(id){const next=accounts.find(a=>a.id===id);if(!next)return;const changed=account?.id!==id;account=next;$('currentAccountName').textContent=next.name;$('accountSelect').value=id;$('accountContent').hidden=false;$('renameName').value=next.name;if(changed){receiptOnly=false;ledgerLoaded=false;if($('app').dataset.screen!=='Accounts')setNav('Dashboard');$('floatProvided').textContent='';closeReceipt();$('receiptFile').value='';syncReceiptFile();receipts.clear();receiptLookupOK=false;entries=[];shown=30;selected=null;$('entries').replaceChildren();$('balance').textContent='—';$('expenseAmount').value='';$('expenseDesc').value='';resetFunding();$('carerName').value='';$('carerEmail').value='';$('carerList').replaceChildren();setAssignOpen(false);$('manualExpense').open=false;if($('reverseDialog').open)$('reverseDialog').close();}await load();if(member?.role==='admin')await loadCarers(id);}
function setAssignOpen(open){$('assignForm').hidden=!open;$('toggleAssign').setAttribute('aria-expanded',String(open));$('toggleAssign').textContent=open?'Cancel':($('spenderCount').dataset.count==='0'?'+ Add a spender':'+ Add another spender');if(!open)$('assignForm').reset();}
$('toggleAssign').onclick=()=>setAssignOpen($('assignForm').hidden);
function configureRole(isAdmin){const panel=$('expensePanel'),form=$('expenseForm'),manual=$('manualExpense');panel.classList.toggle('manual-expense',isAdmin);manual.hidden=!isAdmin;manual.open=false;$('expenseHeading').hidden=isAdmin;$('expenseDescriptionLabel').textContent=isAdmin?'Expense details':'What did you buy?';$('saveExpense').textContent=isAdmin?'Save manual expense':'Save expense';if(isAdmin){manual.append(form);$('historyPanel').after(panel);$('accessPanel').before($('admin'));}else{panel.append(form);$('historyPanel').before(panel);}$('primaryLabel').textContent=isAdmin?'Add funds':'Record expense';$('quickAccounts').lastChild.textContent=isAdmin?'Accounts & access':'My accounts';setAssignOpen(false);}
async function loadCarers(id){const g=generation;const data=await rpc('list_float_carers',{p_account:id});if(g!==generation||account?.id!==id)return;const root=$('carerList');root.replaceChildren();$('spenderCount').dataset.count=String(data?.length||0);$('spenderCount').textContent=(data?.length||0)+' active';if($('assignForm').hidden)setAssignOpen(false);for(const c of data||[]){const row=document.createElement('div');row.className='spender-card';const header=document.createElement('div');header.className='row';const label=document.createElement('div');label.style.minWidth='0';label.append(safeText('div',c.display_name,'spender-name'),safeText('small',c.email),safeText('div','✓ Access granted','access-granted'));const b=safeText('button','Remove access','link');b.type='button';b.onclick=()=>{if(confirm('Remove '+c.display_name+' from this account?'))manage(async()=>{await rpc('remove_float_carer',{p_account:id,p_user:c.user_id});await loadCarers(id);},'Access removed.');};header.append(label,b);row.append(header);root.append(row);}if(!data?.length)root.append(safeText('p','No spenders have access yet.','sub'));}
async function manage(fn,message){if(busy||!member)return;setBusy(true);try{await fn();status(message);}catch(e){status(e.message,true);}finally{setBusy(false);}}
$('refreshAccounts').onclick=()=>manage(()=>loadAccounts(account?.id),'Accounts refreshed.');
$('accountSelect').onchange=()=>manage(()=>selectAccount($('accountSelect').value),'Account opened.');
$('createForm').onsubmit=e=>{e.preventDefault();manage(async()=>{const id=await rpc('create_float_account',{p_name:$('accountName').value});$('accountName').value='';await loadAccounts(id);},'New account created.');};
$('renameForm').onsubmit=e=>{e.preventDefault();manage(async()=>{await rpc('rename_float_account',{p_account:account.id,p_name:$('renameName').value});await loadAccounts(account.id);},'Account renamed.');};
$('assignForm').onsubmit=e=>{e.preventDefault();manage(async()=>{await rpc('assign_float_carer',{p_account:account.id,p_email:$('carerEmail').value,p_name:$('carerName').value});$('carerEmail').value='';$('carerName').value='';await loadCarers(account.id);setAssignOpen(false);},'Spender access granted.');};
async function openSession(session){if(!session){showLogin();return;}if(activeUser===session.user.id&&member)return;const g=++generation;setViewRole(null);activeUser=session.user.id;$('login').hidden=true;$('logout').hidden=false;const {data,error}=await db.from('float_members').select('display_name,role').eq('user_id',session.user.id).maybeSingle();if(g!==generation)return;if(error||!data){$('app').hidden=true;status(error?.message||'This account has not been authorised by a funder.',true);return;}member=data;$('createPanel').hidden=data.role!=='admin';$('accessPanel').hidden=data.role!=='admin';$('who').textContent='Hello, '+data.display_name;$('topupRecorder').textContent='Recorded by: '+data.display_name;$('role').textContent=data.role==='admin'?'Funder':'Spender';setViewRole(data.role);$('admin').hidden=data.role!=='admin';$('export').hidden=data.role!=='admin';configureRole(data.role==='admin');$('app').hidden=false;$('bottomNav').hidden=false;setNav('Dashboard');status();try{await loadAccounts();}catch(e){status('Could not load accounts: '+e.message,true);}}
async function save(kind,pence,desc,reverses=null,file=null){if(busy||!member||!account)return false;desc=desc.trim();if(!desc)throw Error('Please enter a description.');const signature=JSON.stringify([account.id,kind,pence,desc,reverses]);let id=pending.get(signature);if(!id){id=crypto.randomUUID();pending.set(signature,id);}const aid=account.id;setBusy(true);status('Saving…');try{let photo=null;if(file){try{photo=await preparePhoto(file);}catch(e){status(e.message,true);return false;}}const {error}=await db.rpc('record_float_entry',{p_account:account.id,p_id:id,p_kind:kind,p_pence:pence,p_description:desc,p_reverses:reverses});if(error)throw error;pending.delete(signature);let photoError=false;if(photo){try{await uploadPhoto(aid,id,photo);}catch(e){photoError=true;}}try{await loadAccounts(aid);status(photoError?'Expense saved, but receipt upload could not be confirmed. Check the transaction history and use Photograph receipt if needed.':kind==='expense'?(photo?'Expense and receipt saved.':'Expense saved.'):kind==='topup'?'Funds added.':'Correction saved.',photoError);}catch(e){status('Transaction saved, but the balance could not refresh. Press Refresh and check the receipt if one was selected.',true);}return true;}catch(e){status('Could not confirm the save: '+e.message+' Check the history before changing the details or trying again.',true);return false;}finally{setBusy(false);}}
function bindForm(form,kind,amount,desc){$(form).addEventListener('submit',async e=>{e.preventDefault();if(kind==='expense'&&!busy)resetOCR();try{if(await save(kind,parsePence($(amount).value),$(desc).value,null,kind==='expense'?$('receiptFile').files[0]:null)){ $(amount).value='';if(kind==='expense'){$(desc).value='';$('receiptFile').value='';syncReceiptFile();}}}catch(e){status(e.message,true);}});}
bindForm('expenseForm','expense','expenseAmount','expenseDesc');
$('topupForm').addEventListener('submit',async e=>{e.preventDefault();if(busy||member?.role!=='admin')return;try{const desc=fundingDescription($('fundingMethod').value,$('fundingDetail').value,$('topupDesc').value);if(desc.length>500)throw Error('Please shorten the funding details or notes.');if(await save('topup',parsePence($('topupAmount').value),desc))resetFunding();}catch(e){status(e.message,true);}});
$('reverseForm').onsubmit=async e=>{e.preventDefault();if(selected)try{if(await save('reversal',null,$('reason').value,selected.id))$('reverseDialog').close();}catch(e){status(e.message,true);}};$('cancelReverse').onclick=()=>$('reverseDialog').close();
$('refresh').onclick=async()=>{if(busy)return;setBusy(true);try{await loadAccounts(account?.id);status('Balance refreshed.');}catch(e){status(e.message,true);}finally{setBusy(false);}};$('more').onclick=()=>{shown+=30;render();};
function csvCell(v){let s=String(v??'');if(/^[\s\u0000-\u001f]*[=+\-@]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';}
$('export').onclick=async()=>{if(member?.role!=='admin'||busy)return;setBusy(true);try{await load();const rows=[['Date (UK)','Type','Funding method','Description','Amount GBP','Entered by','Transaction ID','Reverses ID','Receipt file'].map(csvCell).join(',')];for(const e of [...entries].reverse())rows.push([csvCell(date(e.created_at)),csvCell(e.kind),csvCell(fundingInfo(e).method),csvCell(fundingInfo(e).description),(e.amount_pence/100).toFixed(2),csvCell(e.entered_name),csvCell(e.id),csvCell(e.reverses),csvCell(receiptLookupOK?(receipts.has(e.id)?receiptPath(e.account_id,e.id):''):'Unknown')].join(','));const url=URL.createObjectURL(new Blob(['\uFEFF'+rows.join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='uspender-'+account.name.replace(/[^a-z0-9_-]+/gi,'-')+'-'+new Date().toISOString().slice(0,10)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);status('Statement downloaded.');}catch(e){status(e.message,true);}finally{setBusy(false);}};
$('loginForm').onsubmit=async e=>{e.preventDefault();if(busy)return;if(!db){status('Setup required: configure the new Supabase project first.',true);return;}setBusy(true);status('Signing in…');try{const {data,error}=await db.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error)throw error;$('password').value='';await openSession(data.session);}catch(e){status(e.message,true);}finally{setBusy(false);}};
$('logout').onclick=async()=>{try{const {error}=await db.auth.signOut();if(error)throw error;showLogin();status();}catch(e){status(e.message,true);}};

// Receipt OCR: suggestions only. No ledger or storage writes happen here.
function parseReceiptText(text){
  const lines=String(text||'').split(/\r?\n/).map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean);
  const candidates=[];
  const valueRE=/(?<![\d.,-])(?:£\s*)?(\d{1,3}(?:,\d{3})+|\d{1,6})[.,](\d{2})(?!\d)/g;
  const labelRE=/^(?:[£*\s]*)(?:(?:grand|final|bill|receipt|net|order)\s+total|total(?:\s+(?:due|payable|amount|incl(?:uding)?\.?\s+vat))?|amount\s+(?:due|payable)|to\s+pay)\b\s*[:=\-£*\s]*/i;
  for(let i=0;i<lines.length;i++){
    const label=lines[i].match(labelRE);if(!label)continue;
    const rest=lines[i].slice(label[0].length);
    if(/^(?:savings?|discount|vat|tax|items?|change|cash|card|paid|before|excluding|excl|refund|tendered)\b/i.test(rest))continue;
    let source=rest;
    if(!source.trim()&&i+1<lines.length&&/^\s*£?\s*\d[\d,.]*\s*$/.test(lines[i+1]))source=lines[i+1];
    const matches=[...source.matchAll(valueRE)];
    if(matches.length!==1||/\b(?:EUR|USD|CHF)\b|€|\$|%/.test(source))continue;
    const m=matches[0],n=Number(m[1].replace(/,/g,''))*100+Number(m[2]);
    if(n>=1&&n<=10000000)candidates.push(n);
  }
  const unique=[...new Set(candidates)];
  let receiptDate='';
  for(const line of lines){
    const m=line.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4}|\d{2})\b/);if(!m)continue;
    const d=+m[1],mo=+m[2],y=m[3].length===2?2000+(+m[3]):+m[3];const dt=new Date(Date.UTC(y,mo-1,d));
    if(y>=2000&&y<=2099&&dt.getUTCDate()===d&&dt.getUTCMonth()===mo-1&&dt.getUTCFullYear()===y){receiptDate=`${String(d).padStart(2,'0')}/${String(mo).padStart(2,'0')}/${y}`;break;}
  }
  const merchant=lines.slice(0,8).find(s=>s.length>=3&&s.length<=65&&/[a-z]{2}/i.test(s)&&!/^\s*(?:welcome|thank|receipt|tax invoice|invoice|vat|tel|phone|www\.|https?:|date|time|table|order|cashier|store no|transaction|customer|sale|duplicate|copy|\d)/i.test(s)&&!/[£$€@]|\d{2,}|\b(?:street|road|avenue|postcode)\b/i.test(s))||'';
  return {amount:unique.length===1?(unique[0]/100).toFixed(2):'',merchant,receiptDate,ambiguous:unique.length>1};
}
let ocrLibraryPromise=null,ocrJob=null,ocrResult=null,ocrFile=null;
function loadOCRLibrary(){
  if(window.Tesseract?.createWorker)return Promise.resolve(window.Tesseract);
  if(ocrLibraryPromise)return ocrLibraryPromise;
  ocrLibraryPromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src='https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js';script.referrerPolicy='no-referrer';
    let timer;const fail=()=>{clearTimeout(timer);script.remove();reject(Error('Could not load the receipt scanner. Check your internet connection and try again.'));};
    script.onload=()=>{clearTimeout(timer);if(window.Tesseract?.createWorker)resolve(window.Tesseract);else fail();};script.onerror=fail;timer=setTimeout(fail,30000);document.head.append(script);
  }).catch(e=>{ocrLibraryPromise=null;throw e;});return ocrLibraryPromise;
}
function stopOCRWorker(job){if(job?.worker){const worker=job.worker;job.worker=null;Promise.resolve(worker.terminate()).catch(()=>{});}}
function ocrCurrent(job){return ocrJob===job&&job.g===generation&&job.aid===account?.id&&job.file===$('receiptFile').files[0]&&!!member;}
function setOCRMessage(message){$('ocrMessage').textContent=message;}
function cancelOCR(message=''){
  const job=ocrJob;ocrJob=null;if(job){clearTimeout(job.timer);job.controller?.abort();stopOCRWorker(job);}
  $('cancelOCR').hidden=true;$('scanReceipt').hidden=!$('receiptFile').files[0];$('scanAIReceipt').hidden=!$('receiptFile').files[0];$('aiPrivacy').hidden=!$('receiptFile').files[0];setOCRMessage(message);
}
function resetOCR(){cancelOCR();ocrResult=null;ocrFile=null;$('ocrReview').hidden=true;$('ocrRaw').textContent='';$('ocrAmount').value='';$('ocrMerchant').value='';$('ocrDate').value='';$('ocrTextDetails').open=false;$('ocrTextDetails').hidden=false;$('aiReviewDetails').hidden=true;$('aiDescription').value='';$('aiEvidence').textContent='';$('aiMetrics').textContent='';$('applyOCR').hidden=false;$('dismissOCR').textContent='Continue manually';}
function showOCRReview(result,raw,file){
  ocrResult=result;ocrFile=file;$('ocrAmount').value=result.amount;$('ocrMerchant').value=result.merchant;$('ocrDate').value=result.receiptDate;$('ocrRaw').textContent=raw;$('ocrReview').hidden=false;
  setOCRMessage(result.ambiguous?'Several possible totals found. Enter the correct total below.':result.amount?'Receipt read. Check every suggested detail before using it.':'No clear total found. Enter the correct total below or continue manually.');
}
async function scanReceipt(){
  const file=$('receiptFile').files[0];if(busy||ocrJob||!file||!member||!account)return;
  resetOCR();const job={file,g:generation,aid:account.id,worker:null,timer:null};ocrJob=job;$('scanReceipt').hidden=true;$('scanAIReceipt').hidden=true;$('cancelOCR').hidden=false;setOCRMessage('Preparing receipt…');
  job.timer=setTimeout(()=>{if(ocrCurrent(job))cancelOCR('Scanning timed out. Try a clearer or smaller photo, or enter the details manually.');},120000);
  try{
    const photo=await preparePhoto(file);if(!ocrCurrent(job))return;
    setOCRMessage('Loading the receipt scanner (first use may take a little while)…');
    const lib=await loadOCRLibrary();if(!ocrCurrent(job))return;
    const worker=await lib.createWorker('eng',1,{logger:m=>{if(ocrCurrent(job)&&m.status==='recognizing text')setOCRMessage('Reading receipt… '+Math.round(Math.max(0,Math.min(1,m.progress||0))*100)+'%');},errorHandler:()=>{}});
    if(!ocrCurrent(job)){Promise.resolve(worker.terminate()).catch(()=>{});return;}job.worker=worker;
    const {data}=await worker.recognize(photo);if(!ocrCurrent(job))return;
    const raw=String(data?.text||'').trim();cancelOCR();if(!raw){setOCRMessage('No readable text found. Try another photo or enter the details manually.');return;}
    showOCRReview(parseReceiptText(raw),raw,file);
  }catch(e){if(ocrCurrent(job)){cancelOCR('Could not read this receipt. Try another photo or enter the details manually.');}}
  finally{stopOCRWorker(job);clearTimeout(job.timer);}
}
// AI trial: separate recognition-only path, no apply-to-ledger or draft action.
function readAIDataURL(blob){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('Could not prepare image.'));r.readAsDataURL(blob);});}
function showAIReview(payload){
  const r=payload.result;if(!r||!Array.isArray(r.warnings))throw Error('Invalid AI result.');
  $('ocrAmount').value=Number.isSafeInteger(r.expense_minor)&&r.currency==='GBP'?(r.expense_minor/100).toFixed(2):'';
  $('ocrMerchant').value=r.merchant||'';$('ocrDate').value=r.date?r.date.split('-').reverse().join('/'):'';
  $('aiDescription').value=r.description||'';$('aiReviewDetails').hidden=false;$('ocrTextDetails').hidden=true;$('applyOCR').hidden=true;$('dismissOCR').textContent='Close AI review';
  const labels={printed_total_minor:'Printed total',paid_minor:'Amount paid',outstanding_minor:'Outstanding',net_minor:'Net',tax_minor:'Tax',discount_minor:'Discount',pre_discount_total_minor:'Pre-discount total'};
  const detail=Object.entries(labels).filter(([k])=>Number.isSafeInteger(r[k])).map(([k,v])=>v+': '+(r.currency==='GBP'?money(r[k]):r[k]+' minor units'+(r.currency?' ('+r.currency+')':'')));
  $('aiEvidence').textContent=['Document: '+r.document_type,'Currency: '+(r.currency||'Unknown'),...detail,r.evidence||'',...r.warnings.map(w=>'⚠ '+w)].filter(Boolean).join('\n');
  $('aiMetrics').textContent='Model: '+payload.model+' · '+(payload.elapsed_ms/1000).toFixed(1)+'s provider time · '+(payload.usage?.input_tokens??'unknown')+' input / '+(payload.usage?.output_tokens??'unknown')+' output tokens';
  $('ocrReview').hidden=false;setOCRMessage('AI review ready. Check the suggested details. Nothing has been saved.');
}
async function scanAIReceipt(){
  const file=$('receiptFile').files[0];if(busy||ocrJob||!file||!member||!account)return;
  const cfg=window.FLOAT_CONFIG;if(cfg.url.replace(/\/$/,'')!=='https://syimtncstjkeepnqpbli.supabase.co'){setOCRMessage('AI scanning is available only in uspender-trial.');return;}
  if(!window.confirm('Send this selected image to OpenAI for the AI trial? Use only a synthetic or redacted receipt. No expense will be saved.'))return;
  resetOCR();const job={file,g:generation,aid:account.id,worker:null,timer:null,controller:new AbortController()};ocrJob=job;$('scanReceipt').hidden=true;$('scanAIReceipt').hidden=true;$('cancelOCR').hidden=false;setOCRMessage('Preparing photo for AI…');
  job.timer=setTimeout(()=>{if(ocrCurrent(job))cancelOCR('AI scan timed out. No expense was saved.');},90000);
  try{
    const photo=await preparePhoto(file);if(!ocrCurrent(job))return;const image=await readAIDataURL(photo);if(!ocrCurrent(job))return;
    const {data,error}=await db.auth.getSession();if(!ocrCurrent(job))return;if(error||!data.session)throw Error('Please sign in again.');
    setOCRMessage('AI is examining the photograph…');
    const res=await fetch(cfg.url.replace(/\/$/,'')+'/functions/v1/scan-receipt',{method:'POST',headers:{Authorization:'Bearer '+data.session.access_token,apikey:cfg.key,'Content-Type':'application/json'},body:JSON.stringify({account_id:job.aid,image}),signal:job.controller.signal,cache:'no-store'});
    const payload=await res.json().catch(()=>null);if(!ocrCurrent(job))return;if(!res.ok)throw Error(payload?.error||'AI scan failed ('+res.status+'). Check trial setup.');
    if(!payload?.result)throw Error('Unexpected AI response.');showAIReview(payload);cancelOCR('AI review ready. Check the suggested details. Nothing has been saved.');
  }catch(e){if(ocrCurrent(job)){cancelOCR(String(e.message||'AI scan unavailable.')+' No expense was saved.');}}
  finally{clearTimeout(job.timer);}
}
$('scanAIReceipt').onclick=scanAIReceipt;
$('scanReceipt').onclick=scanReceipt;$('cancelOCR').onclick=()=>cancelOCR('Scan cancelled. You can still enter the expense manually.');
$('dismissOCR').onclick=()=>resetOCR();
$('applyOCR').onclick=()=>{
  if(busy||!member||!account||!ocrResult||ocrFile!==$('receiptFile').files[0])return;
  const amount=$('ocrAmount').value.trim(),merchant=$('ocrMerchant').value.trim(),when=$('ocrDate').value.trim();
  try{if(amount)parsePence(amount);}catch(e){setOCRMessage(e.message);return;}
  if(when&&(!/^\d{2}\/\d{2}\/\d{4}$/.test(when)||parseReceiptText(when).receiptDate!==when)){setOCRMessage('Enter the receipt date as DD/MM/YYYY, or leave it blank.');return;}
  const desc=[merchant,when?'Receipt date: '+when:''].filter(Boolean).join(' · ');
  const amountField=$('expenseAmount'),descField=$('expenseDesc');
  if((amount&&amountField.value.trim()&&amountField.value.trim()!==amount)||(desc&&descField.value.trim()&&descField.value.trim()!==desc)){
    if(!window.confirm('Replace the existing amount and/or description with the reviewed receipt details?'))return;
  }
  if(amount)amountField.value=amount;if(desc)descField.value=desc;
  resetOCR();setOCRMessage('Details added. Add what you bought, check the amount and save when ready.');
};

function syncReceiptFile(){resetOCR();const file=$('receiptFile').files[0];$('receiptFilename').textContent=file?file.name:'';$('clearReceiptFile').hidden=!file;}
$('receiptFile').addEventListener('change',syncReceiptFile);
$('clearReceiptFile').onclick=()=>{$('receiptFile').value='';syncReceiptFile();};
function renderRecent(){const root=$('recentEntries');root.replaceChildren();for(const e of entries.slice(0,3)){const row=document.createElement('div');row.className='entry';const left=document.createElement('div');left.append(safeText('div',fundingInfo(e).description,'description'),safeText('small',e.entered_name+' · '+date(e.created_at)));row.append(left,safeText('div',(e.amount_pence>0?'+':'')+money(e.amount_pence),'amount '+(e.amount_pence>0?'positive':'negative')));root.append(row);}if(!entries.length)root.append(safeText('p','No transactions yet.','sub'));}
const screenNames={Dashboard:'Home',Expenses:'Transaction history',Receipts:'Receipts',More:'My account',Accounts:'Expense accounts',Funding:'Add funds',Record:'Record an expense'};
function setNav(name){$('app').dataset.screen=name;$('screenTitle').textContent=screenNames[name]||'';for(const n of ['Dashboard','Expenses','Receipts','More'])$('nav'+n).setAttribute('aria-pressed',String(n===name));}
function navigate(name){if(busy)return;if(['Funding','Record','Expenses','Receipts'].includes(name)&&!account){name='Accounts';}if(name==='Funding'&&member?.role!=='admin')return;if(name==='Record'&&member?.role!=='carer')return;setNav(name);receiptOnly=name==='Receipts';shown=30;if(account&&ledgerLoaded)render();if(name==='Funding')$('admin').querySelector('details').open=true;if(name==='Accounts'&&member?.role==='admin'&&account)$('accessPanel').querySelector('details').open=true;window.scrollTo(0,0);}
for(const n of ['Dashboard','Expenses','Receipts','More'])$('nav'+n).onclick=()=>navigate(n);
$('backHome').onclick=()=>navigate('Dashboard');$('quickPrimary').onclick=()=>navigate(member?.role==='admin'?'Funding':'Record');$('quickAccounts').onclick=()=>navigate('Accounts');$('quickHistory').onclick=$('viewAll').onclick=()=>navigate('Expenses');$('quickReceipts').onclick=()=>navigate('Receipts');$('quickPhoto').onclick=()=>{navigate('Record');if($('app').dataset.screen==='Record')$('receiptFile').click();};$('quickReport').onclick=()=>{navigate('Expenses');$('export').click();};$('allHistory').onclick=()=>navigate('Expenses');

const recoveryURL=new URL(window.location.href);
const recoveryHash=new URLSearchParams(recoveryURL.hash.slice(1));
const recoveryRequested=recoveryURL.searchParams.get('reset')==='1'||recoveryHash.get('type')==='recovery';
const baseURL=new URL('./',window.location.href);
const resetURL=new URL(baseURL);resetURL.searchParams.set('reset','1');
let recoveryUser=null;
function checkNewPassword(value,confirmation){if(value.length<12)throw Error('Choose a password with at least 12 characters.');if(value!==confirmation)throw Error('The new passwords do not match.');}
$('forgotPassword').onclick=()=>{if(busy)return;$('forgotEmail').value=$('email').value;$('login').hidden=true;$('forgotPanel').hidden=false;status();$('forgotEmail').focus();};
$('cancelForgot').onclick=()=>{$('forgotPanel').hidden=true;$('login').hidden=false;status();};
$('forgotForm').onsubmit=async e=>{e.preventDefault();if(busy)return;setBusy(true);status('Requesting a reset link…');try{const {error}=await db.auth.resetPasswordForEmail($('forgotEmail').value.trim(),{redirectTo:resetURL.href});if(error)throw error;status('If this email is registered and email delivery is enabled, a reset link will be sent. Check your inbox and spam folder.');}catch(e){status('Unable to send a reset link right now. Please try again later or contact your funder.',true);}finally{setBusy(false);}};
$('changeForm').onsubmit=async e=>{e.preventDefault();if(busy||!activeUser)return;const current=$('currentPassword').value,next=$('newPassword').value,confirmation=$('confirmPassword').value;try{checkNewPassword(next,confirmation);if(next===current)throw Error('Choose a different password.');}catch(e){status(e.message,true);return;}setBusy(true);status('Checking your current password…');try{const {data:userData,error:userError}=await db.auth.getUser();if(userError||!userData?.user?.email||userData.user.id!==activeUser)throw Error('Please sign out and sign in again.');const expected=activeUser;const {data,error}=await db.auth.signInWithPassword({email:userData.user.email,password:current});if(error||data?.user?.id!==expected)throw Error('Could not verify your current password. Check it and try again.');const {error:updateError}=await db.auth.updateUser({password:next,current_password:current});if(updateError)throw updateError;$('changeForm').reset();$('passwordDetails').open=false;status('Your password has been changed. Use your new password next time you sign in.');}catch(e){$('currentPassword').value='';status(e.message||'Password could not be changed.',true);}finally{setBusy(false);}};
function returnToLogin(message=''){const url=new URL(baseURL);if(message)url.searchParams.set('passwordChanged','1');window.location.replace(url.href);}
$('cancelReset').onclick=async()=>{if(busy)return;setBusy(true);try{if(recoveryUser)await db.auth.signOut({scope:'local'});}catch(e){}finally{returnToLogin();}};
$('resetForm').onsubmit=async e=>{e.preventDefault();if(busy||!recoveryUser)return;const next=$('resetPassword').value;try{checkNewPassword(next,$('resetConfirm').value);}catch(e){status(e.message,true);return;}setBusy(true);status('Saving your new password…');try{const {data,error}=await db.auth.getUser();if(error||data?.user?.id!==recoveryUser)throw Error('This reset link is no longer valid. Request a new link.');const {error:updateError}=await db.auth.updateUser({password:next});if(updateError)throw updateError;$('resetForm').reset();recoveryUser=null;$('resetForm').hidden=true;let signedOut=false;try{const result=await db.auth.signOut({scope:'global'});signedOut=!result.error;}catch(e){}if(signedOut)returnToLogin('changed');else{status('Password changed. Please return to sign in. We could not confirm that other sessions were signed out.');}}catch(e){status(e.message||'Unable to reset your password.',true);}finally{setBusy(false);}};
(async()=>{const cfg=window.FLOAT_CONFIG;if(!cfg?.url?.startsWith('https://')||!cfg.key||cfg.key.startsWith('YOUR_')){$('login').hidden=false;status('Setup required: add the Supabase project URL and publishable key in config.js.',true);return;}if(!window.supabase){status('Unable to load the sign-in library. Check your internet connection.',true);return;}try{
  if(recoveryRequested){
    $('resetPanel').hidden=false;$('resetForm').hidden=true;
    // Never use an existing ordinary login as authorisation for a reset. Recovery sessions are in memory only.
    if(recoveryHash.get('type')!=='recovery'||!recoveryHash.get('access_token')||!recoveryHash.get('refresh_token')){history.replaceState(null,'',resetURL.href);status('This reset link is incomplete, expired or already used. Return to sign in and request a new link.',true);return;}
    db=window.supabase.createClient(cfg.url,cfg.key,{auth:{flowType:'implicit',persistSession:false,autoRefreshToken:false,detectSessionInUrl:true,storageKey:'household-float-recovery'}});
    const {data,error}=await db.auth.getSession();history.replaceState(null,'',resetURL.href);
    if(error||!data?.session){status('This reset link is invalid or expired. Return to sign in and request a new link.',true);return;}
    const verified=await db.auth.getUser();if(verified.error||!verified.data?.user||verified.data.user.id!==data.session.user.id){status('This reset link could not be verified. Request a new link.',true);return;}
    recoveryUser=verified.data.user.id;$('resetForm').hidden=false;status();return;
  }
  db=window.supabase.createClient(cfg.url,cfg.key,{auth:{flowType:'implicit'}});
  const {data,error}=await db.auth.getSession();if(error)throw error;await openSession(data.session);
  db.auth.onAuthStateChange((event,session)=>{if(event==='SIGNED_OUT')showLogin();else if(event==='SIGNED_IN'&&session?.user.id!==activeUser)setTimeout(()=>openSession(session).catch(e=>status(e.message,true)),0);});
  if(recoveryURL.searchParams.get('passwordChanged')==='1'){history.replaceState(null,'',baseURL.href);status(data.session?'Your password has been reset. Sign out of any existing login and sign in with your new password.':'Your password has been reset. Sign in with your new password.');}
}catch(e){status(e.message,true);}})();
