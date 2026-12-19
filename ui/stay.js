/* Shared guest controls. Date strings are local hotel calendar days, not instants. */
window.StayUI = (() => {
  const paths = {
    calendar:'M5 5h14a2 2 0 0 1 2 2v13H3V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18M7 14h1m4 0h1m4 0h.1M7 17h1m4 0h1',
    people:'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 21v-2a6 5 0 0 1 6-5h4a6 5 0 0 1 6 5v2M17 4a4 4 0 0 1 0 8m2 3q3 1 3 6',
    account:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0',
    globe:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2q-9 10 0 20 9-10 0-20Z',
    grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    search:'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0Zm-2 6 6 6',
    bed:'M2 19v-6h20v6M4 13V5h16v8M6 13V9h5v4m2 0V9h5v4M2 17h20',
    area:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M4 4l16 16M20 4 4 20',
    cup:'M3 9h14v4a7 7 0 0 1-14 0ZM17 10h2a3 3 0 0 1 0 6h-2M2 21h18M7 6V3m5 3V2',
    wifi:'M2 8q10-8 20 0M5 12q7-6 14 0M8 16q4-4 8 0m-4 4h.01',
    clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2',
    down:'m6 9 6 6 6-6',left:'m15 5-7 7 7 7',right:'m9 5 7 7-7 7',
    menu:'M2 6h20M2 12h20M2 18h20',close:'M5 5l14 14M19 5 5 19',
    mark:'M12 1Q12 12 1 12Q12 12 12 23Q12 12 23 12Q12 12 12 1ZM4 4l3 3m10 10 3 3M4 20l3-3M17 7l3-3'
  };
  const icon = name=>`<svg class="glyph" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[name]}"/></svg>`;
  const key = d=>d.toISOString().slice(0,10);
  const day = 86400000;
  const add = (value,offset)=>key(new Date(Date.parse(value)+offset*day));
  const format = (value,lang)=>new Intl.DateTimeFormat(lang==='vi'?'vi-VN':'en-GB',
    {day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(value));
  function calendar({start,end,part,lang,popup,apply}) {
    const t=(vi,en)=>lang==='vi'?vi:en;
    let from=start.value,to=end.value,pickingEnd=part==='out';
    let month=(pickingEnd?to:from).slice(0,7)+'-01';
    const max=add(start.max,30);
    popup(t('Ngày lưu trú','Stay dates'),'<div id="stay-calendar"></div>');
    const panel=document.querySelector('#stay-calendar');
    function draw(){
      const minDay=pickingEnd?add(from,1):start.min;
      const maxDay=pickingEnd?add(from,30):start.max;
      const first = new Date(month);
      const offset=(first.getUTCDay()+6)%7;
      const next=new Date(first);
      next.setUTCMonth(first.getUTCMonth()+1);
      const title=new Intl.DateTimeFormat(lang==='vi'?'vi-VN':'en-GB',{year:'numeric',month:'long',timeZone:'UTC'}).format(first);
      const nights=(Date.parse(to)-Date.parse(from))/day;
      const weekdays=lang==='vi'?['T2','T3','T4','T5','T6','T7','CN']:['Mo','Tu','We','Th','Fr','Sa','Su'];
      panel.innerHTML=`<div class="date-tabs">
        <button data-part="in" aria-pressed="${!pickingEnd}">${t('Nhận phòng','Check-in')}<b>${format(from,lang)}</b></button>
        <button data-part="out" aria-pressed="${pickingEnd}">${t('Trả phòng','Check-out')}<b>${format(to,lang)}</b></button></div>
        <div class="between month">
          <button data-move="-1" aria-label="Tháng trước" ${month<=minDay?'disabled':''}>${icon('left')}</button>
          <strong>${title}</strong>
          <button data-move="1" aria-label="Tháng sau" ${key(next)>maxDay?'disabled':''}>${icon('right')}</button>
        </div>
        <div class="dates">${weekdays.map(d=>`<small>${d}</small>`).join('')}${'<span></span>'.repeat(offset)}
        ${Array.from({length:(+next- +first)/day},(_,i)=>{
          const date=add(month,i);
          return `<button data-day="${date}" aria-label="${format(date,lang)}" aria-pressed="${date===from||date===to}" class="${date>from&&date<to?'during':''}" ${date<minDay||date>maxDay?'disabled':''}>${i+1}</button>`;
        }).join('')}</div>
        <p>${pickingEnd?t('Chọn ngày trả phòng','Choose check-out'):t('Chọn ngày nhận phòng','Choose check-in')} · ${t('Tối đa 30 đêm','Up to 30 nights')}</p>
        <button class="gold" data-apply>${t('Áp dụng','Apply')} · ${nights} ${t('đêm','night(s)')}</button>`;
    }
    panel.onclick=e=>{
      const b=e.target.closest('button');
      if(!b||b.disabled) return;
      const d=b.dataset;
      if(d.part){
        pickingEnd=d.part==='out';
        month=(pickingEnd?to:from).slice(0,7)+'-01';
      } else if(d.move){
        const date=new Date(month);
        date.setUTCMonth(date.getUTCMonth()+Number(d.move));
        month=key(date);
      } else if(d.day){
        if(pickingEnd) { to=d.day; pickingEnd=false; month=from.slice(0,7)+'-01'; }
        else {
          from=d.day;
          if(to<=from||to>add(from,30)) to=add(from,1);
          pickingEnd=true;
          if(add(from,1).slice(0,7)!==from.slice(0,7)) month=add(from,1).slice(0,7)+'-01';
        }
      } else if('apply' in d) {
        if(from>=start.min && from<=start.max && to>from && to<=max) apply(from,to);
        return;
      }
      draw();
      panel.querySelector(pickingEnd?'[data-part="out"]':'[data-part="in"]').focus({preventScroll:true});
    };
    draw();
  }
  return {icon,calendar,format};
})();
