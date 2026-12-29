/* Shared workspace behavior. Demo bookings contain catalogue IDs only. */
const Portal=(()=>{
  "use strict";
  const {$,$$,ar,t,icon,face,esc,services,doctors,read,save,days,dayStr,timeStr,visits,free,modal,toast}=DL;
  const role=['patient','doctor','reception'].find(r=>document.body.classList.contains('role-'+r));
  const dr=role==='doctor',desk=role==='reception',patient=role==='patient';
  const view=document.body.dataset.view,params=new URLSearchParams(location.search);
  const people=$$('#people option').map(x=>({name:x.value,id:x.textContent.trim()}));
  const names=t(['Omar Ali Hassan','Mariam Hassan','Karim Adel','Nour Saleh','Youssef Mahmoud','Huda Samir','Tarek Fouad','Salma Ibrahim','Ziad Hamdy','Rana Khaled','Dina Farouk','Hassan Nabil'],['عمر علي حسن','مريم حسن','كريم عادل','نور صالح','يوسف محمود','هدى سمير','طارق فؤاد','سلمى إبراهيم','زياد حمدي','رنا خالد','دينا فاروق','حسن نبيل']);
  const cancel=t('Cancel','إلغاء'),confirm=t('Confirm','تأكيد'),saved=t('Saved in this browser','تم الحفظ في هذا المتصفح'),saveText=t('Save','حفظ');
  const only=t('Demo only. Enter fictional data.','للتجربة فقط. أدخل بيانات خيالية.');
  const text=(node)=>node?.textContent.trim()||'';
  const make=(html)=>{const tpl=document.createElement('template');tpl.innerHTML=html.trim();return tpl.content.firstElementChild};
  const put=(key,val,session=true)=>save(key,val,session);
  const get=(key,def,session=true)=>read(key,def,session);
  const bind=(btn,fn)=>{if(!btn)return;btn.removeAttribute('popovertarget');btn.onclick=fn};
  function error(box,msg){let p=$('.inlineError',box);if(!p){p=make('<p class="inlineError" role="alert"></p>');box.append(p)}p.textContent=msg;p.scrollIntoView({block:'nearest'})}
  function dismiss(el){if(el?.matches(':popover-open'))el.hidePopover()}
  function confirmBox(title,desc,callback,verb=confirm){
    const box=modal(title,`<p>${desc}</p><div class="end"><button class="btn sm outline" data-dismiss>${t('Back','رجوع')}</button><button class="btn sm primary" id="dl-yes">${verb}</button></div>`);
    $('#dl-yes').onclick=()=>{box.close();callback()}
  }
  function editForm(title,fields,onSubmit,submit=saveText,help=only){
    const box=modal(title,`<form class="dlForm"><p class="fieldHint">${help}</p>${fields}<div class="end"><button class="btn sm outline" data-dismiss type="button">${cancel}</button><button class="btn sm primary" type="submit">${submit}</button></div></form>`);
    const form=$('form',box);
    form.onsubmit=e=>{e.preventDefault();const ok=onSubmit(Object.fromEntries(new FormData(form)),form);if(ok!==false)box.close()};
    $('input,textarea,select',form)?.focus();
    return box
  }
  const panel=(id,heading)=>{
    let el=document.getElementById(id);
    if(!el){
      el=make(`<section class="panel actionsLog" id="${id}"><div class="ph"><h2>${heading}</h2></div><div class="items"></div></section>`);
      ($('main>.stats')||$('main>.head')||$('main').firstElementChild).after(el);
    }
    return el;
  };
  const roleLink=make(`<a href="../sign-in.html" aria-label="${t('Switch workspace','تبديل مساحة العمل')}" title="${t('Switch workspace','تبديل مساحة العمل')}">${icon('grid',18)}</a>`);
  $('.side .role')?.append(roleLink);
  const yourId=view.match(/^patient-(\d+)/)?.[1];
  const selected=people.findIndex(person=>person.id==='PT-'+params.get('patient'));
  if(dr){
    const idx=yourId||params.get('patient')||(view==='dashboard'?'1031':null);
    if(idx)$$('main a[href="dental-chart.html"],main a[href="diagnosis.html"]').forEach(a=>a.href+='?patient='+encodeURIComponent(idx));
    const tabs=$$('main>.tabs>input[type=radio]');
    if(['diagnosis','dental-chart','treatment-planning'].includes(view)&&tabs[selected])tabs[selected].checked=true;
    const rememberTab=()=>{
      const active=tabs.findIndex(e=>e.checked);
      if(people[active]&&['diagnosis','dental-chart','treatment-planning'].includes(view)) {
        const id=people[active].id.slice(3);
        $$('.side nav a').filter(a=>/dental-chart|diagnosis|treatment-planning/.test(a.href)).forEach(a=>{a.href=a.href.split('?')[0]+'?patient='+id});
        params.set('patient',id);
      }
    };
    tabs.forEach(el=>el.addEventListener('change',rememberTab));rememberTab()
  }
  $$('.tbar .language,.tbar .switch').forEach(a=>a.addEventListener('click',()=>{if(params.size)a.search=params.toString()}));
  const notifKey='.seen.'+role;
  const markRead=()=>{$('.main').classList.add('notifRead');$('.side .cnt')?.setAttribute('hidden','');$$('.unread').forEach(n=>n.classList.remove('unread'));put(notifKey,true,false)};
  if(get(notifKey,false,false)||view==='notifications'||view==='messages')markRead();
  $('.bellb')?.addEventListener('click',markRead);
  if(view==='invoice')$('.head').append(make(`<button class="btn sm primary noprint" id="doPrint">${icon('print')}${t('Print invoice','طباعة الفاتورة')}</button>`));
  $('#doPrint')?.addEventListener('click',()=>window.print());
  function search(){
    const input=$('#q');if(!input)return;
    const registered=get('.registered',[]);registered.forEach(({id,name})=>people.push({id,name,guest:true}));
    const desc=t('Search by name or patient ID','ابحث بالاسم أو رقم المريض');
    input.removeAttribute('list');input.setAttribute('autocomplete','off');input.title=desc;
    const box=make('<div class="searchPanel" hidden></div>');input.parentNode.append(box);
    const normalize=v=>v.toLowerCase().replace(/[أإآ]/g,'ا').replace(/[^\p{L}\p{N}]/gu,'');
    const fit=(term)=>people.filter(p=>normalize(p.name+p.id).includes(normalize(term)));
    function openPerson(person){
      const id=person.id.replace('PT-','');
      if(dr&&!person.guest)location.href='patient-'+id+'.html';
      else if(person.guest){
        const r=get('.registered',[]).find(g=>g.id===person.id);modal(esc(person.name),`<p dir="ltr">${esc(person.id)}</p><p class="wideText">${esc(r.phone)}</p><p>${esc(doctors[r.d]?.[0])}</p>`)
      }else location.href='appointments.html?patient='+encodeURIComponent(id)
    }
    const results=(value,where)=>{
      const list=fit(value);
      where.replaceChildren();
      if(!list.length)where.append(make(`<p class="fieldHint">${t('No matching patient','لم يتم العثور على مريض')}</p>`));
      list.forEach(person=>{
        const item=make(`<button class="resultButton" type="button">${esc(person.name)}<small dir="ltr">${esc(person.id)}</small></button>`);
        item.onclick=()=>openPerson(person);where.append(item)
      });where.hidden=false;
    };
    input.oninput=input.onfocus=()=>results(input.value,box);
    input.form.onsubmit=e=>{e.preventDefault();const candidates=fit(input.value);if(candidates.length===1)openPerson(candidates[0]);else results(input.value,box)};
    input.addEventListener('keydown',e=>{if(e.key==='ArrowDown'){e.preventDefault();$('button',box)?.focus()}});
    input.form.onkeydown=e=>{if(e.key==='Escape'){input.focus();box.hidden=true}};
    document.addEventListener('click',e=>{if(!input.form.contains(e.target))box.hidden=true});
    input.form.addEventListener('focusout',e=>{if(!input.form.contains(e.relatedTarget))box.hidden=true});
    const mobile=make(`<button class="mobileFind" aria-label="${desc}">${icon('search',21)}</button>`);
    $('.tools').prepend(mobile);
    mobile.onclick=()=>{
      modal(t('Find a patient','البحث عن مريض'),`<input type="search" id="mFind" aria-label="${desc}" placeholder="${desc}"><div id="mResults"></div>`);
      $('#mFind').oninput=e=>results(e.target.value,$('#mResults'));results('',$('#mResults'));$('#mFind').focus()
    };
    if(view==='appointments'&&desk&&selected>=0){
      const person=people[selected];$('#am2').checked=true;
      const target=$('#am2').parentElement.querySelector('.tp').children[2];
      const rows=$$('tbody tr',target);rows.forEach(row=>row.hidden=!row.textContent.includes(person.id));
      const banner=make(`<div class="wsAction"><strong>${esc(person.name)} · <bdi>${esc(person.id)}</bdi></strong><a href="appointments.html" class="textBtn">${t('Clear search','مسح البحث')}</a></div>`);
      $('.head').after(banner);
      if(!rows.some(r=>!r.hidden))banner.after(make(`<p>${t('No sample visits for this patient.','لا توجد زيارات لهذا المريض.')}</p>`))
    }
    if(view==='patients'){
      const filter=make(`<div class="sf"><label class="sr" for="filterList">${desc}</label>${icon('search',18)}<input type="search" id="filterList" placeholder="${t('Filter patients','تصفية المرضى')}"></div>`);
      $('.fbar').append(filter);const empty=make('<p class="fieldHint" hidden></p>');$('.tw').after(empty);
      const update=()=>{const term=$('#filterList').value;const rows=$$('.flt tbody tr');
        rows.forEach(r=>r.hidden=!normalize(text($('.who2',r))).includes(normalize(term)));
        empty.hidden=!term||rows.some(r=>!r.hidden&&getComputedStyle(r).display!=='none')||$('#sg-new')?.checked;
        empty.textContent=t('No matching patient in this group.','لا يوجد مريض مطابق في هذه المجموعة.')};
      $('#filterList').oninput=update;$$('.chips input').forEach(r=>r.onchange=update);
    }
  }
  search();
  function drawVisits(){
    if(!['dashboard','schedule','appointments'].includes(view))return;
    const list=visits().filter(v=>patient?!v.block&&!v.p:desk||!v.block||v.d===3).filter(v=>!desk||selected<0||v.p===selected).sort((a,b)=>(a.day+a.time).localeCompare(b.day+b.time));
    if(!list.length){$('#myVisits')?.remove();return}
    const holder=panel('myVisits',patient?t('Your demo bookings','حجوزاتك التجريبية'):t('Clinic bookings','حجوزات العيادة'));
    const host=$('.items',holder);
    host.replaceChildren();
    list.forEach(v=>{
      const info=desk?get('.visitNotes.'+v.id,''):'';
      const who=v.block?t('Blocked time','وقت محجوز'):services[v.s][0]+(!patient?' · '+(names[v.p||0]||''):'');
      const row=make(`<div class="visitLine">${face(v.d)}<div><strong>${esc(who)}</strong><small>${doctors[v.d][0]} · ${v.duration||DL.durations[v.s]}${t(' min',' دقيقة')}</small>${info?'<small class="clipText">'+esc(info)+'</small>':''}</div>
        <time>${icon('calendar',18)}${dayStr(v.day)} · ${timeStr(v.time)}</time><div class="acts">
        ${v.block?'':`<a class="btn quiet xs" href="../book.html?edit=${encodeURIComponent(v.id)}">${t('Reschedule','تعديل الموعد')}</a>`}
        <button class="btn xs danger">${v.block?t('Unblock','إتاحة الموعد'):cancel}</button></div></div>`);
      $('button',row).onclick=()=>confirmBox(v.block?t('Unblock this time?','إتاحة هذا الموعد؟'):t('Cancel this visit?','إلغاء هذا الموعد؟'),esc(who)+' · '+dayStr(v.day)+' · '+timeStr(v.time),()=>{
        put('.visits',visits().filter(x=>x.id!==v.id),false);drawVisits();toast(t('Schedule updated','تم تحديث الجدول'))
      });
      host.append(row)
    });
    if(selected>=0&&desk)holder.scrollIntoView({block:'nearest'});
  }
  drawVisits();
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
  if(patient){
    $$('button[data-book=new]').forEach(btn=>bind(btn,()=>location.href='../book.html'));
    const cancelled=get('.scheduleUpdates',{},false).a3098?.status==='cancelled';
    const sampleTime=get('.omarTime',null,false);
    if(cancelled&&$('.next')){
      $('.next .ph .tag').textContent=t('Cancelled','ملغي');
      $('.next .ph .tag').className='tag tag-bad';
      $('.next .acts').innerHTML='<a class="btn sm white" href="../book.html">'+t('Book appointment','احجز موعدًا')+'</a>';
      if(view==='dashboard'){$('.stats .stat strong').textContent=t('Cancelled','ملغي');$('.stats .stat small').textContent=t('View appointments','عرض المواعيد')}
    }
    if(sampleTime&&!cancelled){
      const {day,time}=sampleTime;
      const when=dayStr(day,{weekday:'long',year:'numeric',month:'long',day:'numeric'});
      if($('.next .when')){$('.next .when').textContent=when;$('.next .when+p').textContent=timeStr(time)+' · '+t('45 min','45 دقيقة')}
      if(view==='dashboard'){
        $('.stats .stat strong').textContent=dayStr(day,{month:'short',day:'numeric'});
        $('.stats .stat small').textContent=timeStr(time)+' · '+doctors[3][0]
      }
      if($('#resch .recap p b'))$('#resch .recap p b').textContent=dayStr(day)+' · '+timeStr(time);
      if($('#ap .kv'))$$('#ap dd').forEach(dd=>{if(/2026|٢٠٢٦/.test(dd.textContent))dd.textContent=when;else if(/10:30|١٠:٣٠/.test(dd.textContent))dd.textContent=timeStr(time)})
    }
    const res=$('#resch');if(res){
      if($('.next h2'))$('.next h2').textContent=t('Sample visit','زيارة العينة');
      if(view==='dashboard'&&$('.stats .stat .sl'))$('.stats .stat .sl').textContent=t('Sample appointment','موعد تجريبي');
      const submit=$('[popovertarget=demo]',res);if(submit)submit.textContent=t('Save new time','حفظ الموعد الجديد');

      $('input[type=date]',res).min=days[0];$('input[type=date]',res).value=days.includes($('input[type=date]',res).value)?$('input[type=date]',res).value:days[0];
      bind($('[popovertarget=demo]',res),()=>{
        const day=$('input[type=date]',res).value,time=['10:00','11:30','14:00'][+$('select',res).value];
        if(!day||day<days[0]||new Date(day+'T12:00').getDay()===5||!free({s:2,d:3,day,time},'sample'))return error(res,t('Choose a free future slot, Saturday through Thursday.','اختر موعدًا متاحًا من السبت إلى الخميس.'));
        put('.omarTime',{day,time},false);location.reload()
      })
    }
  }
  if(view==='schedule'&&dr){
    bind($('.head [popovertarget=demo]'),()=>editForm(t('Block time','حجز وقت للطبيب'),`
      <label>${t('Date','التاريخ')}<input type="date" name="day" min="${days[0]}" value="${days[0]}" required></label>
      <label>${t('Time','الوقت')}<select name="time">${DL.times.map(h=>`<option value="${h}">${timeStr(h)}</option>`).join('')}</select></label>`,
      (data,form)=>{
        const entry={...data,d:3,s:0,duration:60,block:true,id:Date.now().toString(36)};
        if(!free(entry)||new Date(entry.day+'T12:00').getDay()===5){error(form,t('Choose another clinic time.','اختر موعدًا آخر.'));return false}
        put('.visits',[...visits(),entry],false);drawVisits();toast(saved)
      },saveText,t('Reserve one hour for Dr. Sarah Ahmed in the demo calendar.','حجز ساعة للدكتورة سارة أحمد في الجدول التجريبي.')))
  }
  return {role,dr,desk,patient,view,selected,people,names,cancel,confirm,saved,saveText,only,text,make,put,get,bind,error,dismiss,confirmBox,editForm,panel,drawVisits};
})();
// The compact profile link must keep its purpose when only initials are visible.
document.querySelectorAll('a.me').forEach(link => {
  const purpose = document.documentElement.lang === 'ar' ? 'الملف الشخصي والإعدادات' : 'Profile and settings';
  link.querySelector('.ava')?.removeAttribute('aria-hidden');
  const hint = document.createElement('span');
  hint.className = 'sr';
  hint.textContent = purpose + ' ';
  link.prepend(hint);
});
document.querySelectorAll('.cwrap').forEach(chart => {
  const ar = document.documentElement.lang === 'ar';
  const hint = document.createElement('p');
  hint.textContent = ar ? 'مرّر أفقيًا لعرض كل الأسنان' : 'Scroll sideways to see all teeth.';
  hint.style.marginBlock = '0 8px';
  chart.before(hint);
  chart.setAttribute('role', 'region');
  chart.setAttribute('aria-label', ar ? 'مخطط الأسنان' : 'Dental chart');
  const update = () => {
    hint.hidden = chart.scrollWidth <= chart.clientWidth;
    chart.tabIndex = hint.hidden ? -1 : 0;
  };
  update();
  if (window.ResizeObserver) new ResizeObserver(update).observe(chart);
});
