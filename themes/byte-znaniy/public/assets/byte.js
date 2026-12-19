'use strict';
(() => {
 const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
 const home=!!$('#materials'), phone=$('#phone-nav'), menu=$('#menu-btn'), picker=$('.drop');
 const q=$('#q'), search=$('#finder'), suggested=$('#suggest'), lens=$('#lens'), erase=$('#erase');
 const savedLink=$('#saved-nav'), KEY='byte-znaniy:favorites:1';
 const all=$$('.card'), catalog=$('#materials'), grades=$$('.grade');
 const names={it:'Информатика',tech:'Труд (технология)',project:'Индивидуальный проект',comics:'Комиксы'};
 for(const a of $$('[data-subject-name]'))names[a.dataset.pick]=a.dataset.subjectName;
 const plain=e=>!(e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||e.button>0);
 let format='',section='',grade='',query='',onlySaved=false,limit=12,timer;
 const readSaved=()=>{try{return new Set(JSON.parse(localStorage.getItem(KEY)||'[]'))}catch{return new Set()}};
 const validIDs=new Set(all.map(c=>c.dataset.id));
 const currentSaved=()=>new Set([...readSaved()].filter(id=>!home||validIDs.has(id)));
 let saved=currentSaved();
 const message=t=>{
   clearTimeout(timer);
   $('#toast').textContent=t;
   timer=setTimeout(()=>$('#toast').textContent='',2500);
 };
 function bookmarks(){
   savedLink.querySelector('i').hidden=!saved.size;
   for(const b of $$('[data-bookmark]')){
     const on=saved.has(b.dataset.bookmark),n=b.closest('article').querySelector('h1,h3').textContent;
     b.setAttribute('aria-pressed',String(on));
     b.title=on?'Убрать из закладок':'В закладки';
     b.setAttribute('aria-label',b.title+' — '+n);
   }
 }
 function closePhone(){
   phone.hidden=true;menu.setAttribute('aria-expanded','false');
 }
 function closeSearch(){
   suggested.hidden=true;search.classList.remove('expanded');lens.setAttribute('aria-expanded','false');
 }
 const close=()=>{closeSearch();closePhone();picker.open=false};
 menu.onclick=()=>{
   const open=phone.hidden;close();phone.hidden=!open;menu.setAttribute('aria-expanded',String(open));
 };
 lens.onclick=()=>{
   const open=!search.classList.contains('expanded');close();
   if(open){search.classList.add('expanded');lens.setAttribute('aria-expanded','true');q.focus()}
 };
 document.addEventListener('click',e=>{
   if(!e.target.closest('#phone-nav,#menu-btn'))closePhone();
   if(!e.target.closest('#finder,#lens'))closeSearch();
   if(!e.target.closest('.drop'))picker.open=false;
 });
 document.addEventListener('keydown',e=>{
   if(e.key==='Escape'){
     if(picker.open)$('#catalog-link').focus();
     if(!phone.hidden)menu.focus();
     if(search.classList.contains('expanded'))lens.focus();
     close();
   }
 });
 document.addEventListener('focusin',e=>{
   if(!e.target.closest('#finder,#lens'))closeSearch();
   if(!e.target.closest('#phone-nav,#menu-btn'))closePhone();
   if(!e.target.closest('.drop'))picker.open=false;
 });

 $$('[data-to-top]').forEach(a=>a.addEventListener('click',e=>{
   if(!plain(e))return;
   e.preventDefault();
   history.replaceState?.(null,'',location.pathname+location.search+'#page-top');
   window.scrollTo({top:0,left:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
 }));
 const about=$('#about-dialog');
 $$('[data-about]').forEach(a=>a.onclick=e=>{
   if(!plain(e)||!about.showModal)return;
   e.preventDefault();close();about.showModal();
 });
 about.onclick=e=>{
   const r=about.getBoundingClientRect();
   if(e.target===about&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))about.close();
 };
 $$('[data-bookmark]').forEach(b=>b.onclick=()=>{
   const key=b.dataset.bookmark;
   const remove=saved.has(key);
   if(remove)saved.delete(key);else saved.add(key);
   let text=remove?'Закладка удалена':'Сохранено в закладках';
   try{localStorage.setItem(KEY,JSON.stringify([...new Set([...readSaved()].filter(id=>!validIDs.has(id)).concat([...saved]))]))}catch{text='Закладки доступны только до закрытия страницы'}
   message(text);bookmarks();if(onlySaved)render();
 });
 bookmarks();
 $$('button.answer').forEach(b=>b.onclick=()=>{
   const ok=b.dataset.valid==='1',box=$('.feedback');
   $$('button.answer').forEach(answer=>answer.setAttribute('aria-pressed',String(answer===b)));
   box.className='feedback '+(ok?'right':'wrong');
   box.querySelector('strong').textContent=ok?'Верно!':'Попробуй ещё раз.';
   box.querySelector('span').hidden=!ok;
 });
 function normalize(value){return value.toLowerCase().replaceAll('ё','е').replace(/[^а-яa-z0-9]+/g,' ').trim()}
 const indexed=all.map(card=>{
   const d=card.dataset;
   return {card,words:normalize([names[d.section],d.tags,d.grade,'класс',card.textContent].join(' ')).split(' ')};
 });
 function find(value){
   const parts=normalize(value).replace(/([0-9]+)\s+(?:й|ый|го)\s+класс/g,'$1 класс').split(' ');
   return indexed.filter(item=>parts.every(word=>item.words.some(w=>/^\d+$/.test(word)?w===word:w.startsWith(word)))).map(item=>item.card);
 }
 function suggestions(){
   const value=q.value.trim();
   erase.hidden=!value;
   if(!home||!value){suggested.hidden=true;return}
   const results=find(value);
   suggested.replaceChildren();
   if(/(?:^| )(?:видео\S*|вилка|компас|kompas|сапр)(?: |$)/u.test(normalize(value))&&results.some(c=>c.querySelector('a.video-ref'))){
     const link=document.createElement('a'),caption=document.createElement('small');
     link.href=document.querySelector('a[href$="lessons/videos.html"]')?.href||'lessons/videos.html';
     link.textContent='Деталь «Вилка» в КОМПАС-3D';
     caption.textContent='Видео · 7–8 классы';
     link.append(caption);suggested.append(link);
   }
   for(const el of results.slice(0,4)){
     const a=document.createElement('a'),caption=document.createElement('small');
     a.href=el.querySelector('h3 a').href;
     a.textContent=el.dataset.title;
     caption.textContent=names[el.dataset.section]+' · '+el.dataset.grade+' класс';
     a.append(caption);suggested.append(a);
   }
   if(results.length){
     const b=document.createElement('button');b.type='submit';b.textContent='Все результаты ('+results.length+')';suggested.append(b);
   }else{
     const p=document.createElement('p');p.textContent='Ничего не найдено. Попробуй другую тему или класс.';suggested.append(p);
   }
   suggested.hidden=false;
 }
 q.oninput=suggestions;q.onfocus=suggestions;
 erase.onclick=()=>{q.value='';q.focus();suggestions();if(home&&query){query='';limit=12;render();setURL(true)}};
 if(!home)return;
 const more=$('.more'),empty=$('#empty');
 function render(){
    const available=all.filter(el=>(!section||el.dataset.section===section||(el.dataset.subjects||el.dataset.subject).split(' ').includes(section))&&(!onlySaved||saved.has(el.dataset.id)));
    const gradeSet=new Set(available.flatMap(el=>(el.dataset.grades||el.dataset.grade).split(' ')));
    if(!gradeSet.has(grade))grade='';
    grades.forEach(b=>{
      const g=b.dataset.grade;
      b.hidden=!!g&&!gradeSet.has(g);
      b.setAttribute('aria-pressed',String(g===grade));
    });
    $('.grades').hidden=!available.length;
    $('.grades').classList.toggle('limited',gradeSet.size<7);
    $('.courses').hidden=onlySaved||!grade||section==='comics';
    for(const b of $$('[data-course]')) b.hidden=!!b.dataset.course&&!all.some(c=>c.dataset.grade===grade&&c.dataset.subject===b.dataset.course);
    for(const a of $$('.material-days a')){
      if(new URL(a.href).searchParams.get('q')===query)a.setAttribute('aria-current','true');
      else a.removeAttribute('aria-current');
    }
    for(const b of $$('[data-course]')) b.setAttribute('aria-pressed',String(b.dataset.course===(section==='comics'?'':section)));
    const matches=new Set(query?find(query):all);
    const eligible=available.filter(el=>(!grade||(el.dataset.grades||el.dataset.grade).split(' ').includes(grade))&&matches.has(el));
    const kinds=new Set(eligible.map(el=>el.dataset.kind));
    if(!kinds.has(format))format='';
    for(const b of $$('[data-kindpick]')){
      b.hidden=!!b.dataset.kindpick&&!kinds.has(b.dataset.kindpick);
      b.setAttribute('aria-pressed',String(format===b.dataset.kindpick));
    }
    const filtered=eligible.filter(el=>!format||el.dataset.kind===format);
    if(!grade&&!query&&!onlySaved&&!format&&!section){
      const picks=['white-v5','pdf-it-7-008-lesson','pdf-tech-8-004-lesson','pdf-tech-8-007-lesson','pdf-project-10-016-lesson','pdf-it-5-015-lesson','pdf-tech-6-029-lesson','pdf-tech-7-028-lesson','pdf-it-8-014-lesson','pdf-project-10-015-lesson','pdf-it-7-014-lesson','pdf-tech-8-014-class-a','pdf-tech-9-015-lesson','pdf-it-11-014-lesson','pdf-it-9-013-lesson','steps'];
      const priority=el=>{if(el.dataset.new)return -1;const n=picks.indexOf(el.dataset.id);return n<0?100:n};
      filtered.sort((a,b)=>priority(a)-priority(b));
    }
    const visible=new Set(filtered.slice(0,grade?filtered.length:limit));
    all.forEach(el=>el.hidden=!visible.has(el));
    const grid=$('.catalog-list');
    const showing=$$('.card').filter(c=>!c.hidden);
    if([...visible].some((el,i)=>showing[i]!==el))for(const el of visible)grid.append(el);
    $('#count').textContent='Материалов · '+filtered.length;
    $('#title').textContent=onlySaved?'Закладки':query?'Результаты поиска':names[section]||(grade?grade+' класс':'Все материалы');
    $('#home-link').classList.toggle('current',!(section||grade||query||onlySaved||format));
    $('#catalog-link').classList.toggle('current',!onlySaved&&section!=='comics'&&!!(section||grade||query));
    $('#comic-link').classList.toggle('current',section==='comics');
    savedLink.classList.toggle('active',onlySaved);
    $('.clear-section').hidden=!(section||grade||query||onlySaved||format);
    $('#search-summary').hidden=!query;
    $('#search-summary span').textContent='«'+query+'» · '+filtered.length;
    more.hidden=!!grade||filtered.length<=limit;
    empty.hidden=filtered.length>0;
    empty.classList.toggle('for-saved',onlySaved);
    $('#empty h3').textContent=onlySaved?'Закладок пока нет':'Ничего не найдено';
    $('#empty p').textContent=onlySaved?'Нажми на значок закладки в карточке, чтобы сохранить материал в этом браузере.':'Измени запрос или выбери другой класс.';
    for(const a of $$('.tile')){
      if(section===a.dataset.pick)a.setAttribute('aria-current','true');else a.removeAttribute('aria-current');
    }
 }
 function setURL(replace=false){
   const url=new URL(location.href);
   ['q','grade','section','saved','show','format'].forEach(s=>url.searchParams.delete(s));
   if(format)url.searchParams.set('format',format);
   if(query)url.searchParams.set('q',query);
   if(grade)url.searchParams.set('grade',grade);
   if(section)url.searchParams.set('section',section);
   if(onlySaved)url.searchParams.set('saved','1');
   if(limit>12)url.searchParams.set('show',limit);
   url.hash='materials';
   if(url.href!==location.href)try{history[replace?'replaceState':'pushState'](null,'',url)}catch{}
 }
 function sync(){
   const p=new URLSearchParams(location.search);
   format=p.get('format')||'';onlySaved=p.get('saved')==='1';
   query=(p.get('q')||'').trim().slice(0,96);
   const name=p.get('section');
   section=!onlySaved&&Object.hasOwn(names,name)?name:'';
   grade=p.get('grade')||'';
   limit=Math.max(12,Math.min(all.length,parseInt(p.get('show'))||12));
   q.value=query;erase.hidden=!query;close();render();
 }
 function display(next='',savedOnly=false,term=''){
    const fromGrade=grade;
    format='';section=next;onlySaved=savedOnly;limit=12;query=term;
    grade=next&&fromGrade&&all.some(c=>c.dataset.grade===fromGrade&&(c.dataset.section===next||c.dataset.subject===next))?fromGrade:'';
    q.value=term;erase.hidden=!term;
    close();render();setURL();
    catalog.scrollIntoView();
 }
 $$('[data-course]').forEach(b=>b.onclick=()=>{section=b.dataset.course;format='';limit=12;render();setURL();catalog.scrollIntoView()});
 $$('[data-kindpick]').forEach(b=>b.onclick=()=>{format=b.dataset.kindpick;limit=12;render();setURL();catalog.scrollIntoView()});
 grades.forEach(b=>b.onclick=()=>{grade=b.dataset.grade;limit=12;if(grade&&section&&!all.some(c=>c.dataset.grade===grade&&(c.dataset.subject===section||c.dataset.section===section)))section='';render();setURL();catalog.scrollIntoView()});
 $$('#empty .reset,.clear-section,#search-summary button').forEach(b=>b.onclick=()=>display());
 search.onsubmit=e=>{e.preventDefault();const term=q.value.trim();q.blur();display('',false,term)};
 $$('.material-days a,.bz-grades a').forEach(el=>el.onclick=e=>{
   if(!plain(e))return;
   e.preventDefault();history.pushState(null,'',el.href);sync();catalog.scrollIntoView();
 });
 $$('[data-pick]').forEach(el=>el.onclick=e=>{
   if(!plain(e))return;
   e.preventDefault();display(el.dataset.pick==='all'?'':el.dataset.pick);
 });
 savedLink.onclick=e=>{if(plain(e)){e.preventDefault();display('',!onlySaved)}};
 more.onclick=()=>{
   const previous=all.filter(c=>!c.hidden);
   limit+=12;render();setURL(true);
   const first=$$('.card').find(c=>!c.hidden&&!previous.includes(c));
   first?.querySelector('h3 a').focus({preventScroll:true});
   if(first&&first.getBoundingClientRect().top>innerHeight*.84)first.scrollIntoView({block:'start'});
 };
 function resume(){
   for(const c of all){
     if(!c.dataset.pages||!c.querySelector('.read')||c.dataset.id==='white-v5')continue;
     const a=c.querySelector('.read'),url=c.querySelector('h3 a').href;
     try{const n=Number(localStorage.getItem('byteznaniy-'+c.dataset.id+'-v1-page'));
     const on=Number.isInteger(n)&&n>1&&n<Number(c.dataset.pages);
     a.href=url+(on?'#p'+n:'');if(!c.dataset.id.endsWith('-class-a'))a.lastChild.textContent=on?'Продолжить · '+n:'Читать'}catch{}
   }
   const a=$('#featured-read');
   try{
     const n=Number(localStorage.getItem('stranger-page'));
     if(Number.isInteger(n)&&n>=2&&n<35){
       a.hash=String(n);
       a.querySelector('b').textContent='Продолжить';
       $('#featured-size').textContent='Стр. '+n+' из 35';
     }
   }catch{}
 }
 sync();resume();
 window.addEventListener('popstate',sync);
 window.addEventListener('pageshow',()=>{saved=currentSaved();bookmarks();resume();render()});
 window.addEventListener('storage',e=>{if(e.key===KEY){saved=currentSaved();bookmarks();render()}});
})();

;(()=>{
 if(document.querySelector('script[src*="assets/downloads.js"]'))return;
 const s=document.createElement('script');
 s.src=new URL('../assets/downloads.js?v=1.2.2',document.currentScript.src).href;
 document.head.append(s);
})();
