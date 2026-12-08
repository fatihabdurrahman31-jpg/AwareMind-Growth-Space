/* AGS mentoring prices and private ambassador summaries. No product writes. */
(function(){
 'use strict';
 const $=id=>document.getElementById(id);
 const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
 const money=n=>'Rp'+Number(n).toLocaleString('id-ID');
 const buttonClass='px-4 py-2 rounded-full bg-[var(--brand-royal)] text-white text-xs font-bold disabled:opacity-50';
 const client=typeof sb!=='undefined'?sb:null;
 if(!client)return;
 const rpc=async(name,args={})=>{const {data,error}=await client.rpc(name,args);if(error)throw Error(error.message);return data;};
 async function services(){const {data,error}=await client.from('ags_mentoring_services').select('id,title,duration_minutes,price,is_active,revision').order('id');if(error)throw Error(error.message);return data||[];}
 const admin=!!$('admin-products-list');
 let generation=0;
 if(admin){
  function makeTab(id,label){const b=node('button',label,buttonClass);b.type='button';b.id='tabbtn-'+id;b.disabled=true;b.onclick=()=>showTab(id);$('tabbtn-settings').parentElement.append(b);const panel=node('section',null,'hidden surface-card rounded-3xl p-5 sm:p-6 space-y-4');panel.id='tab-'+id;document.querySelector('main').append(panel);return {button:b,panel};}
  const sessionTab=makeTab('services','6. Harga 1-on-1');
  const ambassadorTab=makeTab('ambassadors','7. Ambassador Batch 8');
  sessionTab.panel.append(node('h2','Harga Sesi 1-on-1','font-extrabold text-lg'),node('p','Ubah harga setiap bidang. Harga terbaru berlaku untuk pesanan baru; pesanan yang sudah dikirim tetap memakai harga saat checkout.','text-sm'));
  const sessionStatus=node('p','Masuk dengan akun admin.','text-sm font-bold');sessionStatus.setAttribute('role','status');
  const cards=node('div',null,'grid md:grid-cols-2 gap-4');const reload=node('button','Muat Ulang',buttonClass);reload.type='button';sessionTab.panel.append(sessionStatus,reload,cards);
  ambassadorTab.panel.append(node('h2','Referral Ambassador Batch 8','font-extrabold text-lg'),node('p','Pembeli mendapat diskon 5%. Komisi ambassador 20% dari harga produk digital sebelum diskon, untuk pembeli baru setelah ACC. Komisi dicatat sekali; pencairan dilakukan manual. Sesi mentoring tidak termasuk produk digital.','text-sm'));
  const referralStatus=node('p','Memuat daftar resmi...','text-sm font-bold');referralStatus.setAttribute('role','status');
  const tableWrap=node('div',null,'overflow-x-auto');const table=node('table',null,'w-full text-left text-xs');tableWrap.append(table);ambassadorTab.panel.append(referralStatus,tableWrap);
  async function refresh(){
   const version=++generation;sessionTab.button.disabled=true;ambassadorTab.button.disabled=true;cards.replaceChildren();table.replaceChildren();
   try{
    const {data:{session}}=await client.auth.getSession();if(!session){sessionStatus.textContent='Login admin untuk mengatur harga sesi.';referralStatus.textContent='Login admin untuk melihat referral.';return;}
    const {data:profile,error}=await client.from('profiles').select('role').eq('id',session.user.id).single();if(error)throw error;
    if(profile?.role!=='admin'){sessionStatus.textContent='Pengaturan ini hanya tersedia untuk admin.';referralStatus.textContent='Daftar ambassador hanya tersedia untuk admin.';return;}
    const [list,ambassadors]=await Promise.all([services(),rpc('list_ags_ambassadors')]);if(version!==generation)return;
    sessionTab.button.disabled=false;ambassadorTab.button.disabled=false;
    for(const service of list){
     const form=node('form',null,'border rounded-2xl p-4 space-y-3 bg-white');form.append(node('h3',service.title,'font-bold'),node('p',service.duration_minutes+' menit · '+service.id,'text-xs'));
     const label=node('label','Harga sesi (Rp)','block text-sm');const input=node('input',null,'w-full border rounded-xl px-3 py-2 mt-1');input.type='number';input.min='1';input.max='10000000';input.step='1';input.required=true;input.value=service.price;label.append(input);
     const activeLabel=node('label',null,'block text-sm');const active=node('input');active.type='checkbox';active.checked=service.is_active;activeLabel.append(active,document.createTextNode(' Sesi tersedia untuk dipesan'));
     const save=node('button','Simpan Harga',buttonClass);save.type='submit';const message=node('p','', 'text-xs font-bold');message.setAttribute('role','status');form.append(label,activeLabel,save,message);cards.append(form);
     form.onsubmit=async e=>{e.preventDefault();if(save.disabled)return;save.disabled=true;input.disabled=true;active.disabled=true;message.textContent='Menyimpan...';try{service.revision=await rpc('save_ags_mentoring',{service_id:service.id,new_price:Number(input.value),publish:active.checked,expected_revision:service.revision});message.textContent='Harga '+money(input.value)+' berhasil disimpan.';}catch(err){message.textContent='Gagal menyimpan: '+err.message;}finally{save.disabled=false;input.disabled=false;active.disabled=false;}};
    }
    sessionStatus.textContent=list.length+' bidang sesi tersedia.';
    referralStatus.textContent=ambassadors.length+' kode resmi · Total komisi tercatat '+money(ambassadors.reduce((n,a)=>n+a.commission_amount,0));
    const head=node('thead');const tr=node('tr');for(const title of ['Nama / Tim','Kode Resmi','Pembeli Baru','Komisi Tercatat'])tr.append(node('th',title,'p-3 border-b whitespace-nowrap'));head.append(tr);table.append(head);const body=node('tbody');
    for(const a of ambassadors){const row=node('tr');row.append(node('td',a.name+' · '+a.team,'p-3 border-b'),node('td',a.code+(a.active?'':' (nonaktif)'),'p-3 border-b whitespace-nowrap'),node('td',a.new_customers,'p-3 border-b'),node('td',money(a.commission_amount),'p-3 border-b whitespace-nowrap'));body.append(row);}table.append(body);
   }catch(err){sessionStatus.textContent='Belum dapat memuat: '+err.message;referralStatus.textContent='Belum dapat memuat: '+err.message;}
  }
  reload.onclick=refresh;refresh();client.auth.onAuthStateChange(()=>setTimeout(refresh,0));
 }else{
  let list=[];
  const select=$('mentoring-option'),buy=$('ags-mentoring-buy');
  async function refreshServices(){
   if(!select||!buy)return;buy.disabled=true;
   try{list=(await services()).filter(s=>s.is_active);const previous=select.value;select.replaceChildren();for(const s of list){const option=node('option',s.title+' ('+s.duration_minutes+' Menit) — '+money(s.price));option.value=s.id;select.append(option);}if(list.some(s=>s.id===previous))select.value=previous;if(!list.length)select.append(node('option','Sesi belum tersedia'));buy.disabled=!list.length;const range=$('ags-mentoring-price-range');if(range){const prices=list.map(s=>s.price);const min=Math.min(...prices),max=Math.max(...prices);range.textContent=prices.length?(min===max?money(min):money(min)+' – '+money(max)):'Sesi belum tersedia';}}
   catch{select.replaceChildren(node('option','Harga belum dapat dimuat. Muat ulang halaman.'));const range=$('ags-mentoring-price-range');if(range)range.textContent='Harga belum dapat dimuat';}
  }
  addMentoringToCart=function(){const s=list.find(s=>s.id===select.value);if(!s){showToast('Pilih sesi yang tersedia.');return;}requireAuth(()=>{if(!state.cart.some(i=>i.id===s.id))state.cart.push({id:s.id,title:s.title,price:s.price,kind:'mentoring',meta:'1-on-1 Mentoring · '+s.duration_minutes+' menit'});updateBadges();openCartModal();},true);};
  const box=node('section',null,'surface-card rounded-3xl p-5 space-y-3');box.hidden=true;box.id='ags-my-referral';$('view-library')?.append(box);
  async function refreshReferral(){const version=++generation;box.hidden=true;try{const {data:{session}}=await client.auth.getSession();if(!session)return;const info=await rpc('get_my_ags_referral');if(version!==generation||!info)return;box.replaceChildren(node('h3','Referral Ambassador Saya','font-extrabold text-lg'),node('p',info.code,'font-extrabold text-xl text-[var(--brand-royal)]'),node('p',info.active?'Kode aktif · Temanmu mendapat diskon 5%':'Kode saat ini tidak aktif','text-sm'),node('p',info.paid_customers+' pembeli baru terverifikasi · Komisi tercatat '+money(info.commission_amount),'text-sm font-bold'),node('p','Komisi 20% dari harga produk digital sebelum diskon, setelah pembayaran temanmu di-ACC. Pencairan dikonfirmasi manual oleh admin.','text-xs'));box.hidden=false;}catch{box.hidden=true;}}
  refreshServices();refreshReferral();client.auth.onAuthStateChange(()=>setTimeout(()=>{refreshServices();refreshReferral();},0));
 }
})();
