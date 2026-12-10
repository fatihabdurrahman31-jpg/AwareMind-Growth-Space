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
  ambassadorTab.panel.append(node('h2','Referral Ambassador Batch 8','font-extrabold text-lg'),node('p','Pembeli mendapat diskon referral 10%. Satu buddy baru dengan pembelian produk digital yang lunas dan terverifikasi berhak menghasilkan satu toolkit pilihan dan +20 poin untuk BA. Premium mengikuti periode reward.','text-sm'));
  const referralStatus=node('p','Memuat daftar resmi...','text-sm font-bold');referralStatus.setAttribute('role','status');
  const tableWrap=node('div',null,'overflow-x-auto');const table=node('table',null,'w-full text-left text-xs');tableWrap.append(table);ambassadorTab.panel.append(referralStatus,tableWrap);
  const rewardBox=node('section',null,'border rounded-2xl p-4 space-y-3');
  rewardBox.append(node('h3','Referral Rewards · Batch 8','font-extrabold text-lg'),node('p','Verifikasi laporan di AMA Buddy secara manual. Terbitkan satu kode toolkit untuk setiap buddy baru dengan pembayaran lunas. Promo Premium: 9–12 Desember 2026, sebelum 18.00 WIB. Setelah promo, tiga buddy memenuhi syarat Premium.','text-sm'));
  const rewardStatus=node('p','','text-sm');rewardStatus.setAttribute('role','status');const rewardRows=node('div',null,'space-y-3');const rewardReload=node('button','Muat Ulang Reward',buttonClass);rewardReload.type='button';rewardBox.append(rewardReload,rewardStatus,rewardRows);ambassadorTab.panel.append(rewardBox);
  async function refreshRewards(){
   rewardRows.replaceChildren();rewardStatus.textContent='Memuat transaksi terverifikasi...';
   try{const rows=await rpc('ags_admin_referral_rewards');rewardStatus.textContent=rows.length+' transaksi referral memenuhi syarat awal.';
    for(const r of rows){const card=node('div',null,'border rounded-xl p-3 space-y-2');card.append(node('p',r.name+' · '+r.code,'font-bold'),node('p','ID transaksi: '+r.order_id,'text-xs break-all'),node('p','Lunas: '+new Date(r.paid_at).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB · '+money(r.total),'text-xs'),node('p','Hak pengajuan poin: +20 (verifikasi manual AMA Buddy)','text-xs'));
     if(r.reward_code){card.append(node('p',r.special?'Special Grand Launching':'Regular Reward','text-xs font-bold'),node('p','Kode reward: '+r.reward_code,'text-xs break-all'),node('p',r.claimed_at?'Sudah diklaim: '+r.claimed_product:'Belum diklaim','text-xs'));const copy=node('button','Salin Kode Reward',buttonClass);copy.type='button';copy.onclick=async()=>{try{await navigator.clipboard.writeText(r.reward_code);rewardStatus.textContent='Kode disalin.';}catch{rewardStatus.textContent='Salin kode yang tampil secara manual.';}};card.append(copy);}
     else if(r.duplicate_buddy){card.append(node('p','Buddy sudah memperoleh reward dari transaksi lain.','text-xs'));}
     else{const lateLabel=node('label',null,'block text-xs');const late=node('input');late.type='checkbox';const cutoff=Date.parse('2026-12-12T18:00:00+07:00');const lateEligible=Date.parse(r.created_at)<cutoff&&Date.parse(r.paid_at)>=cutoff;lateLabel.append(late,document.createTextNode(' Bukti pembayaran sebelum batas promo sudah diperiksa (ACC terlambat).'));if(lateEligible)card.append(lateLabel);const issue=node('button','Verifikasi & Terbitkan Reward',buttonClass);issue.type='button';issue.onclick=async()=>{if(!confirm('Pastikan pembayaran dan kode referral benar. Terbitkan reward untuk transaksi ini?'))return;issue.disabled=true;try{await rpc('ags_issue_referral_reward',{p_order_id:r.order_id,p_confirm_late_payment:lateEligible&&late.checked});await refreshRewards();}catch(e){rewardStatus.textContent=e.message;issue.disabled=false;}};card.append(issue);}
     rewardRows.append(card);
    }
   }catch(e){rewardStatus.textContent='Gagal memuat reward: '+e.message;}
  }
  rewardReload.onclick=refreshRewards;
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
    referralStatus.textContent=ambassadors.length+' kode resmi · '+ambassadors.reduce((n,a)=>n+Number(a.new_customers||0),0)+' pembeli baru tercatat';
    const head=node('thead');const tr=node('tr');for(const title of ['Nama / Tim','Kode Resmi','Pembeli Baru'])tr.append(node('th',title,'p-3 border-b whitespace-nowrap'));head.append(tr);table.append(head);const body=node('tbody');
    for(const a of ambassadors){const row=node('tr');row.append(node('td',a.name+' · '+a.team,'p-3 border-b'),node('td',a.code+(a.active?'':' (nonaktif)'),'p-3 border-b whitespace-nowrap'),node('td',a.new_customers,'p-3 border-b'));body.append(row);}table.append(body);await refreshRewards();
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
  async function refreshReferral(){const version=++generation;box.hidden=true;try{const {data:{session}}=await client.auth.getSession();if(!session)return;const info=await rpc('get_my_ags_referral');if(version!==generation||!info)return;box.replaceChildren(node('h3','Referral Ambassador Saya','font-extrabold text-lg'),node('p',info.code,'font-extrabold text-xl text-[var(--brand-royal)]'),node('p',info.active?'Kode aktif · Temanmu mendapat diskon 10%':'Kode saat ini tidak aktif','text-sm'),node('p',info.paid_customers+' pembeli baru tercatat','text-sm font-bold'),node('p','Bagikan kode referral saat promosi. Reward diproses setelah pembelian produk digital oleh buddy baru dinyatakan lunas dan diverifikasi admin.','text-xs'));const copy=node('button','Salin Kode Referral',buttonClass);copy.type='button';copy.onclick=async()=>{try{await navigator.clipboard.writeText(info.code);showToast('Kode referral disalin.');}catch{showToast('Salin kode yang tampil secara manual.');}};box.append(copy);box.hidden=false;await renderRewards(version);}catch{box.hidden=true;}}
  async function renderRewards(version){
   try{const info=await rpc('ags_my_referral_rewards');if(version!==generation||!info)return;
    const section=node('section',null,'border rounded-2xl p-4 space-y-3');section.append(node('h3','Ambassador Rewards','font-extrabold'),node('p',(info.paid_buddies??info.earned)+' buddy memenuhi syarat awal · '+Math.max(0,(info.paid_buddies??info.earned)-info.earned)+' menunggu penerbitan reward','text-sm font-bold'),node('p',info.earned+' toolkit diperoleh · '+info.available+' tersedia · '+info.claimed+' diklaim','text-sm'),node('p','Poin referral dari reward terverifikasi: +'+(info.earned*20)+' untuk diajukan manual di AMA Buddy.','text-xs'),node('p',info.premium_eligible?'Premium Lifetime: memenuhi syarat':'Premium Lifetime: belum memenuhi syarat','text-sm font-bold'));
    section.append(node('h4','Challenge Ambassador','font-bold'),node('p','Video promosi terverifikasi: +25 poin. Setiap buddy baru dengan transaksi lunas: +20 poin dan satu toolkit pilihan. Ajukan bukti secara manual di AMA Buddy; poin tidak ditulis otomatis oleh AGS.','text-xs'),node('p','Grand Launching: 9–12 Desember 2026, berakhir 12 Desember pukul 18.00 WIB. Satu buddy yang memenuhi syarat selama promo membuka Premium Lifetime senilai Rp15.000. Setelah promo: tiga buddy untuk Premium Lifetime. Toolkit tetap berlaku kelipatan; Premium yang sudah diperoleh tetap berlaku.','text-xs'));
    if(info.premium_eligible){const premium=node('button','Aktifkan / Periksa Premium',buttonClass);premium.type='button';premium.onclick=async()=>{premium.disabled=true;try{await rpc('ags_activate_reward_premium');location.reload();}catch(e){showToast(e.message);premium.disabled=false;}};section.append(premium);}
    if(info.available>0){const form=node('form',null,'space-y-2');const code=node('input',null,'w-full border rounded-xl p-2');code.placeholder='Kode reward dari admin';code.required=true;code.autocomplete='off';const products=node('select',null,'w-full border rounded-xl p-2');products.required=true;const {data,error}=await client.from('products').select('id,title,space').eq('is_active',true).order('title');if(error)throw error;for(const p of data||[]){const o=node('option',p.title+' · '+p.space);o.value=p.id;products.append(o);}const submit=node('button','Klaim Toolkit Gratis',buttonClass);submit.type='submit';const message=node('p','','text-xs');message.setAttribute('role','status');form.append(code,products,submit,message);form.onsubmit=async e=>{e.preventDefault();if(!confirm('Klaim toolkit pilihan ini? Kode hanya berlaku sekali.'))return;submit.disabled=true;try{await rpc('ags_claim_referral_reward',{p_reward_code:code.value.trim(),p_product_id:products.value});location.reload();}catch(err){message.textContent=err.message;submit.disabled=false;}};section.append(form);}
    if(version===generation)box.append(section);
   }catch(e){if(version===generation)box.append(node('p','Reward belum dapat dimuat: '+e.message,'text-xs'));}
  }
  refreshServices();refreshReferral();client.auth.onAuthStateChange(()=>setTimeout(()=>{refreshServices();refreshReferral();},0));
 }
})();
