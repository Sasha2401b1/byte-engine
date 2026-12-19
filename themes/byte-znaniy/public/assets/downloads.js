'use strict';
(()=>{
 const base=new URL('../',document.currentScript.src);
 const raw='https://raw.githubusercontent.com/Sasha2401b1/byte-znaniy/main/';
 const selector='a[data-pdf]';
 const inProgress=new Set();
 const hex=buf=>Array.from(new Uint8Array(buf),n=>n.toString(16).padStart(2,'0')).join('');
 const show=(a,text)=>{
   let box=a.parentElement.querySelector('.download-notice');
   if(!box){box=document.createElement('span');box.className='download-notice';box.setAttribute('role','status');a.parentElement.append(box)}
   box.textContent=text;box.hidden=!text;return box;
 };
 async function getPdf(a,open){
   const sum=a.dataset.pdf;
   if(inProgress.has(sum))return;
   inProgress.add(sum);
   a.setAttribute('aria-busy','true');
   show(a,'Загружаем PDF…');
   let tab=null;
   if(open){tab=window.open('about:blank','_blank');if(tab)tab.opener=null}
   try{
     const path='lessons/files/'+sum.slice(0,20)+'.bin';
     const controller=new AbortController();
     const timer=setTimeout(()=>controller.abort(),90000);
     let data;
     try{
       const r=await fetch(new URL(path,base),{signal:controller.signal});
       if(!r.ok||!r.body)throw Error('HTTP '+r.status);
       data=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
     }finally{clearTimeout(timer)}
     if(data.byteLength!==Number(a.dataset.bytes)||new TextDecoder().decode(data.slice(0,5))!=='%PDF-')throw Error('PDF');
     if(window.crypto?.subtle&&hex(await crypto.subtle.digest('SHA-256',data))!==sum)throw Error('SHA-256');
     const url=URL.createObjectURL(new Blob([data],{type:'application/pdf'}));
     if(open&&tab&&!tab.closed)tab.location.replace(url);
     else if(open)location.assign(url);
     else{
       const save=document.createElement('a');save.href=url;save.download=a.download;
       document.body.append(save);save.click();save.remove();
     }
     setTimeout(()=>URL.revokeObjectURL(url),120000);show(a,'');
   }catch(_){
     if(tab&&!tab.closed)tab.close();
     const note=show(a,'Файл не загрузился. ');
     const fallback=document.createElement('a');fallback.href=a.href;fallback.textContent='Открыть PDF на GitHub';fallback.rel='noopener';fallback.target='_blank';note.append(fallback);
   }finally{inProgress.delete(sum);a.removeAttribute('aria-busy')}
 }
 document.addEventListener('click',e=>{
   const a=e.target.closest(selector);
   if(!a||e.defaultPrevented||e.button!==0||e.ctrlKey||e.shiftKey||e.metaKey||e.altKey||!('DecompressionStream' in window))return;
   e.preventDefault();getPdf(a,a.hasAttribute('data-open'));
 });
 const body=document.body,where=body.querySelector('.title h1')||body.querySelector('article.page h1');
 // Ссылка на общие условия в читалке. У отдельной работы могут быть свои условия.
 if(where){
   const url=new URL('lessons/license.html',base);
   const footer=body.querySelector('footer .foot-info')||body.querySelector('footer');
   for(const host of [footer,body.querySelector('#about-dialog')]){
     if(!host||host.querySelector('a[href$="license.html"]'))continue;
     const link=document.createElement('a');
     link.href=url.href;
     link.className='read';
     link.textContent='CC BY-NC-ND 4.0, если не указано иное';
     host.append(link);
   }
 }
 if(!where||document.querySelector(selector))return;
 const id=body.dataset.id||body.querySelector('article.page [data-bookmark]')?.dataset.bookmark;
 if(!id)return;
 fetch(new URL('collection/catalog.json?v=1.2.2',base)).then(r=>r.json()).then(data=>{
   const entry=data.items.flatMap(x=>[x,...(x.variants||[])]).find(x=>x.id===id);
   if(!entry||entry.kind==='c'||!entry.downloads?.length)return;
   const box=document.createElement('div');box.className='lesson-downloads';
   const style=document.createElement('link');style.rel='stylesheet';style.href=new URL('assets/downloads.css?v=1.2.2',base);document.head.append(style);
   const p=document.createElement('div');p.className='lesson-summary';
   p.textContent='№ '+entry.lessonNumber+' · '+entry.summary;box.append(p);
   for(const f of entry.downloads){
     const a=document.createElement('a');a.textContent=f.caption;a.className='bz-pdf';
     a.href=raw+f.path;a.dataset.pdf=f.sha256;a.dataset.bytes=f.bytes;a.download=f.filename;box.append(a);
   }
   where.after(box);
 }).catch(()=>{});
})();
