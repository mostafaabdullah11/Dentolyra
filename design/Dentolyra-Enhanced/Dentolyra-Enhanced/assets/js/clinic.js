(() => {
  "use strict";
  const {$,$$,t,ar,dark,esc,icon,doctors,services,durations,matches,face,art,svcFor,read,save,reset,folder,days,dayStr,times,timeStr,visits,free,stamp,toast,modal}=DL;
  const page=document.body.dataset.page,home=page==='index',booking=page==='book';
  const url=new URL(location.href), query=url.searchParams;
  const logo='<a class="brand" href="index.html" dir="ltr"><img alt="" width="44" height="44" src="../assets/images/logo.svg">Dentolyra</a>';
  const language=t('العربية','English'),mode=dark?t('Light mode','الوضع الفاتح'):t('Dark mode','الوضع الداكن');
  const book=t('Book appointment','احجز موعدًا'),sign=t('Sign in','تسجيل الدخول'),find=t('Find a time','ابحث عن موعد'),back=t('Back','رجوع'),next=t('Continue','متابعة');
  const sections=[['home',t('Home','الرئيسية')],['services',t('Services','الخدمات')],['dentists',t('Our dentists','أطباؤنا')],['booking',t('How it works','طريقة الحجز')],['faq',t('FAQs','الأسئلة الشائعة')]];
  const links=sections.map(([id,label],i)=>`<a href="#${id}" ${i===0?'aria-current="location"':''}>${label}</a>`).join('');
  const cta=`<a href="book.html" class="solid">${icon('calendar',19)}${book}</a>`;

  const actions=`<a class="skin" data-swap="${folder(ar,!dark)}" aria-label="${mode}" title="${mode}">${icon(dark?'sun':'moon',21)}</a>
      <a class="translate" lang="${ar?'en':'ar'}" data-swap="${folder(!ar,dark)}">${icon('globe',18)}${language}</a>`;
  const header=`<a class="jump" href="#main">${t('Skip to content','تخطَّ إلى المحتوى')}</a><header class="mast"><div class="limit">
    ${logo}${home?`<nav aria-label="${t('Main','القائمة الرئيسية')}">${links}</nav>`:''}
    <div class="utilities">${actions}${home?`<a class="enter" href="sign-in.html">${sign}</a>${cta}
    <button id="navOpen" aria-label="${t('Menu','القائمة')}" aria-expanded="false" aria-controls="drawer">${icon('menu',23)}</button>`:`<a class="enter" href="index.html">${sections[0][1]}</a>`}</div>
    ${home?`<div id="drawer" hidden>${links}<a href="#team">${t('Clinic team','فريق العيادة')}</a><a href="sign-in.html">${sign}</a>${cta}</div>`:''}
    </div></header>`;
  function syncLinks(){
    $$('[data-swap]').forEach(a=>a.href='../'+a.dataset.swap+'/'+page+'.html'+url.search+location.hash)
  }
  const roleList=[
    ['patient','user',t('Patient portal','بوابة المريض'),t('See your visits, treatment plan, documents and invoices.','تابع مواعيدك وخطة علاجك ومستنداتك وفواتيرك.')],
    ['doctor','doctor',t('Doctor workspace','مساحة الطبيب'),t('Review patient files, dental charts and clinical notes.','راجع ملفات المرضى ومخططات الأسنان والملاحظات.')],
    ['reception','desk',t('Reception desk','مكتب الاستقبال'),t('Organize appointments, check patients in and manage billing.','نظّم المواعيد وسجّل وصول المرضى وتابع الفواتير.')]
  ];
  const roles=roleList.map(([id,symbol,name,text])=>`<a class="portalLink" href="${id}/dashboard.html"><span class="symbol">${icon(symbol,25)}</span><span><strong>${name}</strong><small>${text}</small></span></a>`).join('');
  const disclaimer=t('Interactive demo with fictional data. No real appointments or messages are sent.','نموذج تفاعلي ببيانات خيالية. لا يتم حجز مواعيد فعلية أو إرسال رسائل حقيقية.');
  const minutes=i=>(booking&&old?.s===i&&old.duration||durations[i])+t(' min',' دقيقة');
  const labelDay=d=>(d===days[0] && new Date(d+'T12:00:00').getDate()===new Date(Date.now()+86400000).getDate())?t('Tomorrow','غدًا')+', '+dayStr(d,{month:'short',day:'numeric'}):dayStr(d);
  const opt=(v,label)=>`<option value="${v}">${label}</option>`;
  const allDentists=t('Any dentist','أي طبيب');
  function picker(id,symbol,label,opts){return `<label class="picker"><span class="symbol">${icon(symbol,25)}</span><span class="selectText"><strong>${label}</strong><select id="${id}" aria-label="${label}">${opts}</select></span>${icon('down',18)}</label>`}
  function homePage(){
    const steps=t([
      ['Choose your service','Select a service to see the dentists who offer it.'],
      ['Pick a time','Check available days and times for your dentist.'],
      ['Confirm your visit','Review your choices and enter the demo code.']
    ],[['اختر الخدمة','حدّد الخدمة لتظهر لك قائمة الأطباء المتاحين.'],['اختر الموعد','راجع الأيام والأوقات المتاحة لدى طبيبك.'],['أكّد زيارتك','راجع تفاصيل موعدك وأدخل رمز التأكيد التجريبي.']]);
    const faq=t([
      ['Do I need an account to book?','No. Choose a service and time, then enter the sample code 2468 to complete a demo booking. No email or phone number is required.'],
      ['Can I change my appointment?','Yes. Open the patient portal, go to Appointments and choose Reschedule or Cancel on a visit you added. Demo bookings stay in this browser.'],
      ['Where can I find my treatment plan?','Choose Sign in, then Patient portal. You can review your treatment plan, visit notes and prescriptions there.'],
      ['How can the clinic team sign in?','Choose Sign in and open Doctor workspace or Reception desk to explore the sample clinic. No password is needed.']
    ],[
      ['هل أحتاج إلى حساب للحجز؟','لا. اختر الخدمة والموعد ثم أدخل الرمز التجريبي 2468 لتجربة الحجز. لن تحتاج إلى بريد إلكتروني أو رقم هاتف.'],
      ['هل يمكنني تغيير موعدي؟','نعم. افتح المواعيد في بوابة المريض واختر تعديل الموعد أو إلغاءه للزيارات التي أضفتها. تُحفظ حجوزات التجربة في هذا المتصفح.'],
      ['أين أجد خطة علاجي؟','اختر تسجيل الدخول ثم بوابة المريض لمراجعة خطة العلاج وملاحظات الطبيب والوصفات.'],
      ['كيف يدخل فريق العيادة؟','اختر تسجيل الدخول ثم مساحة الطبيب أو مكتب الاستقبال لاستعراض العيادة ببيانات تجريبية وبدون كلمة مرور.']
    ]);
    const svcCards=services.map(([name],i)=>`<button class="treatment shade${i}" data-info="${i}"><span class="cross">${icon('plus',19)}</span>${art(i)}<strong>${name}</strong></button>`).join('');
    const docCards=doctors.map(([name,field],i)=>`<article class="special"><button class="headshot" aria-label="${name}" data-doctor="${i}">${face(i)}</button><h3>${name}</h3><p>${field}</p><button class="softButton" data-doctor="${i}">${icon('calendar',18)}${t('View availability','المواعيد المتاحة')}</button></article>`).join('');
    return `<main id="main">
      <section id="home" class="splash">
        <div class="scene" aria-hidden="true"><img src="../assets/images/${dark?'orbit-dark':'harmony'}.webp" alt="" fetchpriority="high"></div>
        <div class="limit intro"><div class="headline">
          <h1>${t('Your smile,','ابتسامتك')}<br><span>${t('in harmony.','بكلّ تناغم.')}</span></h1>
          <p>${t('Find the right dentist, choose a time, and book your visit in one place.','اختر طبيبك والوقت المناسب لك، واحجز زيارتك في مكان واحد.')}</p>
          <div class="heroActions">${cta}<a class="meet" href="#dentists"><span class="faces">${[0,2,1].map(face).join('')}</span>${t('Meet our dentists','تعرّف على أطبائنا')}</a></div>
        </div></div>
      </section>
      <form id="finder" class="limit">
        ${picker('service','tooth',t('Service','الخدمة'),opt(-1,t('Choose a service','اختر الخدمة'))+services.map((s,i)=>opt(i,s[0])).join(''))}
        ${picker('dentist','doctor',t('Dentist','الطبيب'),opt(-1,allDentists)+doctors.map((d,i)=>opt(i,d[0])).join(''))}
        ${picker('date','calendar',t('Date','التاريخ'),opt('',t('Select a date','اختر التاريخ'))+days.map(d=>opt(d,labelDay(d))).join(''))}
        <button class="solid" type="submit">${icon('search',21)}${find}</button>
      </form>
      <section class="limit group" id="services">
        <div class="sectionTitle"><h2>${t('Our services','خدماتنا')}</h2><button class="moreLink" aria-expanded="false" aria-controls="catalog" id="showAll">${t('View all services','كل الخدمات')}${icon('grid',17)}</button></div>
        <div class="catalog" id="catalog">${svcCards}</div>
      </section>
      <section class="limit group" id="dentists"><div class="sectionTitle"><h2>${t('Meet our dentists','تعرّف على أطبائنا')}</h2></div>
        <div class="roster">${docCards}</div>
      </section>
      <section class="group limit how" id="booking">
        <img src="../assets/images/hero.webp" loading="lazy" alt="" width="1536" height="1024">
        <div><h2>${t('How it works','طريقة الحجز')}</h2>
        ${steps.map(([title,text],i)=>`<div class="howStep"><span class="symbol">${icon(['tooth','calendar','check'][i],23)}</span><div><h3>${title}</h3><p>${text}</p></div></div>`).join('')}${cta}</div>
      </section>
      <section class="access group" id="team"><div class="limit"><h2>${t('One clinic, three workspaces','عيادة واحدة وثلاث مساحات عمل')}</h2><div class="roleGrid">${roles}</div></div></section>
      <section class="limit group faqs" id="faq"><h2>${t('Common questions','الأسئلة الشائعة')}</h2><div>${faq.map(([q,a])=>`<details name="faqs"><summary>${q}${icon('plus',21)}</summary><p>${a}</p></details>`).join('')}</div></section>
    </main>
    <footer><div class="limit"><div class="footLinks">${logo}<div>${links}<a href="sign-in.html">${sign}</a></div></div><div class="credits"><small>${disclaimer}</small><a href="design-system.html">${t('Design system','نظام التصميم')}</a></div></div></footer>`;
  }
  function wireHome(){
    const menu=$('#drawer'),hamburger=$('#navOpen');
    const closeNav=()=>{menu.hidden=true;hamburger.setAttribute('aria-expanded','false')};
    hamburger.onclick=()=>{menu.hidden=!menu.hidden;hamburger.setAttribute('aria-expanded',String(!menu.hidden))};
    document.addEventListener('click',e=>{if(!hamburger.contains(e.target))closeNav()});
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden){closeNav();hamburger.focus()}});
    const mark=()=>{
      const item=sections.filter(([key])=>$('#'+key).getBoundingClientRect().top<=145).pop()||sections[0];
      $$('nav a').forEach(a=>a.hash==='#'+item[0]?a.setAttribute('aria-current','location'):a.removeAttribute('aria-current'));
    };
    document.addEventListener('scroll',mark,{passive:true});mark();
    window.addEventListener('hashchange',syncLinks);
    const s=$('#service'),d=$('#dentist'),day=$('#date');
    $$('.picker').forEach(p=>p.addEventListener('click',e=>{
      const el=$('select',p);
      if(e.target===el||!el.showPicker)return;
      e.preventDefault();el.focus();try{el.showPicker()}catch{}
    }));
    function compatible(){
      const list=matches[s.value]||[0,1,2,3];
      if(!list.includes(+d.value))d.value=-1;
      Array.from(d.options).forEach(o=>o.disabled=o.hidden=o.value!=='-1'&&!list.includes(+o.value));
      if(list.length===1)d.value=list[0];
    }
    if(services[query.get('s')])s.value=query.get('s');
    if(doctors[query.get('d')])d.value=query.get('d');
    if(days.includes(query.get('day')))day.value=query.get('day');
    function syncFinder(){compatible();url.search=new URLSearchParams({s:s.value,d:d.value,day:day.value});syncLinks()}
    compatible();$('#finder').onchange=syncFinder;
    $('#finder').onsubmit=e=>{
      e.preventDefault();
      if(+s.value===-1&&+d.value===-1){s.focus();if(s.showPicker){try{s.showPicker()}catch{}}return}
      const chosen=services[s.value]?+s.value:svcFor(+d.value);
      location.href='book.html?'+new URLSearchParams({s:chosen,d:d.value,day:day.value,step:services[s.value]?2:1});
    };
    $('#showAll').onclick=e=>{
      const open=$('#catalog').classList.toggle('fullList');
      e.currentTarget.setAttribute('aria-expanded',String(open));
      e.currentTarget.innerHTML=open?t('Show fewer','عرض أقل')+icon('minus',18):t('View all services','كل الخدمات')+icon('grid',17)
    };
    $$('[data-info]').forEach(b=>b.onclick=()=>{
      const i=+b.dataset.info;
      modal(services[i][0],`<div class="infoArt shade${i}">${art(i)}</div><p>${services[i][1]}</p>
        <p class="duration">${icon('clock',18)}${minutes(i)}</p>
        ${matches[i].map(d=>`<a class="person" href="book.html?s=${i}&d=${d}&step=2">${face(d)}<span>${doctors[d][0]}<small>${doctors[d][1]}</small></span>${icon('calendar')}</a>`).join('')}
        <a class="solid entire" href="book.html?s=${i}&step=2">${book}</a>`);
    });
    $$('[data-doctor]').forEach(b=>b.onclick=()=>{
      const i=+b.dataset.doctor;
      const el=modal(doctors[i][0],`<div class="docInfo">${face(i)}<p>${doctors[i][1]}</p></div>
        <label class="field">${t('Service','الخدمة')}<select id="specific">${services.map((s,n)=>matches[n].includes(i)?opt(n,s[0]):'').join('')}</select></label>
        <label class="field">${t('Date','التاريخ')}<select id="docDay">${days.map(d=>opt(d,labelDay(d))).join('')}</select></label>
        <div class="slotGrid" id="docTimes"></div><a id="docBook" class="solid entire">${book}</a>`);
      let picked;
      const update=()=>{
        const s=+$('#specific').value,day=$('#docDay').value;
        const available=times.filter(time=>free({day,time,d:i,s}));
        if(!available.includes(picked))picked=available[0];
        $('#docTimes').innerHTML=times.map(h=>`<button ${available.includes(h)?'':'disabled'} data-time="${h}" aria-pressed="${picked===h}">${timeStr(h)}</button>`).join('');
        $('#docBook').hidden=!picked;
        $('#docBook').href=`book.html?s=${s}&d=${i}&day=${day}&time=${picked}&step=3`;
      };
      el.onchange=update;el.onclick=e=>{const time=e.target.closest('[data-time]');if(time){picked=time.dataset.time;update()}};update()
    });
    if(location.hash)requestAnimationFrame(()=>document.getElementById(location.hash.slice(1))?.scrollIntoView({behavior:'instant'}));
  }
  function signIn(){
    return `<main id="main" class="limit gateway"><div class="welcome"><h1>${t('Welcome to','أهلًا بك في')} <span dir="ltr">Dentolyra</span></h1>
      <p>${t('Choose your workspace to explore the clinic. No password is needed for this demo.','اختر مساحة العمل لاستكشاف العيادة. التجربة لا تحتاج إلى كلمة مرور.')}</p>
      <img width="1254" height="1254" alt="" src="../assets/images/orbit-${dark?'dark':'light'}.webp"></div>
      <div class="portalList"><h2>${sign}</h2>${roles}<small>${disclaimer}</small><button class="textLink" id="reset">${t('Reset demo data','مسح بيانات التجربة')}</button></div></main>`;
  }
  function wireSignIn(){
    $('#reset').onclick=()=>{
      const el=modal(t('Reset demo data?','مسح بيانات التجربة؟'),`<p>${t('This will remove your demo bookings, preferences and changes in this browser.','سيتم مسح حجوزاتك التجريبية وتفضيلاتك وتغييراتك من هذا المتصفح.')}</p><div class="flows"><button class="outlineBtn" data-dismiss>${back}</button><button id="confirmReset" class="solid">${t('Reset data','مسح البيانات')}</button></div>`);
      $('#confirmReset').onclick=()=>{reset();el.close();toast(t('Demo reset','تم مسح بيانات التجربة'))}
    };
  }
  document.body.insertAdjacentHTML('afterbegin',header+(home?homePage():booking?'<main id="main" class="limit scheduler"></main>':signIn()));
  syncLinks();if(home)wireHome();else if(!booking)wireSignIn();
  if(!booking)return;
  const old=visits().find(v=>v.id===query.get('edit')&&!v.block);
  let s=Number(query.get('s')??(location.hash.match(/^#s([0-5])$/)?.[1]??old?.s??0));
  if(!services[s])s=0;
  let d=Number(query.get('d')??old?.d??-1);
  if(!matches[s].includes(d))d=matches[s][0];
  let day=query.get('day')||old?.day,time=query.get('time')||old?.time;
  if(old&&!times.includes(old.time))times.push(old.time);
  times.sort();
  if(!days.includes(day))day=days[0];
  let step=[1,2,3].includes(+query.get('step'))?+query.get('step'):old?2:1;
  const ref=old?.id,stages=t(['Choose a service','Pick a time','Confirm your visit'],['اختر الخدمة','اختر الموعد','أكّد زيارتك']);
  const params=()=>new URLSearchParams({s,d,day,time:time||'',step,...(ref?{edit:ref}:{})});
  function render(focus=false){
    const available=times.filter(h=>free({s,d,day,time:h,p:old?.p||0,duration:old?.s===s?old.duration:undefined},ref));
    if(step<4&&!available.includes(time))time=available[0];
    if(step===3&&!time)step=2;
    url.search=params();url.hash='';syncLinks();
    try{history.replaceState(null,'',url)}catch{}
    const heading=step===4?(ref?t('Visit rescheduled','تم تعديل الموعد'):t('Demo visit confirmed','تم تأكيد الموعد التجريبي')):stages[step-1];
    const summary=`<aside class="summaryBox"><h2>${t('Your visit','تفاصيل الزيارة')}</h2>
      <div class="infoArt shade${s}">${art(s)}</div><h3>${services[s][0]}</h3><p>${services[s][1]}</p>
      <div class="person">${face(d)}<span>${doctors[d][0]}<small>${doctors[d][1]}</small></span></div>
      <div class="duration">${icon('clock',18)}${minutes(s)}</div>
      ${step>1?`<div class="duration">${icon('calendar',18)}${dayStr(day)} · ${time?timeStr(time):'—'}</div>`:''}</aside>`;
    const fields=step===1?`<div class="svcGrid">${services.map(([name],i)=>`<button class="serviceOption" data-s="${i}" aria-pressed="${i===s}">${art(i)}<span>${name}<small>${minutes(i)}</small></span></button>`).join('')}</div>`:'';
    const dentistField=step===2?`<label class="field">${t('Dentist','الطبيب')}<select id="pickDoctor">${matches[s].map(i=>opt(i,doctors[i][0])).join('')}</select></label>
      <div class="period"><strong>${t('Date','التاريخ')}</strong><select id="week" aria-label="${t('Week','الأسبوع')}">${[0,1,2,3].map(i=>opt(i,dayStr(days[i*6],{month:'short',day:'numeric'})+' – '+dayStr(days[i*6+5],{month:'short',day:'numeric'}))).join('')}</select></div>
      <div class="dayGrid">${days.filter((v,i)=>Math.floor(i/6)===Math.floor(days.indexOf(day)/6)).map(dt=>`<button data-day="${dt}" aria-pressed="${dt===day}">${dayStr(dt,{weekday:'short'})}<b>${dt.slice(-2)}</b></button>`).join('')}</div>
      <h3>${t('Available times','الأوقات المتاحة')}</h3><div class="slotGrid">${times.map(h=>`<button ${available.includes(h)?'':'disabled'} data-time="${h}" aria-pressed="${time===h}">${timeStr(h)}</button>`).join('')}</div>
      ${!time?`<p>${t('No times left. Choose another day.','لا توجد أوقات متاحة. اختر يومًا آخر.')}</p>`:''}`:'';
    const review=`<div class="review">${face(d)}<div><strong>${doctors[d][0]}</strong><p>${services[s][0]} · ${minutes(s)}</p><b>${dayStr(day)} · ${time?timeStr(time):''}</b></div></div>`;
    const verify=step===3?`${review}<p>${t('Enter the demo code <strong dir="ltr">2468</strong> to confirm. No email will be sent.','أدخل الرمز التجريبي <strong dir="ltr">2468</strong> لتأكيد الموعد. لن نرسل بريدًا إلكترونيًا.')}</p>
      <label class="field">${t('Verification code','رمز التأكيد')}<input inputmode="numeric" id="code" autocomplete="off" dir="ltr" maxlength="4" placeholder="••••" aria-describedby="error"></label><div role="alert" id="error"></div>`:'';
    const done=step===4?`${review}<p>${t('This demo visit is saved in your browser. No real appointment has been made.','تم حفظ هذه الزيارة التجريبية في متصفحك فقط. لا يوجد حجز فعلي.')}</p>
      <div class="flows"><a class="solid" href="${old?.p?'reception/appointments.html':'patient/appointments.html'}">${t('View appointments','عرض المواعيد')}</a><a href="index.html" class="outlineBtn">${sections[0][1]}</a></div>`:'';
    $('#main').innerHTML=`<section class="bookingCard"><div class="track">${stages.map((title,i)=>`<span class="${step>i?'filled':''}" title="${title}"></span>`).join('')}</div>
       ${step<4?`<small class="stepLabel">${t('Demo booking','حجز تجريبي')} · ${step} / 3</small>`:`<span class="successMark">${icon('check',28)}</span>`}
       <h1 tabindex="-1">${heading}</h1>${fields}${dentistField}${verify}${done}
       ${step<4?`<div class="flows"><button class="outlineBtn" id="prev">${step===1?t('Cancel','إلغاء'):back}</button><button class="solid" id="forward" ${!time&&step===2?'disabled':''}>${step===3?t('Confirm demo visit','تأكيد الحجز التجريبي'):next}</button></div>`:''}</section>${summary}
       <small class="disclaimer">${disclaimer}</small>`;
    if(focus){$('h1').focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'})}
    if(step===4){$$('[data-swap]').forEach(a=>a.href='../'+a.dataset.swap+(old?.p?'/reception/appointments.html':'/patient/appointments.html'));return}
    if(step===2){
      $('#pickDoctor').value=d;
      $('#pickDoctor').onchange=e=>{d=+e.target.value;render();$('#pickDoctor').focus()};
      $('#week').value=Math.floor(days.indexOf(day)/6);
      $('#week').onchange=e=>{day=days[e.target.value*6];render();$('#week').focus()};
    }
    $$('[data-s],[data-day],[data-time]').forEach(el=>el.onclick=()=>{
      if(el.dataset.s!==undefined){s=+el.dataset.s;if(!matches[s].includes(d))d=matches[s][0]}
      if(el.dataset.day)day=el.dataset.day;
      if(el.dataset.time)time=el.dataset.time;
      const key=Object.keys(el.dataset)[0];render();$(`[data-${key}="${el.dataset[key]}"]`).focus({preventScroll:true})
    });
    if(step===3)$('#code').onkeydown=e=>{if(e.key==='Enter')$('#forward').click()};
    $('#prev').onclick=()=>{if(step===1){location.href=ref?'patient/appointments.html':'index.html';return}step--;render(true)};
    $('#forward').onclick=()=>{
      if(step===3){
        const code=$('#code').value.replace(/[٠-٩]/g,c=>'٠١٢٣٤٥٦٧٨٩'.indexOf(c));
        if(code!=='2468'){$('#error').textContent=t('Try the sample code 2468.','جرّب الرمز 2468.');$('#code').select();return}
        const updated={id:ref||Date.now().toString(36),s,d,day,time,p:old?.p||0,duration:old?.s===s?old.duration:undefined};
        if(!free(updated,ref)){step=2;render(true);toast(t('That slot is taken. Pick another time.','الموعد محجوز. اختر وقتًا آخر.'));return}
        const rows=visits().filter(x=>x.id!==ref);
        rows.push(updated);
        if(!save('.visits',rows)){$('#error').textContent=t('Enable browser storage to save this demo visit.','فعّل التخزين في المتصفح لحفظ الموعد.');return}
      }
      step++;render(true);
    };
  }
  render();
})();
