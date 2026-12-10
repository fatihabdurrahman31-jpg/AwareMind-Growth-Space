/* AGS personal profile, separate from membership/authorization. */
(function(root){
 'use strict';
 const client=typeof sb!=='undefined'?sb:null;
 const $=id=>document.getElementById(id);
 if(!client||!$('ags-profile-save'))return;
 let generation=0,owner=null,current=null,busy=false;
 const validAvatar=v=>typeof v==='string'&&v.length<=16000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(v);
 const nameOf=u=>String(u?.user_metadata?.full_name||u?.email?.split('@')[0]||'Mindbuddy').slice(0,60);
 function paint(name,photo){
  const avatar=$('ags-profile-photo');avatar.replaceChildren();
  if(validAvatar(photo)){const img=document.createElement('img');img.alt='Foto profil';img.className='w-full h-full object-cover';img.src=photo;avatar.append(img);}else avatar.textContent=name.slice(0,2).toUpperCase();
  $('auth-user-name').textContent='Hai, '+name;
  $('ags-display-name').value=name;
  $('btn-auth-nav').textContent='Hai, '+name.slice(0,12);
  if(state.user?.id===owner)state.user.name=name;
 }
 function clear(){generation++;owner=null;current=null;$('ags-avatar-file').value='';$('ags-display-name').value='';$('ags-profile-photo').replaceChildren();$('ags-profile-status').textContent='';}
 async function load({quiet=false}={}){
  const seq=++generation;const {data:{session}}=await client.auth.getSession();if(seq!==generation)return;
  if(!session?.user||session.user.id!==state.user?.id){clear();return;}
  const u=session.user;if(owner!==u.id){owner=u.id;current=null;$('ags-avatar-file').value='';paint(nameOf(u),null);}
  const {data,error}=await client.from('ags_profile_preferences').select('display_name,avatar_data').eq('user_id',u.id).maybeSingle();
  if(seq!==generation||state.user?.id!==u.id||owner!==u.id)return;
  if(error){if(!quiet)$('ags-profile-status').textContent='Personalisasi belum tersedia. Hubungi admin.';return;}
  current=data;paint(data?.display_name||nameOf(u),data?.avatar_data);
 }
 async function thumbnail(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024)throw Error('Pilih PNG, JPG atau WebP maksimal 5 MB.');
  const url=URL.createObjectURL(file);try{const img=new Image();img.src=url;await img.decode();if(!img.naturalWidth||!img.naturalHeight||img.naturalWidth*img.naturalHeight>25000000)throw Error('Ukuran gambar terlalu besar.');const canvas=document.createElement('canvas');canvas.width=canvas.height=128;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,128,128);const side=Math.min(img.naturalWidth,img.naturalHeight);ctx.drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,128,128);for(const q of [.8,.65,.5,.35]){const photo=canvas.toDataURL('image/jpeg',q);if(validAvatar(photo))return photo;}throw Error('Foto tidak dapat diperkecil.');}finally{URL.revokeObjectURL(url);}
 }
 async function save(remove=false){
  if(busy||!owner)return;busy=true;const uid=owner;const seq=generation;const status=$('ags-profile-status');$('ags-profile-save').disabled=$('ags-profile-remove').disabled=true;
  try{const name=$('ags-display-name').value.trim();if(!name||name.length>60)throw Error('Nama panggilan wajib 1–60 karakter.');const file=$('ags-avatar-file').files[0];const photo=remove?null:file?await thumbnail(file):current?.avatar_data||null;const {data:{user},error:identityError}=await client.auth.getUser();if(identityError||user?.id!==uid||state.user?.id!==uid||generation!==seq)throw Error('Sesi berubah. Masuk ulang.');const {error}=await client.from('ags_profile_preferences').upsert({user_id:uid,display_name:name,avatar_data:photo},{onConflict:'user_id'});if(error)throw Error('Profil belum dapat disimpan.');if(state.user?.id!==uid||owner!==uid||generation!==seq)return;current={display_name:name,avatar_data:photo};paint(name,photo);$('ags-avatar-file').value='';status.textContent='Profil tersimpan untuk akun ini.';}
  catch(e){if(owner===uid&&state.user?.id===uid)status.textContent=e.message;}finally{busy=false;$('ags-profile-save').disabled=$('ags-profile-remove').disabled=false;}
 }
 $('ags-profile-save').onclick=()=>save(false);$('ags-profile-remove').onclick=()=>save(true);
 client.auth.onAuthStateChange((event,session)=>{if(!session?.user||owner&&owner!==session.user.id)clear();});
 root.AGSProfile={load};
 if(state.user)load({quiet:true}).catch(()=>{});
})(globalThis);
