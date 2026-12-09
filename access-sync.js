/* Customer access is independent of email delivery. Never creates entitlements. */
(function(root){
 'use strict';
 function createAccessSync({load,getUserId,apply}){
  let pending=null,owner=null,epoch=0;
  return async function sync(){
   const userId=getUserId();
   if(!userId){epoch++;pending=null;owner=null;return null;}
   if(pending&&owner===userId)return pending;
   const version=++epoch;owner=userId;
   const task=(async()=>{const data=await load();if(version!==epoch||getUserId()!==userId)return null;if(data?.user_id!==userId)throw Error('Akun berubah. Muat ulang Library.');apply(data);return data;})();
   pending=task;try{return await task;}finally{if(version===epoch)pending=null;}
  };
 }
 root.AGSAccessSync={createAccessSync};
 if(typeof document==='undefined')return;
 const $=id=>document.getElementById(id),client=typeof sb!=='undefined'?sb:null;
 if(!client||!$('view-library'))return;
 const node=(tag,text,cls)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;if(cls)el.className=cls;return el;};
 const controls=node('div',null,'flex flex-wrap items-center justify-between gap-3');
 const status=node('p','Koleksi diperbarui dari akun pembelianmu.','text-xs text-[var(--ink-muted)]');status.setAttribute('role','status');
 const refresh=node('button','Perbarui Library','px-4 py-2 rounded-full border text-xs font-bold');refresh.type='button';controls.append(status,refresh);$('library-grid').before(controls);
 const purchases=node('section',null,'surface-card rounded-3xl p-5 space-y-4');purchases.id='ags-purchase-history';$('library-grid').after(purchases);
 function renderHistory(orders){
  purchases.replaceChildren(node('h3','Riwayat Pembelian','text-lg font-extrabold'),node('p','Isi paket ditampilkan sebagai produk satuan di koleksimu. Produk yang sudah dimiliki tidak digandakan. Status email terpisah dari akses Library.','text-xs text-[var(--ink-muted)]'));
  if(!orders.length){purchases.append(node('p','Belum ada pesanan pada akun ini.','text-sm'));return;}
  for(const order of orders){
   const row=node('article',null,'border rounded-2xl p-4 space-y-2');
   const title=order.items.map(i=>i.title).join(', ');row.append(node('h4',title,'text-sm font-bold'));
   const label=order.status==='paid'?'Pembayaran di-ACC':order.status==='rejected'?'Pembayaran ditolak':'Menunggu verifikasi admin';
   row.append(node('p',label+' · Rp'+Number(order.total_amount).toLocaleString('id-ID'),'text-xs font-bold'));
   for(const item of order.items){
    if(item.kind==='bundling'){
     const list=node('ul',null,'text-xs space-y-1');
     for(const id of item.product_ids){const product=state.library.find(p=>p.id===id);const label=product?.title||PRODUCTS.find(p=>p.id===id)?.title||id;const li=node('li',null,'flex flex-wrap items-center justify-between gap-2 border rounded-xl p-2');li.append(node('span',label+' · '+(product?'Tersedia di Library':order.status==='paid'?'Akses perlu diperiksa admin':'Aktif setelah ACC')));const url=product&&AGSCartStore.productAccess(product);if(order.status==='paid'&&url){const a=node('a','Buka produk','px-3 py-2 rounded-full bg-[var(--brand-royal)] text-white font-bold');a.href=url;if(!['mw-1','mw-2'].includes(id)){a.target='_blank';a.rel='noopener noreferrer';}li.append(a);}else if(order.status==='paid'){li.append(node('span','Hubungi admin jika akses belum tersedia.','text-[var(--coral-alert)]'));}list.append(li);}
     row.append(list);
    }else if(item.kind==='mentoring'&&order.status==='paid')row.append(node('p','Sesi tersedia di Jadwal Sesi Saya. Waktu sesi ditentukan bersama admin.','text-xs'));
    else if(item.kind==='premium'&&order.status==='paid')row.append(node('p','Premium Lifetime aktif di akun pembelian.','text-xs'));
   }
   if(order.status==='paid')row.append(node('p',order.email_sent?'Email akses tercatat terkirim.':'Email belum terkirim. Produk yang sudah di-ACC tetap dapat dibuka dari akunmu.','text-xs text-[var(--ink-muted)]'));
   purchases.append(row);
  }
 }
 const sync=createAccessSync({getUserId:()=>state.user?.id,load:async()=>{const {data,error}=await client.rpc('get_my_ags_access');if(error)throw Error(error.message);return data;},apply:data=>{
  state.library=data.library;state.bookings=data.bookings;state.isPremium=data.is_premium;
  const badge=$('nav-tier-badge');badge.textContent=data.is_premium?'PREMIUM':'FREE';
  updateBadges();renderLibrary();renderBookings();renderFeatured();renderCatalog();renderBundlings();renderHistory(data.orders);
 }});
 root.refreshAgsAccess=async function({quiet=false}={}){
  if(!state.user){await sync();return null;}
  refresh.disabled=true;if(!quiet)status.textContent='Menyinkronkan koleksi dan pesanan...';
  try{const data=await sync();if(data)status.textContent='Tersinkron · '+new Date().toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'});return data;}
  catch(error){status.textContent='Koleksi belum dapat diperbarui: '+error.message;return null;}
  finally{refresh.disabled=false;}
 };
 refresh.onclick=()=>root.refreshAgsAccess();
 const originalSwitch=switchView;switchView=function(name){originalSwitch(name);if((name==='library'||name==='sessions')&&state.user)root.refreshAgsAccess();};
 const visible=()=>$('view-library')&&!$('view-library').classList.contains('hidden')||$('view-sessions')&&!$('view-sessions').classList.contains('hidden');
 const whenVisible=()=>{if(!document.hidden&&state.user&&visible())root.refreshAgsAccess({quiet:true});};
 window.addEventListener('focus',whenVisible);document.addEventListener('visibilitychange',whenVisible);
 window.addEventListener('storage',event=>{if(event.key==='ags-access-updated'&&state.user)root.refreshAgsAccess({quiet:true});});
 client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT')setTimeout(()=>{state.user=null;state.cart=[];AGSCartStore.clear();state.library=[];state.bookings=[];state.isPremium=false;sync();updateBadges();renderLibrary();renderBookings();purchases.replaceChildren();status.textContent='Masuk untuk memuat koleksi akunmu.';},0);});
 setInterval(whenVisible,30000);
})(typeof globalThis==='undefined'?window:globalThis);
