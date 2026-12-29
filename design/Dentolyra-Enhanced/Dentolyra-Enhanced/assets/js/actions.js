/* Demo workflows for the three workspaces. Text drafts use session storage. */
(()=>{
  'use strict';
  const {$,$$,ar,t,esc,icon,doctors,services,matches,days,dayStr,timeStr,stamp,visits,free,modal,toast}=DL;
  const {role,dr,desk,patient,view,people,names,cancel,confirm,saved,saveText,only,text,make,put,get,bind,error,dismiss,confirmBox,editForm,panel,drawVisits}=Portal;
  const demo='[popovertarget="demo"]:not([popovertargetaction])';
  const textArea=(name,label,value='')=>`<label>${esc(label)}<textarea name="${name}" rows="3" maxlength="1200" required>${esc(value)}</textarea></label>`;
  const idOf=row=>text(row).match(/PT-\d{4}/)?.[0];
  const profileKey='.'+role+'.profile';
  function readFields(scope){
    return $$('input[id^=f],select[id^=f],textarea[id^=f]',scope).map(f=>f.value)
  }
  function writeFields(scope,values){$$('input[id^=f],select[id^=f],textarea[id^=f]',scope).forEach((el,i)=>{if(values[i]!==undefined)el.value=values[i]})}
  function profile(){
    const name=get(profileKey,[])[0];if(name&&$('.me strong'))$('.me strong').textContent=name
  }
  profile();
  if(view==='settings'||view==='registration'){
    const settings=view==='settings',key=settings?profileKey:'.registrationDraft',scope=$('main');
    writeFields(scope,get(key,[]));
    const toggles=$$('.tgl',scope);
    toggles.forEach((el,i)=>{const pref=profileKey+'.toggle'+i;el.checked=get(pref,el.checked,false);el.onchange=()=>{put(pref,el.checked,false);toast(saved)}});
    $$(demo,scope).forEach((btn,i)=>bind(btn,()=>{
      const fields=readFields(scope);
      if(settings||i){
        for(const f of $$('input[id^=f]',scope)){
          if(['f1','f2','f3',...(!settings?['f4','f14']:[])].includes(f.id))f.required=true;
          if(!f.reportValidity())return;
        }
        if(!fields[0]?.trim())return $('#f1').focus();
      }
      if(settings){put(key,fields);profile();if($('.who strong',scope))$('.who strong',scope).textContent=fields[0];toast(t('Profile saved in this tab','تم حفظ الملف في هذه الصفحة'));return}
      if(i===0){put(key,fields);toast(t('Draft saved in this tab','تم حفظ المسودة'));return}
      const registered=get('.registered',[]),id=$('#f14').value.trim();
      if(people.some(p=>p.id===id)||registered.some(p=>p.id===id)){toast(t('That ID is already in use.','هذا الرقم مسجّل بالفعل.'));return}
      const person={id,name:fields[0],phone:$('#f4').value,d:+$('#f16').value,fields};
      put('.registered',[...registered,person]);people.push({...person,guest:true});
      put(key,[]);
      const next='PT-'+(1069+registered.length);
      $('#f14').value=next;
      modal(t('Patient registered','تم تسجيل المريض'),`<p>${esc(person.name)} · <bdi>${esc(id)}</bdi></p><p class="wideText">${t('This demo record is available through patient search in this tab.','يمكنك العثور على هذا السجل التجريبي من خلال البحث في هذه الصفحة.')}</p><a class="btn primary sm" href="dashboard.html">${t('Dashboard','لوحة التحكم')}</a>`)
    }));
    if(!settings&&!get(key,[]).length)$('#f14').value='PT-'+(1068+get('.registered',[]).length);
  }
  if(view==='messages'||view==='communication'){
    let thread=$('.thread');
    if(desk){
      const entry=panel('inbox',t('Patient messages','رسائل المرضى'));
      $('.items',entry).innerHTML=`<div class="thread"></div><label for="msg">${t('Reply to Omar','الرد على عمر')}</label><textarea id="msg" rows="2" placeholder="${only}"></textarea><div class="end"><button class="btn sm primary" id="post">${t('Add reply','إضافة رد')}</button></div>`;
      thread=$('.thread',entry);
      $$('.msg').forEach((box,i)=>{
        const quote=$('blockquote',box),btn=$(demo,box);if(!quote||!btn)return;
        const key='.message.'+ar+i;quote.textContent=get(key,text(quote));
        bind(btn,()=>editForm(text(btn),textArea('msg',t('Message','الرسالة'),text(quote)),data=>{
          put(key,data.msg);quote.textContent=data.msg;toast(saved)
        }))
      });
    }
    const renderMessage=item=>{
      const bubble=make(`<div class="bub ${item.who===role?'mine':''}">${esc(item.text)}<small>${item.who==='patient'?names[0]:t('Reception','الاستقبال')} · ${esc(item.date)}</small></div>`);
      thread.append(bubble)
    };
    const messages=get('.messages',[]);
    messages.forEach(renderMessage);
    if(desk&&!messages.length)thread.innerHTML=`<p class="fieldHint">${t('Messages from the demo patient appear here.','تظهر هنا رسائل المريض التجريبية.')}</p>`;
    $('#msg').maxLength=1200;$('#msg').placeholder=only;
    const submit=desk?$('#post'):$('main '+demo);
    if(patient)submit.textContent=t('Add demo message','إضافة رسالة تجريبية');
    bind(submit,()=>{
      const field=$('#msg'),msg=field.value.trim();
      if(!msg){field.focus();return}
      const entry={text:msg,who:role,date:new Date().toLocaleTimeString(ar?'ar-EG':'en-US',{hour:'numeric',minute:'2-digit'})};
      $('.fieldHint',thread)?.remove();messages.push(entry);put('.messages',messages);renderMessage(entry);field.value='';field.focus();toast(t('Added to the demo conversation','تمت الإضافة إلى المحادثة التجريبية'))
    })
  }
  /* Queue state is shared with the reception overview. */
  if(desk&&['dashboard','queue'].includes(view)){
    const initial={'PT-1038':0,'PT-1067':0,'PT-1042':0,'PT-1056':1,'PT-1047':2,'PT-1053':2,'PT-1031':3,'PT-1061':4,'PT-1059':4,'PT-1050':4};
    const state={...initial,...get('.queue',{},false)};
    const stages=t(['Upcoming','Checked in','Waiting','In consultation','Completed'],['قادم','تم تسجيل الوصول','في الانتظار','في الكشف','مكتمل']);
    const steps=t(['Check in','Move to waiting','Call patient','Mark complete'],['تسجيل الوصول','نقل للانتظار','استدعاء المريض','إنهاء الزيارة']);
    const labels=['info','info','warn','live','ok'];
    const lanes=$$('.journey .lane');
    const refresh=()=>{
      if(view==='queue'){
        $$('.pc').forEach(card=>{
          const id=idOf(card),stage=state[id];if(stage===undefined)return;
          if(card.parentElement!==lanes[stage])lanes[stage].append(card);
          const btn=$('button',card);
          if(stage===4){btn?.remove();if(!$('.tag',card))card.append(make(`<span class="tag tag-ok">${stages[4]}</span>`))}
          else if(btn){btn.textContent=steps[stage];bind(btn,()=>move(id))}
        });
        lanes.forEach(l=>$('.lh b',l).textContent=$$('.pc',l).length);
      }else{
        const stats=$$('.stats .stat');
        [1,2,4].forEach((stage,i)=>{
          const rows=Object.keys(state).filter(k=>state[k]===stage);
          $('strong',stats[i+1]).textContent=rows.length;
          $('small',stats[i+1]).textContent=rows.map(id=>people.find(p=>p.id===id)?.name).filter(Boolean).slice(0,2).join(' · ')||t('No patients','لا يوجد مرضى')
        });
        $$('main tbody tr').forEach(row=>{
          const id=idOf(row),stage=state[id];if(stage===undefined)return;
          const btn=$('button',row),tag=$('.tag',row);
          if(stage>0&&tag){tag.className='tag tag-'+labels[stage];tag.textContent=stages[stage]}
          if(btn&&initial[id]===0){
            if(stage>0)btn.replaceWith(make(`<a class="textBtn" href="queue.html">${t('View queue','قائمة الانتظار')}</a>`));
            else bind(btn,()=>move(id));
          }
        })
      }
    };
    function move(id){state[id]++;put('.queue',state,false);refresh();toast(stages[state[id]])}
    refresh()
  }
  if(desk&&$('#create')){
    const box=$('#create'),dayField=$('#f3',box);
    const hours=['09:00','10:00','11:30','12:30','14:00','15:00'];
    dayField.min=days[0];if(dayField.value<days[0])dayField.value=days[0];
    const doc=$('#f2',box),service=$('#f5',box);
    service.innerHTML=services.map(([name],i)=>`<option value="${i}">${name}</option>`).join('');
    function scope(){
      const list=matches[service.value];
      Array.from(doc.options).forEach(o=>o.disabled=!list.includes(+o.value));
      if(!list.includes(+doc.value))doc.value=list[0];
    }
    service.onchange=scope;scope();
    bind($(demo,box),()=>{
      const day=dayField.value,s=+service.value,d=+doc.value,p=+$('#f1',box).value,time=hours[+$('#f4',box).value];
      const record={id:Date.now().toString(36),s,d,p,day,time,duration:[30,45,60,90][+$('#f6',box).value]};
      if(!day||day<days[0]||new Date(day+'T12:00').getDay()===5||!free(record))return error(box,t('Choose a free future date and time, Saturday through Thursday.','اختر موعدًا متاحًا من السبت إلى الخميس.'));
      put('.visitNotes.'+record.id,$('#f7',box)?.value.trim()||'');put('.visits',[...visits(),record],false);dismiss(box);drawVisits();toast(t('Demo visit added','تمت إضافة الموعد التجريبي'));
    });
    let current='a3112';
    const updates=get('.scheduleUpdates',{},false);
    if(get('.omarTime',null,false))updates.a3098={...updates.a3098,d:3,...get('.omarTime',null,false)};
    const fields=id=>$$('#'+id+' .kv dd');
    const redraw=()=>{
      Object.entries(updates).forEach(([id,record])=>{
        const dd=fields(id);if(!dd.length)return;
        const row=$('main tr[class] button[popovertarget="'+id+'"]')?.closest('tr');
        const cells=row?$$('td .cv',row):[];
        if(record.day){
          dd[2].textContent=doctors[record.d][0];dd[3].textContent=dayStr(record.day,{dateStyle:'long'});dd[4].textContent=timeStr(record.time);
          if(cells.length>=7){
            cells[1].textContent=dd[2].textContent;cells[2].textContent=dayStr(record.day);cells[3].textContent=dd[4].textContent;
            row.className=row.className.replace(/\bd\d\b/,'d'+record.d);
          }
        }
        if(record.status){
          const cancelled=record.status==='cancelled';
          const tag=`<span class="tag tag-${cancelled?'bad':'ok'}">${cancelled?t('Cancelled','ملغي'):t('Confirmed','مؤكّد')}</span>`;
          dd[7].innerHTML=tag;if(cells[6])cells[6].innerHTML=tag;
          if(row)row.className=row.className.replace(/\bx-[\w-]+/,'x-'+record.status);
          if(cancelled)$$('#'+id+' .end, #'+id+' .acts').forEach(el=>el.hidden=true);
          $$('main button[popovertarget="'+id+'"]').filter(b=>!b.closest('tr[class]')).forEach(b=>{if(cancelled)b.dataset.cancelled='yes'})
        }
      })
    };redraw();
    ['resch','confirm','cancel'].forEach(act=>{
      const popup=$('#'+act);if(!popup)return;
      $$('button[popovertarget="'+act+'"]:not([popovertargetaction])').forEach(b=>b.addEventListener('click',()=>{
        current=b.closest('.modal')?.id||'a3112';
        const dd=fields(current);if(!dd.length)return;
        $('.recap',popup).innerHTML=`<strong>${esc(text(dd[0]))} · ${esc(text(dd[1]))}</strong><p>${esc(text(dd[6]))} · ${esc(text(dd[2]))}<br>${esc(text(dd[3]))} · ${esc(text(dd[4]))}</p>`;
        if(act==='resch'){
          $('#f10',popup).disabled=current==='a3098';
          $('#f8',popup).min=days[0];if($('#f8',popup).value<days[0])$('#f8',popup).value=days[0];
          const i=doctors.findIndex(d=>d[0]===text(dd[2]));if(i!==-1)$('#f10',popup).value=i;
        }
      }));
      bind($(demo,popup),()=>{
        const update=updates[current]||{};
        if(act==='resch'){
          const day=$('#f8',popup).value,d=+$('#f10',popup).value,time=hours[+$('#f9',popup).value];
          if(day<days[0]||new Date(day+'T12:00').getDay()===5||!free({day,d,time,s:2,p:people.findIndex(p=>p.id===text(fields(current)[1]))},current))return error(popup,t('This slot is unavailable. Choose another time.','اختر موعدًا آخر متاحًا.'));
          Object.assign(update,{day,d,time});
          if(current==='a3098')put('.omarTime',{day,time,d},false)
        }else update.status=act==='cancel'?'cancelled':'confirmed';
        updates[current]=update;put('.scheduleUpdates',updates,false);dismiss(popup);redraw();toast(t('Schedule updated','تم تحديث الجدول'))
      })
    })
  }
  /* Additions to example invoices are separate from their original totals. */
  if(['invoice','billing','dashboard'].includes(view)&&!dr){
    const ledger=get('.ledger',[],false);
    const data={'5112':[4500,2000],'5111':[1800,0],'5108':[1800,800],'5096':[2400,1200],'5079':[800,0]};
    const fmt=n=>ar?n.toLocaleString('ar-EG')+' ج.م':'EGP '+n.toLocaleString('en-US');
    const methods=t(['Cash','Credit card','Bank transfer','Digital wallet'],['نقدًا','بطاقة ائتمان','تحويل بنكي','محفظة إلكترونية']);
    const getPaid=id=>ledger.filter(e=>e.id===id).reduce((n,e)=>n+e.amount,0);
    const left=id=>data[id][0]-data[id][1]-getPaid(id);
    const paidTotal=ledger.reduce((n,e)=>n+e.amount,0);
    const payment=getPaid('5108');
    function applyLedger(){
      Object.keys(data).forEach(id=>{
        if(!getPaid(id))return;
        const paid=data[id][1]+getPaid(id),due=left(id),last=ledger.filter(x=>x.id===id).at(-1);
        const tag=`<span class="tag ${due?'tag-warn':'tag-ok'}">${due?t('Partially paid','مدفوعة جزئيًا'):t('Paid','مدفوعة')}</span>`;
        const row=$('tr button[popovertarget="i'+id+'"]')?.closest('tr');
        if(row){
          const cells=$$('td',row);
          cells[4].textContent=fmt(paid);cells[5].textContent=fmt(due);
          cells[desk?7:6].innerHTML=tag;
          if(desk){row.className=due?'v-partial':'v-paid';cells[6].innerHTML=methods[last.method]+'<small>'+dayStr(last.day)+'</small>'}
          else{cells[1].textContent=dayStr(last.day);cells[2].textContent=methods[last.method]}
        }
        $$('.inv').filter(inv=>text($('.invh',inv)).includes('INV-'+id)).forEach(inv=>{
          const numbers=$$('.invs dd',inv),labels=$$('.invs p strong',inv);
          if(numbers.length>=3){numbers[1].textContent=fmt(paid);numbers[2].textContent=fmt(due)}
          if(labels[0])labels[0].textContent=methods[last.method];
          if(labels[1])labels[1].textContent=dayStr(last.day);
          const old=$('.invh .tag',inv);if(old)old.outerHTML=tag
        })
      });
      const stats=$$('.stats .stat');
      if(view==='billing'&&stats.length>=3&&(desk||payment)){
        $('strong',stats[1]).textContent=fmt(desk?29400+paidTotal:13700+payment);
        $('strong',stats[2]).textContent=fmt(desk?7300-paidTotal:1700-payment);
        $('small',stats[2]).textContent=desk?t('Invoices with a balance · ','فواتير متبقية · ')+Object.keys(data).filter(k=>left(k)>0).length:fmt(left('5108'))+t(' invoiced · EGP 700 planned',' مفوترة · 700 ج.م مخططة');
        if(patient&&$('main>.note'))$('main>.note').textContent=t('Balance for INV-5108 · ','المتبقي للفاتورة INV-5108 · ')+fmt(left('5108'));
        if(desk)$$('.chips label').forEach((lab,i)=>{
          const count=$$(['.flt tbody tr','.flt .v-paid','.flt .v-partial','.flt .v-unpaid'][i]).length;
          const tail=lab.lastChild;if(tail.nodeType===3)tail.nodeValue=tail.nodeValue.replace(/\([\d٠-٩]+\)/,'('+count+')')
        })
      }
      if(view==='dashboard'&&patient&&payment){
        $('strong',stats[2]).textContent=fmt(1700-payment);$('small',stats[2]).textContent='INV-5108 · '+fmt(left('5108'))
      }
    }
    if(ledger.length)applyLedger();
    if($('#pay')){
      const cash=$('#pay'),invoice=$('#f1',cash),amount=$('#f2',cash);
      const billId=()=>text(invoice.selectedOptions[0]).match(/INV-(\d+)/)?.[1];
      const adjust=()=>{amount.min='1';amount.max=left(billId());amount.value=left(billId());amount.required=true};
      invoice.onchange=adjust;adjust();
      bind($(demo,cash),()=>{
        const id=billId(),n=+amount.value,day=$('#f4',cash).value;
        if(!Number.isInteger(n)||n<=0||n>left(id)||!day)return error(cash,t('Check the payment date and amount. Remaining balance · ','راجع تاريخ الدفعة والمبلغ. المتبقي · ')+fmt(left(id)));
        ledger.push({id,amount:n,day,method:+$('#f3',cash).value});
        put('.ledger',ledger,false);applyLedger();adjust();dismiss(cash);toast(t('Demo payment recorded','تم تسجيل الدفعة التجريبية'))
      })
    }
  }
  if(dr){
    const patientTab=()=>Math.max(0,$$('main>.tabs>input').findIndex(r=>r.checked));
    const currentId=()=>view.startsWith('patient-')?view.slice(8):people[patientTab()]?.id.slice(3);
    const label=t('Patient','المريض');
    const selectPatient=()=>`<label>${label}<select name="patient">${people.filter(p=>!p.guest).map((p,i)=>`<option value="${p.id.slice(3)}" ${p.id.slice(3)===currentId()?'selected':''}>${p.name}</option>`).join('')}</select></label>`;
    const labels={
      note:t('Clinical note','ملاحظة سريرية'),diagnosis:t('Diagnosis','التشخيص'),
      prescriptions:t('Prescription draft','مسودة وصفة'), 'treatment-planning':t('Procedure','الإجراء')
    };
    let key=view.startsWith('patient-')?'note':view;
    const drafts=get('.clinical',[]);
    const drawDrafts=()=>{
      const rows=drafts.filter(r=>key==='note'?r.id===currentId():r.kind===key);
      if(!rows.length){$('#newNotes')?.remove();return}
      const host=$('.items',panel('newNotes',t('Session drafts','مسودات الجلسة')));host.replaceChildren();
      rows.forEach(row=>{
        const name=people.find(p=>p.id==='PT-'+row.id)?.name||row.id;
        const card=make(`<div class="entry"><div><small>${esc(name)} · ${labels[row.kind]}</small><div class="newText">${esc(row.note)}</div></div><div class="acts"><button class="btn sm quiet xs">${t('Edit','تعديل')}</button><button class="btn sm danger xs">${t('Remove','حذف')}</button></div></div>`);
        $('.quiet',card).onclick=()=>editDraft(row);
        $('.danger',card).onclick=()=>confirmBox(t('Remove this draft?','حذف هذه المسودة؟'),esc(name),()=>{drafts.splice(drafts.indexOf(row),1);put('.clinical',drafts);drawDrafts()});
        host.append(card)
      })
    };
    function editDraft(row){
      const kind=row?.kind||key;
      const box=editForm(labels[kind],(key==='note'?'':selectPatient())+textArea('note',labels[kind],row?.note||''),(data,form)=>{
        if(!data.note.trim()){error(form,t('Write a draft first.','أدخل محتوى المسودة.'));return false}
        const value={kind,id:data.patient||currentId(),note:data.note};
        if(row)Object.assign(row,value);else drafts.unshift(value);
        put('.clinical',drafts);drawDrafts();toast(t('Draft saved for this tab','تم حفظ المسودة لهذه الجلسة'))
      },t('Save draft','حفظ المسودة'),t('Fictional records only. Drafts stay in this tab and are never issued or sent.','بيانات خيالية فقط. تبقى المسودة في هذه الصفحة ولا تصدر أو ترسل.'));
      if(row&&$('select',box))$('select',box).value=row.id
    }
    if(labels[key]){
      drawDrafts();
      bind($('main '+demo),()=>editDraft(null));
    }
    if(view==='diagnosis')$$('.soap').forEach((soap,i)=>{
      const btn=$(demo,soap.closest('.panel'));if(!btn)return;
      const items=$$('p',soap),key='.note.'+ar+i;
      const redraw=()=>get(key,[]).forEach((s,j)=>items[j].textContent=s);redraw();
      bind(btn,()=>editForm(text(btn),items.map((p,j)=>textArea('f'+j,text(p.previousElementSibling),text(p))).join(''),data=>{
        put(key,Object.values(data));redraw();toast(saved)
      }))
    });
    if(view==='imaging'){
      const upload=$('main '+demo);
      bind(upload,()=>{
        const el=editForm(t('Preview an image','معاينة صورة'),selectPatient()+`<label>${t('Demo image','صورة تجريبية')}<input type="file" required accept="image/png,image/jpeg,image/webp"></label><img class="filePreview" alt="" hidden>`,(data,form)=>{
          const preview=$('img',form);
          if(!preview.naturalWidth){error(form,t('Choose a valid image.','اختر صورة صالحة.'));return false}
          const name=people.find(p=>p.id==='PT-'+data.patient)?.name;
          const list=$('.items',panel('localFiles',t('Image previews','معاينات الصور')));
          list.append(make(`<div class="entry"><div><strong>${esc(name)}</strong><img class="filePreview" src="${esc(preview.src)}" alt="${esc(name)}"></div></div>`));
        },t('Add preview','إضافة المعاينة'),t('Use a sample image. It stays on this page until you reload.','اختر صورة تجريبية. تبقى المعاينة هنا حتى إعادة تحميل الصفحة.'));
        $('input',el).onchange=e=>{const file=e.target.files[0];if(!file)return;const img=$('img',el);img.src=URL.createObjectURL(file);img.hidden=false};
      });
    }
  }
  $$('main .li '+demo).forEach(btn=>bind(btn,()=>{
    const row=btn.closest('.li'),title=text($('strong',row)),info=text($('small',row));
    const destination=patient?'treatment.html':'patients.html';
    modal(esc(title||text(btn)),`<p>${esc(info)}</p><p class="wideText">${t('This sample record includes the document details only.','تتضمن هذه العينة تفاصيل المستند فقط.')}</p><a class="btn primary sm" href="${destination}">${patient?t('View treatment plan','خطة العلاج'):t('View patients','عرض المرضى')}</a>`)
  }));
})();
