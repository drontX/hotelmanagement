/* Operations views use one server snapshot per render. No guest credentials are stored here. */
window.createHotelOps = function(ctx) {
  const {state,rooms,roomTypes,roomStatus,findRoom,roomLabels,bookingLabels,housekeepers,
    dateInput,displayDate,money,escape:esc,icon,action,row,panel,popup,send,saved,badge,metrics,
    canAccess,processReservation,askConfirm,rerender,ui} = ctx;
  const $ = sel=>document.querySelector(sel);
  const today=dateInput();
  const manager=canAccess('assignments');
  const cleaner=state.adminRole==='housekeeping';
  const active=b=>['PENDING','CHECKED_IN'].includes(b.status);
  const assigned=rooms.filter(r=>!cleaner || state.assignments[r.id]===state.housekeeperId);
  const pending=r=>['CLEANING','NEEDS_CLEANING'].includes(roomStatus(r));
  const due=r=>state.blocks.some(b=>b.roomId===r.id && b.checkIn===today);
  const bookings=state.bookings;
  const count=status=>assigned.filter(r=>roomStatus(r)===status).length;
  const onDay=(v)=>new Date(Date.parse(v)+7*3600000).toISOString().slice(0,10);
  const time=v=>new Date(v).toLocaleString('vi-VN',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Ho_Chi_Minh'});
  const arrivals=bookings.filter(b=>b.status==='PENDING'&&b.checkIn<=today&&b.checkOut>today);
  const departures=bookings.filter(b=>b.status==='CHECKED_IN'&&b.checkOut<=today);
  const go=(section,label)=>action('quan-tri/'+section,label,'text-button');
  const btn=(key,label,cls='outline')=>`<button type="button" data-op="${key}" class="${cls}">${label}</button>`;
  const hint=message=>`<p class="op-empty">${message}</p>`;
  const input=(label,key,type='text',extra='')=>`<label>${label}<input type="${type}" name="${key}" ${extra}></label>`;
  const history=()=>panel('Nhật ký buồng phòng',state.workHistory?.length?state.workHistory.slice(0,12).map(e=>
    `<div class="log-row"><time>${time(e.createdAt)}</time><div><b>Phòng ${findRoom(e.roomId)?.roomNumber}</b><small>${esc(e.staff?.user.name||'Chủ khách sạn')} · ${esc(e.damageNotes||'Không có ghi chú')}</small></div>${badge(roomLabels[e.cleaningStatus]||e.cleaningStatus,e.cleaningStatus)}</div>`).join(''):hint('Các lần cập nhật trạng thái và ghi chú sẽ xuất hiện ở đây.'));

  function payments(period) {
    const rows=(state.receipts||[]).filter(p=>onDay(p.paidAt).startsWith(period));
    const paid=rows.reduce((sum,p)=>sum+p.amount,0);
    return panel(period===today?'Sổ thu hôm nay':'Sổ thu trong tháng',`<div class="between"><strong class="amount">${money(paid)}</strong><span>${rows.length} giao dịch</span></div>
      <div class="ledger">${rows.map(p=>`<div class="log-row"><time>${time(p.paidAt)}</time><div>${btn('booking:'+p.code,p.code,'text-button')}<small>${p.kind==='DEPOSIT'?'Tiền cọc':'Thanh toán'} · ${esc(p.method)}</small></div><b>${money(p.amount)}</b></div>`).join('')||hint('Chưa ghi nhận khoản thu nào.')}</div>`);
  }
  function reports(){
    const month=ui.month;
    const [yr,mo]=month.split('-').map(Number);
    const daysInMonth=new Date(Date.UTC(yr,mo,0)).getUTCDate();
    const closed=bookings.filter(b=>b.status==='CHECKED_OUT'&&b.closed?.startsWith(month));
    const total=closed.reduce((s,b)=>s+b.total,0);
    const extras=closed.flatMap(b=>b.charges||[]).reduce((s,c)=>s+c.amount,0);
    const roomRev=total-extras;
    const receipts=(state.receipts||[]).filter(p=>onDay(p.paidAt).startsWith(month)).reduce((s,p)=>s+p.amount,0);
    const monthStart=month+'-01';
    const monthEnd=new Date(Date.UTC(yr,mo,1)).toISOString().slice(0,10);
    const soldNights=bookings.filter(b=>b.status!=='CANCELED'&&b.checkIn<monthEnd&&b.checkOut>monthStart).reduce((sum,b)=>{
      const s=Math.max(Date.parse(b.checkIn+'T00:00:00Z'),Date.parse(monthStart+'T00:00:00Z'));
      const e=Math.min(Date.parse(b.checkOut+'T00:00:00Z'),Date.parse(monthEnd+'T00:00:00Z'));
      return sum+Math.max(0,Math.round((e-s)/86400000));
    },0);
    const closedNights=closed.reduce((sum,b)=>sum+Math.max(1,Math.round((Date.parse(b.checkOut)-Date.parse(b.checkIn))/86400000)),0);
    const availableRoomNights=Math.max(1,rooms.length*daysInMonth);
    const occupancyRate=((soldNights/availableRoomNights)*100).toFixed(1)+'%';
    const adr=closedNights?Math.round(roomRev/closedNights):0;
    const revpar=Math.round(roomRev/availableRoomNights);
    const types=Object.entries(roomTypes).map(([id,t])=>{
      const rows=closed.filter(b=>findRoom(b.roomId)?.typeId===id);
      const sum=rows.reduce((s,b)=>s+b.total,0);
      return `<div class="type-sales"><div class="between"><b>${esc(t.name)}</b><strong>${money(sum)}</strong></div><progress value="${sum}" max="${total||1}"></progress><small>${rows.length} đơn hoàn tất</small></div>`;
    });
    return `<div class="between op-tools"><label>Kỳ báo cáo　<input id="report-period" type="month" max="${today.slice(0,7)}" value="${month}"></label><div class="inline">${btn('csv','Tải CSV')}${btn('print','In báo cáo')}</div></div>
      ${metrics({'Doanh thu đã trả phòng':money(total),'Tiền phòng':money(roomRev),'Dịch vụ phát sinh':money(extras),'Thực thu trong tháng':money(receipts)})}
      ${metrics({'Công suất tháng (Occupancy)':occupancyRate,'Đêm phòng đã bán':soldNights+' / '+availableRoomNights,'Giá TB/đêm (ADR)':money(adr),'Doanh thu/phòng (RevPAR)':money(revpar)})}
      <div class="duo">${panel('Doanh thu theo hạng phòng',types.join(''))}${payments(month)}</div>
      <p class="op-help">Doanh thu, ADR và RevPAR tính theo đơn đã trả phòng trong kỳ. Công suất tháng tính theo tổng số đêm phòng đã đặt và đang lưu trú trên tổng quỹ đêm phòng (${rooms.length} phòng × ${daysInMonth} ngày).</p>`;
  }
  function csv(){
    const data=[['Mã đơn','Phòng','Ngày trả phòng','Tiền phòng','Dịch vụ','Tổng tiền']];
    for(const b of bookings.filter(b=>b.closed?.startsWith(ui.month))){
      const extras=b.charges.reduce((s,c)=>s+c.amount,0);
      data.push([b.code,findRoom(b.roomId).roomNumber,b.closed,b.total-extras,extras,b.total]);
    }
    const href=URL.createObjectURL(new Blob(['\ufeff'+data.map(r=>r.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=href;link.download='doanh-thu-'+ui.month+'.csv';link.click();
    setTimeout(()=>URL.revokeObjectURL(href),2000);
  }

  function statusStrip(){
    return `<div class="occupancy" aria-label="Hiện trạng phòng">${Object.entries(roomLabels).map(([k,label])=>
      `<button class="segment ${k}" data-op="status:${k}"><span>${label}</span><strong>${count(k)}</strong></button>`).join('')}</div>`;
  }
  function shift(){
    const urgent=assigned.filter(r=>pending(r)&&due(r));
    const unassigned=rooms.filter(r=>pending(r)&&!state.assignments[r.id]);
    const blocked=rooms.filter(r=>roomStatus(r)==='MAINTENANCE');
    const distribution=Object.entries(housekeepers).map(([id,name])=>{
      const list=rooms.filter(r=>state.assignments[r.id]===id);
      return `<div class="log-row"><span class="avatar">${esc(name.slice(0,1))}</span><div><b>${esc(name)}</b><small>${list.length} phòng phụ trách</small></div><strong>${list.filter(pending).length} cần dọn</strong></div>`;
    }).join('');
    return `${statusStrip()}<div class="duo">
      ${panel('Ưu tiên trong ca',`<div class="op-list">${row('Khách cần nhận phòng',btn('arrivals',arrivals.length+' đơn →','text-button'))}
        ${row('Đến hạn trả phòng',btn('departures',departures.length+' đơn →','text-button'))}
        ${row('Cần dọn trước khi khách đến',go('housekeeping',urgent.length+' phòng →'))}
        ${row('Chưa giao người dọn',go('assignments',unassigned.length+' phòng →'))}
        ${row('Đang bảo trì',btn('status:MAINTENANCE',blocked.length+' phòng →','text-button'))}</div>`)}
      ${panel('Phân bổ công việc',(distribution||hint('Chưa có nhân viên buồng phòng.'))+go('assignments','Điều chỉnh phân công →'))}
      </div>${panel('Phòng cần xử lý',`<div class="attention">${[...new Set([...urgent,...blocked,...unassigned])].map(r=>btn('room:'+r.id,`${r.roomNumber} · ${roomLabels[roomStatus(r)]}`)).join('')||hint('Không có phòng bảo trì, cần dọn gấp hoặc thiếu người phụ trách.')}</div>`)}
      ${history()}`;
  }

  function roomTile(r){
    const status=roomStatus(r);
    const stay=bookings.find(b=>b.roomId===r.id&&b.status==='CHECKED_IN');
    const next=bookings.find(b=>b.roomId===r.id&&b.status==='PENDING'&&b.checkIn===today);
    const caption=stay?esc(stay.guestName):next?'Đến '+esc(next.arrival||state.settings.checkIn):
      cleaner&&due(r)?'Khách đến hôm nay':pending(r)?esc(housekeepers[state.assignments[r.id]]||(cleaner?'Đã giao':'Chưa giao')):roomTypes[r.typeId].name;
    return `<button class="room-tile ${status}" data-op="room:${r.id}"><b>${r.roomNumber}</b>${badge(roomLabels[status],status)}<small>${caption}</small></button>`;
  }
  function board(){
    const visible=assigned.filter(r=>(!ui.floor||r.floor===+ui.floor)&&(!ui.status||roomStatus(r)===ui.status));
    const floors=[...new Set(assigned.map(r=>r.floor))];
    return `${statusStrip()}<div class="between op-tools"><div class="inline">
      <select id="room-floor" aria-label="Tầng"><option value="">Tất cả tầng</option>${floors.map(n=>`<option value="${n}" ${ui.floor==n?'selected':''}>Tầng ${n}</option>`).join('')}</select>
      <select id="room-status" aria-label="Tình trạng"><option value="">Mọi trạng thái</option>${Object.entries(roomLabels).map(([id,title])=>`<option value="${id}" ${id===ui.status?'selected':''}>${title}</option>`).join('')}</select>${btn('clear','Đặt lại','text-button')}</div>
      <span>${visible.length} / ${assigned.length} phòng</span></div>
      ${floors.map(n=>{
        const list=visible.filter(r=>r.floor===n);
        return list.length?`<section class="floor-line"><h3>Tầng ${n}</h3><div>${list.map(roomTile).join('')}</div></section>`:'';
      }).join('')||hint(assigned.length?'Không có phòng khớp bộ lọc.':'Bạn chưa được giao phòng nào.')}`;
  }
  function roomInfo(id){
    const room=assigned.find(r=>r.id===id);
    if(!room) return;
    const status=roomStatus(room);
    const stays=bookings.filter(b=>active(b)&&b.roomId===id).sort((a,b)=>a.checkIn.localeCompare(b.checkIn));
    const note=state.cleaningNotes[id];
    popup('Phòng '+room.roomNumber,`<div class="stack op-modal">
      ${row(roomTypes[room.typeId].name,badge(roomLabels[status],status))}
      ${manager?row('Phụ trách',esc(housekeepers[state.assignments[id]]||'Chưa giao')):''}
      ${note?`<p class="soft">${esc(note)}</p>`:''}
      ${stays.map(b=>btn('booking:'+b.code,`${esc(b.guestName)} · ${displayDate(b.checkIn)} – ${displayDate(b.checkOut)}`)).join('')}
      ${!cleaner&&status==='EMPTY'?btn('new:'+id,'Đặt phòng này','gold'):''}
      ${manager?go('assignments','Phân công vệ sinh →'):''}
      ${(manager||cleaner)&&pending(room)?go('housekeeping','Mở công việc buồng phòng →'):''}
      ${(manager||cleaner)&&status!=='OCCUPIED'&&(manager||status!=='MAINTENANCE')?`<form id="repair" class="stack">
        <hr>${input(status==='MAINTENANCE'?'Kết quả sửa chữa':'Sự cố cần xử lý','note','text','required minlength="2" maxlength="240"')}
        <p>${status==='MAINTENANCE'?'Sau khi sửa, phòng chuyển sang Cần dọn.':'Phòng sẽ ngừng nhận đơn mới. Các đơn đã đặt cần được kiểm tra và chuyển phòng khi cần.'}</p>
        <button class="outline">${status==='MAINTENANCE'?'Đã sửa · Chuyển vệ sinh':'Báo hỏng và khóa phòng'}</button></form>`:''}</div>`);
    if($('#repair')) $('#repair').onsubmit=e=>{
      e.preventDefault();
      send('maintenance',{id,previous:status,note:e.target.elements.note.value},()=>saved('Đã cập nhật tình trạng phòng '+room.roomNumber+'.'));
    };
  }

  function calendar() {
    const startDate = ui.calStart || today;
    const days = Array.from({length: 14}, (_, i) => {
      const d = new Date(Date.parse(startDate + 'T00:00:00Z') + i * 86400000);
      const iso = d.toISOString().slice(0, 10);
      return {
        iso,
        dow: d.toLocaleDateString('vi-VN', {weekday: 'short', timeZone: 'UTC'}),
        day: iso.slice(8, 10) + '/' + iso.slice(5, 7),
        isWeekend: d.getUTCDay() === 5 || d.getUTCDay() === 6
      };
    });
    const prevStart = new Date(Date.parse(startDate + 'T00:00:00Z') - 7 * 86400000).toISOString().slice(0, 10);
    const nextStart = new Date(Date.parse(startDate + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0, 10);
    const activeBookings = bookings.filter(b => b.status === 'PENDING' || b.status === 'CHECKED_IN');
    const rowsHtml = assigned.map(room => {
      const cells = days.map(d => {
        const wkClass = d.isWeekend ? ' cal-weekend' : '';
        const hit = activeBookings.find(b => b.roomId === room.id && b.checkIn <= d.iso && b.checkOut > d.iso);
        if (hit) {
          const isStart = hit.checkIn === d.iso || d.iso === startDate;
          return `<td class="cal-cell cal-${hit.status}${wkClass}" title="${esc(hit.code)} · ${esc(hit.guestName)} (${displayDate(hit.checkIn)} – ${displayDate(hit.checkOut)})">
            <button type="button" class="cal-bar ${hit.status}" data-op="booking:${esc(hit.code)}">${isStart ? esc(hit.guestName.split(' ').slice(-2).join(' ')) : '·'}</button>
          </td>`;
        }
        const maint = roomStatus(room) === 'MAINTENANCE' && d.iso === today;
        return `<td class="cal-cell${maint ? ' cal-MAINTENANCE' : ''}${wkClass}">${maint ? '<span class="cal-maint">Bảo trì</span>' : (!cleaner && d.iso >= today ? `<button type="button" class="cal-empty" data-op="new:${room.id}" aria-label="Đặt phòng ${room.roomNumber}"></button>` : '')}</td>`;
      }).join('');
      return `<tr><th scope="row" class="cal-room"><b>${esc(room.roomNumber)}</b><small>${esc(roomTypes[room.typeId]?.name || room.typeId)}</small></th>${cells}</tr>`;
    }).join('');
    return `<div class="between op-tools">
      <div class="inline">
        ${btn('cal:' + prevStart, '← 7 ngày trước')}
        ${btn('cal:' + today, 'Hôm nay', startDate === today ? 'gold' : 'outline')}
        ${btn('cal:' + nextStart, '7 ngày sau →')}
      </div>
      <div class="inline cal-legend">
        <span class="status-badge PENDING">Chờ nhận</span>
        <span class="status-badge CHECKED_IN">Đang ở</span>
        <span class="status-badge MAINTENANCE">Bảo trì</span>
        <span class="status-badge cal-weekend-chip">Cuối tuần T6–T7</span>
      </div>
    </div>
    <div class="operations-panel cal-panel">
      <div class="cal-scroll">
        <table class="cal-table">
          <thead><tr><th class="cal-room">Phòng</th>${days.map(d => `<th class="${[d.iso === today ? 'cal-today' : '', d.isWeekend ? 'cal-weekend' : ''].filter(Boolean).join(' ')}"><span>${d.dow}</span><b>${d.day}</b></th>`).join('')}</tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </div>`;
  }

  function shifts() {
    const defs = state.shiftDefinitions || [
      { code: 'MORNING', label: 'Ca sáng', time: '06:00–14:00', departments: ['receptionist', 'housekeeping', 'manager'], deptLabel: 'Lễ tân, Buồng phòng' },
      { code: 'AFTERNOON', label: 'Ca chiều', time: '14:00–22:00', departments: ['receptionist', 'housekeeping', 'manager'], deptLabel: 'Lễ tân, Buồng phòng' },
      { code: 'NIGHT', label: 'Ca đêm', time: '22:00–06:00', departments: ['receptionist', 'manager'], deptLabel: 'Lễ tân' },
      { code: 'OFFICE', label: 'Hành chính', time: '08:00–17:00', departments: ['manager'], deptLabel: 'Quản lý' }
    ];
    const defMap = Object.fromEntries(defs.map(d => [d.code, d]));
    const roster = state.shiftRoster || [];
    const allShifts = state.shifts || [];
    const roleLabelMap = { manager: 'Quản lý', receptionist: 'Lễ tân', housekeeping: 'Buồng phòng', owner: 'Chủ khách sạn' };
    const start = ui.shiftWeekStart || today;
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(Date.parse(start + 'T00:00:00Z') + i * 86400000);
      const iso = d.toISOString().slice(0, 10);
      return {
        iso,
        dow: d.toLocaleDateString('vi-VN', { weekday: 'short', timeZone: 'UTC' }),
        day: iso.slice(8, 10) + '/' + iso.slice(5, 7),
        isWeekend: d.getUTCDay() === 5 || d.getUTCDay() === 6
      };
    });
    const prevWeek = new Date(Date.parse(start + 'T00:00:00Z') - 7 * 86400000).toISOString().slice(0, 10);
    const nextWeek = new Date(Date.parse(start + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0, 10);

    const refRows = defs.map(d => `<tr>
      <td><span class="shift-pill shift-${d.code} shift-pill-inline">${esc(d.label)}</span></td>
      <td class="shift-time">${esc(d.time)}</td>
      <td>${esc(d.deptLabel)}</td>
    </tr>`).join('');
    const refTable = panel('Khung giờ ca trực quy định', `<div class="table-scroll"><table class="booking-table shift-ref-table">
      <thead><tr><th>Ca</th><th>Thời gian</th><th>Bộ phận</th></tr></thead>
      <tbody>${refRows}</tbody>
    </table></div>
    <p class="op-help shift-note">Chủ khách sạn không bắt buộc có ca trực. Quản lý có thể trực ca Hành chính hoặc điều phối ca linh hoạt tùy vị trí phụ trách.</p>`);

    const myShifts = state.adminRole !== 'owner'
      ? allShifts.filter(s => s.userId === state.user?.id && s.workDate >= today).slice(0, 8)
      : [];
    const myShiftPanel = state.adminRole !== 'owner'
      ? panel('Ca trực của tôi', myShifts.length
        ? `<div class="my-shifts-grid">${myShifts.map(s => {
            const def = defMap[s.shiftType] || { label: s.shiftType, time: '' };
            return `<article class="my-shift-card shift-${s.shiftType}">
              <div class="between"><strong>${esc(def.label)}</strong><span>${displayDate(s.workDate)}${s.workDate === today ? ' · Hôm nay' : ''}</span></div>
              <div class="my-shift-time">${esc(def.time)}</div>
              <small>Vị trí: <strong>${esc(s.position || roleLabelMap[s.staffRole] || '')}</strong>${s.notes ? ' · ' + esc(s.notes) : ''}</small>
            </article>`;
          }).join('')}</div>`
        : hint('Bạn chưa được phân ca trực trong những ngày tới.'))
      : '';

    const matrixRows = roster.map(person => {
      const cells = days.map(d => {
        const items = allShifts.filter(s => s.staffId === person.staffId && s.workDate === d.iso);
        const pills = items.map(s => {
          const def = defMap[s.shiftType] || { label: s.shiftType, time: '' };
          return `<div class="shift-pill shift-${s.shiftType}" title="${esc(def.label)} (${esc(def.time)})${s.notes ? ' · ' + esc(s.notes) : ''}">
            <div class="shift-pill-main">
              <b>${esc(def.label)}</b>
              <small>${esc(def.time)}</small>
              ${s.position ? `<span class="shift-pos">${esc(s.position)}</span>` : ''}
            </div>
            ${manager ? `<button type="button" class="shift-del" data-shift-delete="${esc(s.id)}" aria-label="Xóa ca trực">×</button>` : ''}
          </div>`;
        }).join('');
        return `<td class="shift-cell${d.isWeekend ? ' cal-weekend' : ''}${d.iso === today ? ' shift-cell-today' : ''}">${pills || '<span class="shift-off">—</span>'}</td>`;
      }).join('');
      return `<tr><th scope="row" class="cal-room"><b>${esc(person.name)}</b><small>${esc(roleLabelMap[person.role] || person.role)}</small></th>${cells}</tr>`;
    }).join('');

    const matrixPanel = panel('Lịch ca trực 7 ngày', `<div class="between op-tools shift-tools">
      <div class="inline">
        ${btn('shiftweek:' + prevWeek, '← 7 ngày trước')}
        ${btn('shiftweek:' + today, 'Hôm nay', start === today ? 'gold' : 'outline')}
        ${btn('shiftweek:' + nextWeek, '7 ngày sau →')}
      </div>
      <div class="inline shift-legend">
        ${defs.map(d => `<span class="shift-pill shift-${d.code} shift-pill-inline">${esc(d.label)}</span>`).join('')}
      </div>
    </div>
    <div class="cal-scroll"><table class="cal-table shift-matrix">
      <thead><tr><th class="cal-room">Nhân viên</th>${days.map(d => `<th class="${[d.iso === today ? 'cal-today' : '', d.isWeekend ? 'cal-weekend' : ''].filter(Boolean).join(' ')}"><span>${d.dow}</span><b>${d.day}</b></th>`).join('')}</tr></thead>
      <tbody>${matrixRows || `<tr><td colspan="8">${hint('Chưa có nhân viên trong danh sách ca trực.')}</td></tr>`}</tbody>
    </table></div>`);

    const defaultPerson = roster[0];
    const allowedDefs = defaultPerson
      ? defs.filter(d => d.departments.includes(defaultPerson.role))
      : defs;
    const assignForm = manager ? panel('Phân ca trực', `<form id="new-shift-form" class="operations-form shift-assign-form">
      <label>Nhân viên<select name="staffUserId" id="shift-staff-select" required>
        ${roster.map(p => `<option value="${esc(p.userId)}" data-role="${esc(p.role)}">${esc(p.name)} (${esc(roleLabelMap[p.role] || p.role)})</option>`).join('')}
      </select></label>
      ${input('Ngày trực', 'workDate', 'date', `required value="${today}"`)}
      <label>Ca trực<select name="shiftType" id="shift-type-select" required>
        ${allowedDefs.map(d => `<option value="${d.code}">${esc(d.label)} (${esc(d.time)})</option>`).join('')}
      </select></label>
      <label>Vị trí trực<input name="position" id="shift-position-input" list="shift-positions" maxlength="80" placeholder="VD: Quầy lễ tân, Tầng 1–2, Điều hành sảnh"></label>
      <datalist id="shift-positions">
        <option value="Điều hành ca"><option value="Điều hành sảnh"><option value="Giám sát vận hành">
        <option value="Quầy lễ tân"><option value="Tổng đài & đặt phòng"><option value="Đón tiếp VIP">
        <option value="Tầng 1–2"><option value="Tầng 3"><option value="Khu vực hồ bơi & sảnh">
      </datalist>
      ${input('Ghi chú (không bắt buộc)', 'notes', 'text', 'maxlength="200" placeholder="Bàn giao, sự kiện…"')}
      <button class="gold" type="submit">Lưu phân ca</button>
    </form>`) : '';

    return myShiftPanel + assignForm + matrixPanel + refTable;
  }

  function members() {
    const list = state.members || [];
    const filter = ui.memberFilter || 'all';
    const pendingList = list.filter(m => m.physicalCardUid?.startsWith('ORDERED:'));
    const issuedList = list.filter(m => m.physicalCardUid && !m.physicalCardUid.startsWith('ORDERED:'));
    const totalPts = list.reduce((s, m) => s + (m.points || 0), 0);
    const filtered = list.filter(m => {
      if (filter === 'pending') return m.physicalCardUid?.startsWith('ORDERED:');
      if (filter === 'issued') return m.physicalCardUid && !m.physicalCardUid.startsWith('ORDERED:');
      return true;
    });
    const rows = filtered.map(m => {
      const meta = ctx.cardMeta ? ctx.cardMeta(m) : { formatted: m.memberCardNumber || '—', tier: { name: 'BLACK MEMBER' }, pts: m.points || 0 };
      const isPending = m.physicalCardUid?.startsWith('ORDERED:');
      const isIssued = Boolean(m.physicalCardUid && !isPending);
      const statusHtml = isPending
        ? `<span class="status-badge member-status-pending">Chờ cấp · ${m.physicalCardUid.includes('METAL') ? 'Kim loại' : 'PVC'}</span>`
        : isIssued
          ? `<span class="status-badge member-status-issued">Đã liên kết · ${esc(m.physicalCardUid)}</span>`
          : `<span class="status-badge member-status-digital">Chưa cấp thẻ cứng</span>`;
      return `<tr data-member-row="${esc((m.name + ' ' + (m.email || '') + ' ' + (m.memberCardNumber || '') + ' ' + (m.physicalCardUid || '')).toLowerCase())}">
        <td><strong>${esc(m.name)}</strong><small>${esc(m.email || '')}${m.phone ? ' · ' + esc(m.phone) : ''}</small></td>
        <td><strong>${meta.tier.name}</strong><small>${meta.pts.toLocaleString('vi-VN')} pts</small></td>
        <td class="member-card-code">${esc(meta.formatted)}</td>
        <td>${statusHtml}</td>
        <td><div class="inline">
          <button type="button" class="gold" data-staff-print-card="${esc(m.id)}">In thẻ 2 mặt</button>
          <button type="button" class="outline" data-staff-issue-card="${esc(m.id)}">${isIssued ? 'Cập nhật thẻ' : 'Liên kết thẻ'}</button>
        </div></td>
      </tr>`;
    }).join('');
    return `${metrics({
      'Tổng thành viên': list.length,
      'Chờ cấp thẻ cứng': pendingList.length,
      'Đã kích hoạt thẻ cứng': issuedList.length,
      'Tổng điểm thành viên': totalPts.toLocaleString('vi-VN') + ' pts'
    })}
    <div class="between op-tools">
      <div class="op-tabs">
        ${Object.entries({ all: 'Tất cả (' + list.length + ')', pending: 'Chờ cấp (' + pendingList.length + ')', issued: 'Đã liên kết (' + issuedList.length + ')' })
          .map(([k, v]) => btn('memfilter:' + k, v, filter === k ? 'gold' : 'outline')).join('')}
      </div>
      <input type="search" class="member-lookup lookup" placeholder="Tìm tên khách, email, số thẻ…">
    </div>
    ${panel('Danh sách thẻ thành viên (Quầy Lễ tân quản lý)', `<div class="table-scroll"><table class="booking-table">
      <thead><tr><th>Khách hàng</th><th>Hạng & Điểm</th><th>Số thẻ (16 số)</th><th>Trạng thái thẻ cứng</th><th>Thao tác Lễ tân</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="5">${hint('Chưa có khách hàng nào trong mục này.')}</td></tr>`}</tbody>
    </table></div>
    <p class="op-help shift-note">Khách hàng chỉ có thể xem thẻ điện tử và gửi yêu cầu cấp thẻ. Việc in thẻ 2 mặt (CR80) và kích hoạt mã Serial/NFC trên thẻ cứng do Quầy Lễ tân / Quản lý / Chủ khách sạn thực hiện.</p>`)}`;
  }

  function tasks(){
    const jobs=assigned.filter(pending).sort((a,b)=>Number(due(b))-Number(due(a))||a.floor-b.floor);
    const urgent=jobs.filter(due);
    const list=jobs.filter(r=>ui.jobs==='all'||(ui.jobs==='urgent'?due(r):roomStatus(r)===ui.jobs));
    const workload=manager?jobs.filter(r=>!state.assignments[r.id]).length:assigned.filter(r=>roomStatus(r)==='MAINTENANCE').length;
    return `${metrics({'Chờ dọn':count('NEEDS_CLEANING'),'Đang dọn':count('CLEANING'),'Khách đến hôm nay':urgent.length,[manager?'Chưa giao':'Bảo trì']:workload})}
      <div class="op-tabs">${Object.entries({all:'Tất cả',urgent:'Ưu tiên',NEEDS_CLEANING:'Chờ dọn',CLEANING:'Đang dọn'}).map(([k,v])=>btn('tasks:'+k,v,ui.jobs===k?'gold':'outline')).join('')}</div>
      <div class="job-grid">${list.map(r=>{
        const status=roomStatus(r),id=r.id;
        return `<article class="operations-panel job"><div class="between"><h3>Phòng ${r.roomNumber}</h3>${badge(roomLabels[status],status)}</div>
          <p>Tầng ${r.floor} · ${roomTypes[r.typeId].name}</p>${due(r)?'<b class="priority">Ưu tiên · Khách đến hôm nay</b>':''}
          ${manager?`<small>${esc(housekeepers[state.assignments[id]]||'Chưa giao')}</small>`:''}
          <form class="cleaning-form" data-cleaning-room="${id}">
          <label>Trạng thái<select name="status">${Object.entries({NEEDS_CLEANING:'Chờ dọn',CLEANING:'Đang dọn',EMPTY:'Đã dọn · Sẵn sàng'}).map(([k,v])=>`<option value="${k}" ${k===status?'selected':''}>${v}</option>`).join('')}</select></label>
          <label>Ghi chú<textarea name="note" maxlength="240" rows="2" placeholder="Đồ thất lạc, vật dụng cần bổ sung…">${esc(state.cleaningNotes[id])}</textarea></label>
          <div class="between"><button class="gold" type="submit">Lưu cập nhật</button>${btn('room:'+id,'Báo hỏng','text-button')}</div></form></article>`;
      }).join('')||hint('Không có phòng cần dọn trong mục này.')}</div>
      ${history()}`;
  }

  function newBooking(id){
    const room=findRoom(id);
    const max=dateInput(31);
    popup('Tạo đặt phòng tại quầy',`<form id="walk-in" class="op-modal stack">
      <div class="duo">${input('Nhận phòng','checkIn','date',`required min="${today}" max="${max}" value="${today}"`)}
      ${input('Trả phòng','checkOut','date',`required value="${dateInput(1)}"`)}</div>
      <div class="duo"><label>Hạng phòng<select name="type">${Object.entries(roomTypes).map(([k,t])=>`<option value="${k}" ${(room?.typeId||'double')===k?'selected':''}>${t.name}</option>`).join('')}</select></label>
      ${input('Số khách','adult','number','min="1" value="1" required')}</div>
      <label>Phòng trống<select name="roomId" required></select></label>
      ${input('Tên khách','name','text','required maxlength="100"')}
      <div class="duo">${input('Điện thoại','phone','tel','required pattern="[0-9 +]{8,18}"')}${input('Email nếu có','email','email')}</div>
      <div class="duo">${input('Dự kiến đến','arrival','time',`required value="${esc(state.settings.checkIn)}"`)}
      <label>Thanh toán<select name="payment"><option>Thanh toán tại khách sạn</option><option>Chuyển khoản ngân hàng</option><option>Thẻ thanh toán</option></select></label></div>
      ${input('Yêu cầu của khách','note','text','maxlength="250"')}
      <div id="walk-quote" class="soft"></div><button class="gold">Xác nhận đặt phòng</button>
    </form>`);
    const form=$('#walk-in'),f=form.elements;
    const update=()=>{
      const checkIn=f.checkIn.value;
      if(!checkIn) return;
      const plus=n=>new Date(Date.parse(checkIn)+n*86400000).toISOString().slice(0,10);
      f.checkOut.min=plus(1);
      f.checkOut.max=plus(30);
      if(!f.checkOut.value||f.checkOut.value<f.checkOut.min||f.checkOut.value>f.checkOut.max) f.checkOut.value=f.checkOut.min;
      const checkOut=f.checkOut.value;
      const type=roomTypes[f.type.value];
      f.adult.max=type.capacity;
      const candidates=rooms.filter(r=>r.typeId===f.type.value && roomStatus(r)!=='MAINTENANCE' &&
        (checkIn!==today||roomStatus(r)==='EMPTY') && !state.blocks.some(b=>b.roomId===r.id&&b.checkIn<checkOut&&b.checkOut>checkIn));
      const previous=f.roomId.value||id;
      f.roomId.innerHTML=candidates.map(r=>`<option value="${r.id}" ${r.id===previous?'selected':''}>Phòng ${r.roomNumber} · Tầng ${r.floor}</option>`).join('')||'<option value="">Hết phòng</option>';
      const nights=(Date.parse(checkOut)-Date.parse(checkIn))/86400000;
      const quotedTotal=type.price*nights;
      const quotedDeposit=Date.parse(checkIn+'T'+state.settings.checkIn+'+07:00')-Date.now()>=604800000?Math.round(quotedTotal*.2):0;
      $('#walk-quote').innerHTML=candidates.length?row(nights+' đêm · tối đa '+type.capacity+' khách',money(quotedTotal))+row('Cần cọc',money(quotedDeposit)):'Không có phòng phù hợp.';
      form.querySelector('button').disabled=!candidates.length;
      return {quotedTotal,quotedDeposit};
    };
    let quote=update();
    form.onchange=e=>{ if(['type','checkIn','checkOut'].includes(e.target.name)) quote=update(); };
    form.onsubmit=e=>{
      e.preventDefault();
      const data=Object.fromEntries(new FormData(form));
      if(!data.email) delete data.email;
      send('bookings',{...data,...quote,adult:Number(data.adult),quantity:1,child:0,baby:0},result=>{
        const b=ctx.current().bookings.find(x=>x.group===result.groupId);
        saved('Đã lưu đơn '+b.code+' · Phòng '+findRoom(b.roomId).roomNumber);
        ctx.reopen(b.code);
      });
    };
  }

  function bookingInfo(code){
    const b=bookings.find(x=>x.code===code);
    if(!b) return;
    const r=findRoom(b.roomId);
    const waiting=b.status==='PENDING',staying=b.status==='CHECKED_IN';
    const canEnter=waiting&&roomStatus(r)==='EMPTY'&&b.checkIn<=today&&b.checkOut>today;
    const charges=b.charges||[];
    const amount=charges.reduce((s,c)=>s+c.amount,0);
    const alternatives=rooms.filter(x=>x.typeId===r.typeId&&x.id!==r.id&&roomStatus(x)!=='MAINTENANCE'&&
      (b.checkIn>today||roomStatus(x)==='EMPTY')&&!state.blocks.some(y=>y.roomId===x.id&&y.checkIn<b.checkOut&&y.checkOut>b.checkIn));
    popup('Đơn '+esc(code),`<div class="op-modal stack">
      <div class="between"><h3>${esc(b.guestName)}</h3>${badge(bookingLabels[b.status],b.status)}</div>
      <p>${esc(b.phone)} · ${esc(b.email||'Chưa có email')} · ${b.source==='WALK_IN'?'Tại quầy':'Trực tuyến'}</p>
      ${row('Phòng '+r.roomNumber,roomTypes[r.typeId].name)}
      ${row(displayDate(b.checkIn)+' – '+displayDate(b.checkOut),b.guests+' khách')}
      <p>${esc([b.arrival,b.preferences,b.note].filter(Boolean).join(' · '))}</p>
      ${waiting?`<details><summary>Đổi phòng cùng hạng</summary>${alternatives.length?`<form id="move-room" class="inline"><select name="roomId" aria-label="Phòng mới">${alternatives.map(x=>`<option value="${x.id}">Phòng ${x.roomNumber}</option>`).join('')}</select><button class="outline">Xác nhận đổi</button></form>`:'Không còn phòng thay thế.'}</details>`:''}
      <div class="folio">${row('Tiền phòng',money(b.total-amount))}
        ${charges.map(c=>row(esc(c.label),money(c.amount))).join('')}
        ${row('Tổng cộng',money(b.total))}${row('Đã thu',money(b.paid))}
        ${active(b)?row('Cần thu',money(b.total-b.paid)):''}</div>
      ${staying?`<details><summary>Thêm phí dịch vụ</summary><form id="extra-charge" class="stack">
        ${input('Nội dung','label','text','required maxlength="90" placeholder="Ví dụ: Giặt ủi"')}
        ${input('Số tiền (đ)','amount','number','required min="1" max="100000000"')}<button class="outline">Ghi phí vào đơn</button></form></details>`:''}
      ${waiting&&b.depositAmount&&!b.paid?btn('deposit:'+code,'Thu cọc '+money(b.depositAmount)):''}
      ${waiting&&!canEnter?hint(roomStatus(r)!=='EMPTY'?'Phòng chưa sẵn sàng. Kiểm tra buồng phòng hoặc đổi phòng.':'Chưa đến ngày nhận hoặc đơn đã quá hạn.'):''}
      ${staying||canEnter?btn('process:'+code,staying?'Trả phòng':'Nhận phòng','gold'):''}
      ${waiting&&!b.paid?btn('cancel:'+code,'Hủy đặt phòng','text-button'):''}
      ${btn('receipt:'+code,'In phiếu / Hóa đơn QR','outline')}
    </div>`);
    if($('#move-room')) $('#move-room').onsubmit=e=>{
      e.preventDefault();
      send('relocate',{code,previous:r.id,roomId:e.target.elements.roomId.value},()=>saved('Đã đổi phòng cho đơn '+code+'.'));
    };
    if($('#extra-charge')) $('#extra-charge').onsubmit=async e=>{
      e.preventDefault();
      const f=e.target.elements;
      const ok=await askConfirm({
        title:'Xác nhận phí dịch vụ',
        message:'Ghi thêm '+money(+f.amount.value)+' ('+f.label.value+') vào đơn '+code+'?',
        confirmText:'Ghi phí'
      });
      if(ok) send('charges',{code,label:f.label.value,amount:+f.amount.value,previous:b.total},()=>saved('Đã cập nhật phí dịch vụ cho '+code+'.'));
    };
  }
  function openPage(section){
    if(location.hash==='#quan-tri/'+section) rerender();
    else location.hash='quan-tri/'+section;
  }
  function handle(key){
    const [op,id]=key.split(':');
    switch(op){
      case 'new': return newBooking(id);
      case 'room': return roomInfo(id);
      case 'booking': return bookingInfo(id);
      case 'process': case 'deposit': return processReservation(id,op==='deposit');
      case 'cancel':
        askConfirm({
          title:'Hủy đặt phòng '+id,
          message:'Phòng sẽ được trả lại danh sách trống và hoàn lại lượt mã khuyến mãi / điểm (nếu có).',
          confirmText:'Hủy đơn',
          danger:true
        }).then(ok=>{ if(ok) send('bookings/'+id+'/cancel',{},()=>saved('Đã hủy đơn '+id+'.')); });
        return;
      case 'status': ui.status=id;ui.floor='';return openPage('rooms');
      case 'clear': ui.status=ui.floor='';return rerender();
      case 'tasks': ui.jobs=id;return rerender();
      case 'arrivals': case 'departures': ctx.setDesk(op==='arrivals'?'PENDING':'CHECKED_IN');return openPage('desk');
      case 'csv': return csv();
      case 'print': return window.print();
      case 'receipt': return ctx.printReceipt?.(id);
      case 'cal': ui.calStart=id; return rerender();
      case 'shiftweek': ui.shiftWeekStart=id; return rerender();
      case 'memfilter': ui.memberFilter=id; return rerender();
      case 'bulk': {
        const filter=$('#bulk-floor').value, worker=$('#bulk-worker').value;
        const form=$('#cleaning-assignments');
        for(const r of rooms) if(!filter||r.floor===+filter) form.elements[r.id].value=worker;
        form.dataset.edited='1';
        $('#bulk-help').textContent='Đã chọn nhân viên. Bấm Lưu phân công để áp dụng.';
        return;
      }
    }
  }
  function bulk(){
    return `<div class="op-tools"><div class="inline"><select id="bulk-floor" aria-label="Chọn tầng"><option value="">Toàn khách sạn</option>${[...new Set(rooms.map(r=>r.floor))].map(n=>`<option value="${n}">Tầng ${n}</option>`).join('')}</select>
    <select id="bulk-worker" aria-label="Người phụ trách"><option value="">Bỏ phân công</option>${Object.entries(housekeepers).map(([id,name])=>`<option value="${id}">${esc(name)}</option>`).join('')}</select>${btn('bulk','Chọn theo tầng')}</div><small id="bulk-help">Có thể điều chỉnh từng phòng trước khi lưu.</small></div>`;
  }
  return {handle,shift,board,calendar,shifts,members,tasks,reports,bulk,payments,statusStrip,btn};
};
