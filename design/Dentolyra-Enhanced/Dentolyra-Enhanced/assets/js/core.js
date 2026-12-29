/* Shared catalogue, calendar, icons and browser-only demo data. */
const DL = (() => {
  "use strict";
  const $=(s,p=document)=>p.querySelector(s), $$=(s,p=document)=>Array.from(p.querySelectorAll(s));
  const ar=document.documentElement.lang==="ar", dark=document.documentElement.dataset.theme==="dark";
  const t=(en,arabic)=>ar?arabic:en;
  const esc=(v)=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const paths={
    sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
    moon:'<path d="M20.7 14.3A9 9 0 0 1 9.7 3.2a9 9 0 1 0 11 11.1Z"/>',
    globe:'<circle cx="12" cy="12" r="9.3"/><ellipse cx="12" cy="12" rx="4" ry="9.3"/><path d="M3 12h18"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4m8-4v4M8 14h1m3 0h1m3 0h.1M8 17.5h1m3 0h1"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    tooth:'<path d="M12 4.1C9 2.6 5.5 2.3 4 5.5c-1.1 2.4-.5 5 .6 7.3C5.4 14.7 5.7 21 8.2 21c2.6 0 1.2-7.5 3.8-7.5s1.2 7.5 3.8 7.5c2.5 0 2.8-6.3 3.6-8.2 1.1-2.3 1.7-4.9.6-7.3-1.5-3.2-5-2.9-8-1.4Zm0 0 2.7 1.5"/>',
    doctor:'<path d="M6 3H4v5a5 5 0 0 0 10 0V3h-2M9 13v2a5 5 0 0 0 10 0v-2"/><circle cx="19" cy="10.5" r="2.3"/>',
    user:'<circle cx="12" cy="7.5" r="4"/><path d="M4 21v-2a6 5 0 0 1 6-5h4a6 5 0 0 1 6 5v2"/>',
    desk:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8M8 10.5h8M12 7v7"/>',
    search:'<circle cx="10.5" cy="10.5" r="7.3"/><path d="m16 16 5 5"/>',
    plus:'<path d="M5 12h14M12 5v14"/>',minus:'<path d="M5 12h14"/>',menu:'<path d="M3 6h18M3 12h18M3 18h18"/>',
    down:'<path d="m6 9 6 6 6-6"/>',x:'<path d="m5 5 14 14M19 5 5 19"/>',check:'<path d="m4 12 5 5L20 6"/>',
    list:'<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8m-8 4h8m-8 3h4"/>',
    mail:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/>',
    grid:'<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
    print:'<path d="M6 9V3h12v6M6 17H3V9h18v8h-3"/><path d="M6 14h12v7H6zM17 11.5h1"/>'
  };
  const icon=(name,w=20)=>`<svg width="${w}" height="${w}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
  const doctors=t([
    ['Dr. Layla Ahmed','General dentistry'],['Dr. Nada Karim','Oral surgery'],['Dr. Omar Ali','Orthodontics'],['Dr. Sarah Ahmed','Restorative dentistry']
  ],[['د. ليلى أحمد','طب الأسنان العام'],['د. ندى كريم','جراحة الفم'],['د. عمر علي','تقويم الأسنان'],['د. سارة أحمد','ترميم الأسنان']]);
  const services=t([
    ['Dental checkup','A full exam and a clear plan for your next visit.'],
    ['Teeth cleaning','Scaling, polishing and tips for everyday care.'],
    ['Dental fillings','Discuss tooth-colored fillings and repair options.'],
    ['Orthodontics','Explore braces and clear aligners with a specialist.'],
    ['Dental implants','Meet with an oral surgeon to discuss replacing a tooth.'],
    ['Root canal consultation','Talk through tooth pain and your treatment options.']
  ],[
    ['كشف الأسنان','فحص شامل وخطة واضحة لزيارتك القادمة.'],['تنظيف الأسنان','إزالة الجير وتلميع الأسنان ونصائح للعناية اليومية.'],
    ['حشو الأسنان','تعرّف على خيارات الحشو بلون الأسنان وترميمها.'],['تقويم الأسنان','ناقش خيارات التقويم الثابت والشفاف مع طبيب متخصص.'],
    ['زراعة الأسنان','ناقش خيارات تعويض الأسنان المفقودة مع جرّاحة الفم.'],['استشارة علاج الجذور','ناقش أسباب ألم الأسنان وخيارات العلاج المتاحة.']
  ]);
  const matches=[[0],[0],[3,0],[2],[1],[3,0]], durations=[30,45,45,30,30,30];
  const face=(i)=>`<span class="portrait p${i}" aria-hidden="true"></span>`;
  const art=(i)=>`<span class="object obj${i}" aria-hidden="true"></span>`;
  const svcFor=d=>matches.findIndex(ms=>ms.includes(d));
  const storeKey="dentolyra.demo.v2", file=location.protocol==='file:';
  const fallback=Object.create(null);
  function read(key,defaultValue=null,session=false){
    try{const s=(session?sessionStorage:localStorage).getItem(storeKey+key);if(s!==null)return JSON.parse(s)}catch{}
    return fallback[key]??defaultValue;
  }
  function save(key,value,session=false){
    fallback[key]=value;
    try{(session?sessionStorage:localStorage).setItem(storeKey+key,JSON.stringify(value));return true}catch{return false}
  }
  function reset(){for(const key in fallback)delete fallback[key];try{for(const db of [localStorage,sessionStorage])Object.keys(db).filter(k=>k.startsWith(storeKey)).forEach(k=>db.removeItem(k))}catch{}}
  const folder=(a=ar,d=dark)=>(a?'ar':'en')+(d?'-dark':'');
  save('.folder',folder());
  const times=['09:00','10:00','11:30','13:00','14:00','16:00'];
  const timeStr=h=>{const [hr,minute]=h.split(':');return (Number(hr)%12||12)+':'+minute+' '+(Number(hr)<12?t('AM','ص'):t('PM','م'))};
  const stamp=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const dayStr=(value,opts={weekday:'short',day:'numeric',month:'short'})=>new Date(value+'T12:00:00').toLocaleDateString(ar?'ar-EG-u-nu-latn':'en-US',opts);
  const days=[];
  const now=new Date();
  const start=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1,12);
  while(days.length<24){if(start.getDay()!==5)days.push(stamp(start));start.setDate(start.getDate()+1)}
  const visits=()=>read('.visits',[]).filter(x=>services[x.s]&&doctors[x.d]&&/^\d{4}-\d\d-\d\d$/.test(x.day)&&/^\d\d:\d\d$/.test(x.time));
  const minutes=h=>Number(h.slice(0,2))*60+Number(h.slice(-2));
  const overlap=(a,b)=>a.day===b.day && minutes(a.time)<minutes(b.time)+(b.duration||durations[b.s]) && minutes(b.time)<minutes(a.time)+(a.duration||durations[a.s]);
  // Preloaded future visits from the reception calendar. The sample day is Dec 26.
  const calendar=[
    ['a3112',10,0,'2026-12-27','10:00',45],['a3113',6,1,'2026-12-28','11:00',60],
    ['a3098',0,3,'2026-12-29','10:30',45],['a3114',11,0,'2026-12-29','14:00',30],
    ['a3115',3,3,'2026-12-30','12:00',30],['a3116',2,3,'2026-12-31','11:00',45],
    ['a3117',7,2,'2026-12-31','15:00',30],['a3118',4,3,'2027-01-02','10:00',60],
    ['a3119',5,3,'2027-01-09','11:00',30],['a3120',8,2,'2027-01-16','09:30',30]
  ];
  function free(v,except=''){
    const changes=read('.scheduleUpdates',{});
    if(except==='sample')except='a3098';
    const conflicts=[...visits(),...calendar.map(([id,p,d,day,time,duration])=>({
      id,p,d,day,time,duration,...changes[id],...(id==='a3098'?read('.omarTime',{}):{})
    })).filter(x=>x.status!=='cancelled')];
    return !conflicts.some(x=>x.id!==except && (v.d===x.d || (!x.block&&!v.block&&(x.p||0)===(v.p||0))) && overlap(x,v))
  }
  function toast(msg){
    let el=$('#dl-toast'); if(!el){el=document.createElement('div');el.id='dl-toast';el.setAttribute('role','status');document.body.append(el)}
    el.textContent=msg;el.hidden=false;clearTimeout(el.timer);el.timer=setTimeout(()=>el.hidden=true,3500);
  }
  function modal(title,content){
    let el=$('#dl-modal');if(!el){el=document.createElement('dialog');el.id='dl-modal';el.setAttribute('aria-labelledby','dl-title');document.body.append(el);
      el.addEventListener('click',e=>{if(e.target===el||e.target.closest('[data-dismiss]'))el.close()})}
    el.innerHTML=`<section class="dialogInner"><button type="button" class="dClose" data-dismiss aria-label="${t('Close','إغلاق')}">${icon('x')}</button><h2 id="dl-title">${title}</h2>${content}</section>`;
    el.showModal();return el;
  }
  return {$,$$,t,ar,dark,esc,icon,doctors,services,durations,matches,face,art,svcFor,read,save,reset,folder,days,dayStr,times,timeStr,visits,free,stamp,toast,modal,file};
})();
