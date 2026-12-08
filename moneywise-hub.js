(function(){
'use strict';
const $=id=>document.getElementById(id);
$('hub-menu').onclick=()=>$('sidebar').classList.toggle('open');
const key='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imxpb2l1ZnZjcmpna3VxenF4aGhiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU1MDI3MTEsImV4cCI6MjExMTA3ODcxMX0.APN6bdlF8TC9QZ1lX7pOj_uEOZY6FQH13zPGSzAcOU4';
const client=window.supabase?.createClient('https://lioiufvcrjgkuqzqxhhb.supabase.co',key);
if(!client){$('hub-account').textContent='Demo tersedia tanpa login';return;}
async function hydrate(){
 try{
  const {data:{session}}=await client.auth.getSession();let owned=[],admin=false;
  if(session){const [library,profile]=await Promise.all([client.from('user_library').select('product_id').eq('user_id',session.user.id).in('product_id',['mw-1','mw-2']),client.from('profiles').select('role').eq('id',session.user.id).single()]);if(library.error||profile.error)throw Error('Akses akun belum dapat diperiksa');owned=library.data?.map(x=>x.product_id)||[];admin=profile.data?.role==='admin';$('hub-account').textContent=admin?'Akun admin AGS':'Terhubung ke akun AGS';$('hub-avatar').textContent=(session.user.email||'A').slice(0,1).toUpperCase();}
  else $('hub-account').textContent='Demo tersedia tanpa login';
  const {data:products}=await client.from('products').select('id,price,is_active').in('id',['mw-1','mw-2']);
  for(const [id,path] of [['mw-1','student-budget-tracker.html'],['mw-2','no-spend-challenge.html']]){
   const available=admin||owned.includes(id),button=$('open-'+id),status=$('access-'+id);button.href=available?path:'/?buy='+id;button.textContent=available?'Buka fitur':'Beli akses';status.textContent=available?(admin?'Pratinjau admin · data akun sendiri':'Akses aktif di akunmu'):'Produk terpisah · akses lifetime';status.classList.toggle('owned',available);const p=products?.find(p=>p.id===id);if(p)$('price-'+id).textContent='Rp'+Number(p.price).toLocaleString('id-ID');
  }
 }catch{$('hub-account').textContent='Status akun belum dapat diperiksa';}
}
hydrate();client.auth.onAuthStateChange(()=>setTimeout(hydrate,0));
})();
