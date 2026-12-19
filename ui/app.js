(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const rooms = window.hotelRooms;
  const roomTypes = structuredClone(window.hotelRoomTypes);
  const dateIn = $('#check-in');
  const dateOut = $('#check-out');
  const guestCount = $('#guest-count');
  const dialog = $('#room-dialog');
  if(location.protocol==='file:'){
    location.replace('http://127.0.0.1:4000/'+location.hash);
    return;
  }
  const formatMoney = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
  const dayLength = 86_400_000;
  const depositRate = 0.2;
  const roomLabels = { EMPTY: 'Trống', OCCUPIED: 'Đang có khách', NEEDS_CLEANING: 'Cần dọn', CLEANING: 'Đang dọn', MAINTENANCE: 'Bảo trì' };
  const cleaningOptions = { NEEDS_CLEANING: 'Cần dọn', CLEANING: 'Đang dọn', EMPTY: 'Đã dọn' };
  const bookingLabels = { PENDING: 'Chờ nhận phòng', CHECKED_IN: 'Đang lưu trú', CHECKED_OUT: 'Đã trả phòng', CANCELED: 'Đã hủy' };
  const sectionLabels = { overview: 'Tổng quan', rooms: 'Sơ đồ phòng', bookings: 'Đặt phòng', desk: 'Nhận / trả phòng', housekeeping: 'Buồng phòng', assignments: 'Phân công vệ sinh', rates: 'Giá phòng', cashier: 'Sổ thu', reports: 'Báo cáo', staff: 'Nhân sự', settings: 'Cài đặt' };

  const roles = {
    guest: { title: 'Guest', name: 'Khách lưu trú', description: 'Xem phòng, đặt phòng và tra cứu đơn của bạn.' },
    manager: { title: 'Manager', name: 'Quản lý', description: 'Phân công vệ sinh, theo dõi vận hành và xem báo cáo.', sections: ['overview', 'rooms', 'bookings', 'desk', 'housekeeping', 'assignments', 'rates', 'cashier', 'reports'] },
    receptionist: { title: 'Receptionist', name: 'Lễ tân', description: 'Quản lý đặt phòng, nhận phòng và trả phòng cho khách.', sections: ['bookings', 'desk', 'rooms', 'cashier'] },
    housekeeping: { title: 'Housekeeping', name: 'Nhân viên vệ sinh', description: 'Nhận thông báo và cập nhật những phòng được phân công.', sections: ['housekeeping', 'rooms'] },
    owner: { title: 'Owner / Admin', name: 'Chủ khách sạn', description: 'Quản lý vận hành, nhân sự và cấu hình.', sections: Object.keys(sectionLabels) },
  };

  function dateInput(offset = 0) {
    const vietnamOffset = 7 * 60 * 60 * 1000;
    return new Date(Date.now() + vietnamOffset + offset * dayLength).toISOString().slice(0, 10);
  }

  function displayDate(date) {
    return date.split('-').reverse().join('/');
  }

  function escape(value) {
    const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(value ?? '').replace(/[&<>"']/g, (character) => entities[character]);
  }


  let state, profile={}, housekeepers={};
  const opView={month:dateInput().slice(0,7),floor:'',status:'',jobs:'all'};
  let ops;
  let searched=false, guestNotice='', operationsNotice='', selectedTypeId=null;
  let openAssignmentFloors=new Set([1]);
  let busy=false, revision=0, previousState='';
  const setupKey = location.hash.startsWith('#thiet-lap/') ? location.hash.split('/')[1] : '';
  if(setupKey) history.replaceState(null,'','#dang-ky');

  async function api(path,data) {
    const res=await fetch('/api/'+path,data===undefined?{cache:'no-store'}:{
      method:'POST',headers:{'Content-Type':'application/json','X-Stellarys':'1'},body:JSON.stringify(data)
    });
    const body=await res.json();
    if(!res.ok) throw Object.assign(new Error(body.error||'Không thể xử lý yêu cầu.'),{status:res.status});
    return body;
  }
  function applyState(s) {
    previousState=JSON.stringify(s);
    $('#sync-state').dataset.connection='online'; $('#sync-state').textContent='Đã đồng bộ';
    state=s;
    profile=s.user||{};
    state.signedIn=!!s.user;
    state.adminRole=profile.role==='guest'?null:profile.role;
    state.housekeeperId=profile.role==='housekeeping'?profile.id:null;
    housekeepers=Object.fromEntries(s.staff.filter(u=>u.role==='housekeeping'&&u.isActive).map(u=>[u.id,u.name]));
    for(const t of s.types) Object.assign(roomTypes[t.id],{price:t.price,capacity:t.capacity});
    bookingDateLimits();
    if(!dateIn.value || dateIn.value<dateIn.min || dateIn.value>dateIn.max) dateIn.value=dateIn.min;
    updateCheckOutDate();
  }
  async function send(path,data,done) {
    if(busy) return;
    busy=true;
    revision++;
    let submitted=false;
    try {
      const result=await api(path,data);
      submitted=true;
      applyState(await api('state'));
      done(result);
    } catch(err) {
      if(submitted) {
        location.reload();
        return;
      }
      if(err.status===401 && path!=='login') { location.replace('#dang-nhap'); location.reload(); return; }
      if(dialog.open) dialog.close();
      popup('Chưa thể hoàn tất',escape(err.status?err.message:'Mất kết nối. Kiểm tra lại đơn trước khi thử lại.'));
    } finally { busy=false; }
  }
  function saved(text) {
    operationsNotice=text;
    route();
  }
  const portal=()=>state.adminRole?'quan-tri/'+roles[state.adminRole].sections[0]:'tai-khoan';
  async function refresh(){
    if(busy||document.hidden) return;
    const start=revision;
    try {
      const s=await api('state');
      $('#sync-state').dataset.connection='online'; $('#sync-state').textContent='Đã đồng bộ';
      if(start!==revision || busy || JSON.stringify(s)===previousState) return;
      if(s.user?.id!==profile.id) { location.reload(); return; }
      if(dialog.open || (!$('#admin-view').hidden && (document.activeElement?.closest('form,.lookup') || $('#admin-content form[data-edited]') || $('.lookup')?.value || $('#stay-date')?.value || $('#class-filter')?.value || $('.lookup')?.dataset.status))) {
        $('#sync-state').textContent='Có dữ liệu mới';
        return;
      }
      const changed=rooms.filter(r=>s.roomStatus[r.id]==='NEEDS_CLEANING' && s.assignments[r.id]===state.housekeeperId &&
        (state.roomStatus[r.id]!=='NEEDS_CLEANING'||state.assignments[r.id]!==state.housekeeperId));
      applyState(s);
      if(state.housekeeperId && changed.length){
        $('#handover-announcement').hidden=false;
        $('#handover-announcement').textContent='Phòng cần dọn: '+changed.map(r=>r.roomNumber).join(', ');
      }
      if(!$('#admin-view').hidden) route();
      else if(!$('#browse').hidden) renderRooms();
      else if(location.hash==='#tai-khoan') account('tai-khoan');
    } catch { $('#sync-state').dataset.connection='offline'; $('#sync-state').textContent='Đang kết nối lại…'; }
  }

  function roomStatus(room) {
    return state.roomStatus[room.id] || room.status;
  }

  function canAccess(section) {
    return roles[state.adminRole]?.sections?.includes(section) ?? false;
  }

  function hasCleaningTask(room) {
    const status = roomStatus(room);
    return status === 'NEEDS_CLEANING' || status === 'CLEANING';
  }

  function ownsCleaningTask(room) {
    return canAccess('assignments') || Boolean(state.housekeeperId && state.assignments[room.id] === state.housekeeperId);
  }

  function timeUntilCheckIn(date, now = Date.now()) {
    return Date.parse(`${date}T${state.settings.checkIn}+07:00`) - now;
  }

  function bookingDateLimits() {
    const now = Date.now();
    const tomorrow = dateInput(1);
    const lastDate = dateInput(31);
    dateIn.min = state.adminRole ? dateInput() : timeUntilCheckIn(tomorrow, now) >= dayLength ? tomorrow : dateInput(2);
    dateIn.max = timeUntilCheckIn(lastDate, now) <= 31 * dayLength ? lastDate : dateInput(30);
  }

  function selectedDates() {
    const checkIn = dateIn.value;
    const checkOut = dateOut.value;
    const nights = (Date.parse(checkOut) - Date.parse(checkIn)) / dayLength;
    const leadTime = timeUntilCheckIn(checkIn);
    let error = '';
    if (!(nights >= 1 && nights <= 30)) {
      error = 'Chọn ngày trả phòng sau ngày nhận phòng. Kỳ lưu trú tối đa 30 đêm.';
    } else if (!((state.adminRole ? checkIn>=dateInput() : leadTime >= dayLength) && leadTime <= 31 * dayLength)) {
      error = 'Chọn ngày nhận phòng cách hiện tại từ 24 giờ đến 31 ngày.';
    }
    return { checkIn, checkOut, nights, valid: !error, error, guests: Number(guestCount.value), requiresDeposit: leadTime >= 7 * dayLength };
  }

  function available(room, dates) {
    if (!dates.valid || roomTypes[room.typeId].capacity < dates.guests || roomStatus(room) === 'MAINTENANCE') return false;
    if (dates.checkIn===dateInput() && roomStatus(room)!=='EMPTY') return false;
    return !state.blocks.some((item) => item.roomId === room.id && item.checkIn < dates.checkOut && item.checkOut > dates.checkIn);
  }

  function availableRooms(typeId, dates) {
    return rooms.filter((room) => room.typeId === typeId && available(room, dates));
  }

  function quoteStay(type, dates) {
    const total = type.price * dates.nights;
    const depositAmount = dates.requiresDeposit ? Math.round(total * depositRate) : 0;
    return { total, depositAmount, balance: total - depositAmount };
  }


  const money = value => formatMoney.format(value);
  const catalog = {
    single: ['Deluxe Garden', 'garden', 'Hướng vườn', ['breakfast']],
    double: ['Premier Pool View', 'pool', 'Hướng hồ bơi', ['breakfast', 'balcony', 'pool']],
    family: ['Stellarys Suite', 'suite', 'Phòng khách riêng', ['breakfast', 'balcony', 'bath']]
  };
  for (const [id, [name, photo, view, amenities]] of Object.entries(catalog)) {
    Object.assign(roomTypes[id], {name, image: `ui/images/${photo}.png`, view, amenities});
  }
  const brand = () => `<a class="logo" href="#trang-chu">${escape(state.settings.name.replace(/ Hotel$/i,'') || state.settings.name)}<small>HOTEL & RETREAT</small></a>`;
  const {icon,calendar,format:prettyDate}=window.StayUI;
  const photos=['resort','garden','pool','suite'];
  let slide=0, heroTimer=null, heroPaused=false;
  const heroIntervalMs=5000;
  const reducedMotion=()=>window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const photoTitle=i=>i?Object.values(roomTypes)[i-1].name:translate('Hồ bơi','Pool');
  function resetHeroTimer() {
    clearInterval(heroTimer);
    heroTimer=null;
    if(reducedMotion()||heroPaused) return;
    heroTimer=setInterval(()=>{
      if(document.hidden||dialog.open||$('#browse').hidden||searched) return;
      changePhoto(1);
    },heroIntervalMs);
  }
  function changePhoto(delta) {
    const prevSlide=slide;
    slide=(slide+delta+photos.length)%photos.length;
    const image=$('#hero-img')||$('#intro img');
    const prevImage=$('#hero-prev');
    const nextSrc='ui/images/'+photos[slide]+'.png';
    if(prevImage && delta!==0 && prevSlide!==slide) {
      prevImage.src='ui/images/'+photos[prevSlide]+'.png';
      image.classList.remove('hero-fade');
      void image.offsetWidth;
      image.src=nextSrc;
      image.classList.add('hero-fade');
    } else {
      image.src=nextSrc;
      if(prevImage) prevImage.src=nextSrc;
    }
    image.alt=photoTitle(slide);
    $('#photo-label').innerHTML=photos.map((name,i)=>`<button aria-label="${photoTitle(i)}" data-photo="${i}" aria-pressed="${i===slide}"></button>`).join('');
    if($('#lightbox')) {
      $('#lightbox img').src=image.src;
      $('#lightbox img').alt=image.alt;
      $('#lightbox figcaption').textContent=`${slide+1} / 4　${image.alt}`;
      document.querySelectorAll('[data-thumb]').forEach(b=>b.setAttribute('aria-pressed',Number(b.dataset.thumb)===slide));
    }
    if(delta!==0) resetHeroTimer();
  }
  $('#intro')?.addEventListener('mouseenter',()=>{heroPaused=true; clearInterval(heroTimer); heroTimer=null;});
  $('#intro')?.addEventListener('mouseleave',()=>{heroPaused=false; resetHeroTimer();});
  $('#intro')?.addEventListener('focusin',()=>{heroPaused=true; clearInterval(heroTimer); heroTimer=null;});
  $('#intro')?.addEventListener('focusout',()=>{heroPaused=false; resetHeroTimer();});
  function gallery(){
    popup(translate('Thư viện ảnh','Photo gallery'),`<figure id="lightbox">
      <img alt=""><figcaption aria-live="polite"></figcaption>
      <button data-slide="-1" aria-label="Ảnh trước">${icon('left')}</button>
      <button data-slide="1" aria-label="Ảnh tiếp theo">${icon('right')}</button>
    </figure><div class="thumbnails">${photos.map((name,i)=>`<button data-thumb="${i}"><img src="ui/images/${name}.png" alt="${photoTitle(i)}"></button>`).join('')}</div>`);
    changePhoto(0);
  }
  function roomFacts(type){
    return `<div class="facts"><span>${icon('area')}${type.area} m²</span><span>${icon('people')}${type.capacity} ${translate('khách','guests')}</span><span>${icon('bed')}${type.bedLabel}</span></div>`;
  }
  function searchFields(){
    const t=translate;
    const item=(symbol,title,value)=>`${icon(symbol)}<span>${title}<strong>${value}</strong></span>${icon('down')}`;
    $('[data-date="in"]').innerHTML=item('calendar',t('Nhận phòng','Check-in'),prettyDate(dateIn.value,lang));
    $('[data-date="out"]').innerHTML=item('calendar',t('Trả phòng','Check-out'),prettyDate(dateOut.value,lang));
    const children=options.child+options.baby;
    const guests=children ? roomSummary() : `${options.adult} ${t('người lớn','adults')} · ${options.quantity} ${t('phòng','rooms')}`;
    $('#party').innerHTML=item('people',t('Khách và phòng','Guests & rooms'),guests);
    $('#room-search .gold').innerHTML=icon('search')+t('Tìm phòng','Find rooms');
    $('#smart').innerHTML=`<span>${icon('clock')}${t('Nhận phòng từ','Check-in from')} ${escape(state.settings.checkIn)}</span><span>${icon('cup')}${t('Đã bao gồm bữa sáng','Breakfast included')}</span><span>${icon('wifi')}${t('Wi-Fi miễn phí','Free Wi-Fi')}</span>`;
  }
  // Only dates and occupancy are kept in this tab. Personal details stay in the form.
  const draftKey='stellarys-stay';
  function rememberStay(type=null) {
    try { sessionStorage.setItem(draftKey,JSON.stringify({type,options,checkIn:dateIn.value,checkOut:dateOut.value})); } catch {}
  }
  function restoreStay() {
    try {
      const draft=JSON.parse(sessionStorage.getItem(draftKey));
      if (!draft || draft.checkIn<dateIn.min || draft.checkIn>dateIn.max) return;
      for (const key of Object.keys(options)) {
        const value=draft.options[key];
        if (typeof options[key]==='boolean' ? typeof value==='boolean' :
          Number.isInteger(value) && value>=(['adult','quantity'].includes(key)?1:0) && value<=(key==='quantity'?6:24)) options[key]=value;
      }
      dateIn.value=draft.checkIn;
      dateOut.value=draft.checkOut;
      updateCheckOutDate();
      guestCount.value=Math.ceil((options.adult+options.child+options.baby)/options.quantity);
      if (Object.hasOwn(roomTypes,draft.type) && ['#dat-phong','#dang-nhap','#dang-ky'].includes(location.hash)) selectedTypeId=draft.type;
    } catch {}
  }

  const row = (key, value) => `<div class="between"><span>${key}</span><strong>${value}</strong></div>`;
  const action = (href, label, cls='gold') => `<a class="${cls}" href="#${href}">${label}</a>`;

  const guestName = () => state.adminRole?'':profile.name||'';
  const options = {adult:2, baby:0, child:0, quantity:1, work:false, pet:false};
  let lang = 'vi', tab = 'all', selectedBooking, deskStatus = 'PENDING';
  const translate = (vi,en) => lang === 'vi' ? vi : en;
  const roomSummary = () => translate(`${options.adult} người lớn · ${options.child+options.baby} trẻ em · ${options.quantity} phòng`, `${options.adult} adults · ${options.child+options.baby} children · ${options.quantity} rooms`);
  const message = msg => `<p class="notice" role="status">${escape(msg)}</p>`;
  const field = (title,name,type='text',value='', extra='required') => `<label>${title}<input name="${name}" type="${type}" value="${escape(value)}" ${extra}></label>`;

  function header() {
    const t = translate;
    $('#mast').innerHTML=`<button data-do="navigation" aria-controls="hotel-links" aria-expanded="false" aria-label="Menu">${icon('menu')}</button>
      ${brand()}<nav id="hotel-links">
      ${action('phong',t('Phòng nghỉ','Rooms'),'')}
      <button data-do="gallery">${t('Thư viện ảnh','Gallery')}</button>
      ${action('booking-policy',t('Thông tin lưu trú','Stay information'),'')}
      ${action('tai-khoan',t('Đơn của tôi','My stays'),'')}
      </nav>
      <div class="inline user">
        <button type="button" class="wifi-btn" data-do="wifi-qr" aria-label="${t('Kết nối Wi-Fi qua mã QR','Connect via Wi-Fi QR')}" title="${t('Quét QR để thử đặt phòng trên điện thoại cùng Wi-Fi','Scan QR to test booking on local Wi-Fi')}">${icon('wifi')} <span>QR</span></button>
        <div class="lang-menu">
          <button type="button" class="lang-trigger" data-do="lang" aria-haspopup="listbox" aria-expanded="false" aria-label="${t('Ngôn ngữ','Language')}">${icon('globe')} <span>${t('VI','EN')}</span> ${icon('down')}</button>
          <div class="lang-dropdown" role="listbox" hidden>
            <div class="lang-dropdown-head">${t('Chọn ngôn ngữ','Select language')}</div>
            ${['vi','en'].map((id,i)=>`<button type="button" class="lang-option${lang===id?' active':''}" role="option" aria-selected="${lang===id}" data-language="${id}"><img src="ui/images/${i?'uk':'vietnam'}.svg" alt=""><span class="lang-meta"><strong>${i?'English':'Tiếng Việt'}</strong><small>${i?'United Kingdom':'Việt Nam'}</small></span><span class="lang-check" aria-hidden="true">${lang===id?'✓':''}</span></button>`).join('')}
          </div>
        </div>
        ${state.signedIn?`<details class="profile"><summary>${icon('account')}<span>${escape(profile.name)}</span>${icon('down')}</summary>
          <div>${action('tai-khoan',t('Đơn của tôi','My stays'),'')}${state.adminRole?action(portal(),'Vận hành',''):''}
          <button data-do="password">Đổi mật khẩu</button><button data-do="logout">${t('Đăng xuất','Sign out')}</button></div></details>`:
        `<a href="#dang-nhap">${icon('account')}<span>${t('Đăng nhập','Sign in')}</span></a>`}
        ${state.adminRole?action(portal(),'Vận hành'):action('phong',t('Đặt phòng','Book now'))}
      </div>`;
    $('#mast nav a[href="'+(['#phong','#booking-policy','#tai-khoan'].includes(location.hash)?location.hash:'#trang-chu')+'"]')?.setAttribute('aria-current','page');
    $('#foot').className = state.signedIn ? 'light' : 'dark';
    $('#foot').innerHTML = `<div class="wrap">${state.signedIn ? '' : `<div class="between call"><div><h2>Stellarys Hotel & Retreat</h2><p>Thành phố Hồ Chí Minh, Việt Nam</p></div>${action('phong','Khám phá phòng')}</div>`}
      <div class="footgrid"><div>${brand()}<p>Stellarys Hotel & Retreat</p></div>
      <div><b>Khám phá</b><a href="#phong">Phòng nghỉ</a><a href="#trai-nghiem">Giờ nhận và trả phòng</a><a href="#uu-dai">Thông tin lưu trú</a></div>
      <div><b>Hỗ trợ</b><a href="#booking-policy">Chính sách lưu trú</a><a href="#tai-khoan">Đơn của tôi</a><a href="#vai-tro">Cổng nhân viên ↗</a></div>
      ${state.signedIn ? '' : '<div><b>Dành cho bạn</b><a href="#dang-nhap">Tài khoản của tôi</a><a href="#dang-ky">Đăng ký</a></div>'}</div>
      <small class="between">© 2026 Stellarys Hotel. Mọi quyền được bảo lưu.<a href="#booking-policy">Điều khoản sử dụng</a></small></div>`;
  }

  function closeLangMenu() {
    const trigger=$('#mast .lang-trigger');
    const menu=$('#mast .lang-dropdown');
    if(trigger) trigger.setAttribute('aria-expanded','false');
    if(menu) menu.hidden=true;
  }
  async function openWifiQr(selectedUrl='') {
    try {
      const qs=selectedUrl?'?url='+encodeURIComponent(selectedUrl):'';
      const info=await api('local-network'+qs);
      const optionsHtml=info.interfaces.map(item=>`<option value="${escape(item.url)}"${item.url===info.activeUrl?' selected':''}>${escape(item.name)} — ${escape(item.address)}</option>`).join('');
      popup(translate('Kết nối Wi-Fi cục bộ (QR)','Local Wi-Fi Connection (QR)'),`<div class="wifi-qr-box stack">
        <p>${translate('Quét mã QR bằng điện thoại hoặc máy trạm dùng chung mạng Wi-Fi để thử đặt phòng trực tiếp với cơ sở dữ liệu cục bộ.','Scan this QR code from any phone or device on the same Wi-Fi to test booking against the local database.')}</p>
        <div class="qr-frame">${info.qrSvg}</div>
        <div class="qr-url-row">
          <input type="text" id="qr-url-input" readonly value="${escape(info.activeUrl)}" aria-label="URL">
          <button type="button" class="gold" data-do="copy-qr-url">${translate('Sao chép','Copy')}</button>
        </div>
        ${info.interfaces.length>1?`<label class="qr-iface-label">${translate('Chọn card mạng Wi-Fi / LAN','Select Wi-Fi / LAN interface')}<select id="qr-interface-select">${optionsHtml}</select></label>`:''}
        <div class="soft qr-note">
          <strong>${translate('Cơ sở dữ liệu cục bộ','Local database')}:</strong> <code>${escape(info.dbPath)}</code><br>
          ${translate('Mọi đơn đặt phòng từ điện thoại sẽ đồng bộ ngay lập tức về máy chủ này. Nếu điện thoại chưa vào được, hãy kiểm tra Windows Firewall cho phép cổng '+info.port+'.','All bookings from other devices sync immediately to this local server. If unreachable, allow port '+info.port+' in Windows Firewall.')}
        </div>
      </div>`);
      const sel=$('#qr-interface-select');
      if(sel) sel.onchange=()=>openWifiQr(sel.value);
    } catch(err) {
      popup(translate('Kết nối Wi-Fi cục bộ','Local Wi-Fi Connection'),`<p>${escape(err.message||'Không thể tải mã QR cục bộ.')}</p>`);
    }
  }
  function popup(title, body) {
    dialog.innerHTML = `<div class="stack"><div class="between"><h2 id="room-dialog-title">${title}</h2><button class="outline" data-do="close">Đóng</button></div>${body}</div>`;
    dialog.showModal();
  }
  function guests() {
    const counter = (name,title,hint,min) => `<div class="between"><div><b>${title}</b><p>${hint}</p></div><div class="inline">
      <button type="button" class="outline" data-step="-1" aria-label="Giảm ${title}">−</button>
      <input aria-label="${title}" name="${name}" type="number" min="${min}" max="${name==='quantity'? 6 : 24}" value="${options[name]}" required>
      <button type="button" class="outline" data-step="1" aria-label="Tăng ${title}">+</button></div></div>`;
    popup('Khách & tùy chọn', `<form class="stack" id="guests"><p>Chọn số khách cho kỳ nghỉ của bạn.</p>
      ${counter('adult','Người lớn','Từ 12 tuổi • tính giá người lớn',1)}
      ${counter('baby','Trẻ dưới 6 tuổi','Miễn phí khi ngủ chung giường',0)}
      ${counter('child','Trẻ từ 6–11 tuổi','Ngủ chung miễn phí • phụ thu ăn sáng',0)}
      <div class="soft">Tuổi được tính tại ngày nhận phòng<p>Trẻ 6–11 tuổi có thể phụ thu bữa sáng 150.000–400.000 đ/bé/đêm. Tất cả khách được tính vào sức chứa phòng.</p></div>
      ${counter('quantity','Phòng','Số phòng cần đặt',1)}
      ${tripChecks()}<div class="soft">Phụ phí đề xuất • cần khách sạn xác nhận<p>Đến 5 kg: 150.000 đ/con/đêm<br>Trên 5–15 kg: 300.000 đ/con/đêm<br>Trên 15 kg: liên hệ trước khi đặt.</p></div>
      <div class="soft">Động vật hỗ trợ: miễn phí<p>Vui lòng thông báo trước để khách sạn hỗ trợ.</p></div>
      <button class="gold">Áp dụng lựa chọn</button></form>`);
    const form = $('#guests');
    form.oninput = () => form.elements.quantity.setCustomValidity('');
    form.onsubmit = e => {
      e.preventDefault();
      const data = new FormData(e.target);
      if (Number(data.get('quantity')) > Number(data.get('adult'))) {
        form.elements.quantity.setCustomValidity('Mỗi phòng cần ít nhất một người lớn.');
        form.reportValidity();
        return;
      }
      for (const key in options) options[key] = typeof options[key]==='boolean' ? data.has(key) : Number(data.get(key));
      dialog.close();
      renderRooms();
    };
  }
  const tripChecks = () => ['work','pet'].map((key,i)=>`<label class="inline"><input type="checkbox" name="${key}" ${options[key]?'checked':''}>${i?'Mang thú cưng':'Đi công tác'}</label>`).join('');
  const filterChoices = (name,choices,type='radio') => Object.entries(choices).map(([key,title])=>`<label class="inline"><input type="${type}" name="${name}" value="${key}" ${key==='all'?'checked':''}>${title}</label>`).join('');
  function filters() {
    $('#filters').innerHTML = `<h3>Bộ lọc</h3><p>Lọc theo giá và tiện nghi.</p>
      <b>Ngân sách mỗi đêm</b>${filterChoices('budget',{all:'Tất cả mức giá',low:'Dưới 900.000 đ'})}
      <b>Hạng phòng</b>${filterChoices('category',{all:'Tất cả hạng phòng',...Object.fromEntries(Object.entries(catalog).map(([id,v])=>[id,v[0]]))})}
      <b>Chuyến đi của bạn</b><div class="stack trip"></div><small>Động vật trợ giúp không được xem là vật nuôi.</small>
      <b>Tiện nghi</b>${filterChoices('amenity',{breakfast:'Bữa sáng đi kèm',balcony:'Ban công riêng',pool:'Hướng hồ bơi',bath:'Bồn tắm'},'checkbox')}
      <button type="button" class="text-button" data-do="reset">Xóa bộ lọc</button>`;
  }

  function renderRooms() {
    const t = translate;
    guestCount.value = Math.ceil((options.adult+options.baby+options.child)/options.quantity);
    searchFields();
    document.querySelectorAll('.trip').forEach(el=>el.innerHTML=tripChecks());
    const dates = selectedDates();
    const f = new FormData($('#filters'));
    const count = f.getAll('amenity').length + Number(f.get('budget')!=='all') + Number(f.get('category')!=='all');
    const toggle = $('#toggle-filters');
    toggle.textContent = (toggle.getAttribute('aria-expanded')==='true'?'Ẩn bộ lọc':'Bộ lọc')+(count?' ('+count+')':'');
    const results = Object.entries(roomTypes).filter(([id,type])=> !searched ||
      (availableRooms(id,dates).length>=options.quantity && (f.get('category')==='all'||f.get('category')===id)
       && (f.get('budget')==='all'||type.price<900000) && f.getAll('amenity').every(a=>type.amenities.includes(a))));
    if(searched) results.sort(([,a],[,b])=>($('#sort').value==='desc'?-1:1)*(a.price-b.price));
    rememberStay();
    $('#result-count').textContent = dates.error || `${results.length} ${t('hạng phòng phù hợp','matching rooms')}`;
    $('#search-title p').textContent = `${displayDate(dates.checkIn)} – ${displayDate(dates.checkOut)} · ${roomSummary()}`;
    $('#guest-rooms').innerHTML = results.map(([id,type])=>{
      const total=quoteStay(type,dates).total*options.quantity;
      return `<article class="stay">
        <button class="room-photo" data-room-type="${id}" aria-label="${t('Xem','View')} ${type.name}"><img loading="lazy" src="${type.image}" alt="${type.name}"></button>
        <div class="stack"><small class="view">${type.view}</small>
        <h3>${type.name}</h3>${roomFacts(type)}
        ${searched?`<span class="green">${availableRooms(id,dates).length} ${t('phòng trống','rooms available')} · ${t('Bao gồm bữa sáng','Breakfast included')}</span>`:''}
        <div class="between"><div><strong class="rate">${money(type.price)}</strong> <small>/ ${t('đêm','night')}</small>
          ${searched?`<p>${money(total)} · ${dates.nights} ${t('đêm','night(s)')} · ${options.quantity} ${t('phòng','rooms')}</p>`:''}</div>
          <button class="gold room-link" data-room-type="${id}">${searched?t('Chọn phòng','Select'):t('Xem phòng','View room')} ${icon('right')}</button></div></div></article>`;
    }).join('') || `<div class="soft stack"><h3>Không tìm thấy phòng phù hợp</h3><p>${dates.error || 'Thử thay đổi ngày lưu trú, số khách hoặc hạng phòng.'}</p><div class="inline"><button class="outline" data-do="reset">Xóa bộ lọc</button><button class="gold" data-date="in">Đổi ngày</button></div></div>`;
  }

  function findRoom(id) {
    return rooms.find((room) => room.id === id);
  }

  function paymentDetail(booking) {
    if (booking.status === 'CANCELED') return '';
    const balance=booking.total-booking.paid;
    if(!balance) return 'Đã thanh toán '+money(booking.total);
    if(booking.paid) return 'Đã thu '+money(booking.paid)+' · Còn lại '+money(balance);
    return (booking.depositAmount?'Cần cọc '+money(booking.depositAmount)+' · ':'')+'Chưa thanh toán';
  }
  function renderFloorPlan(typeId, type) {
    const bedName = typeId === 'single' ? 'Giường đơn' : 'Giường đôi';
    const beds = Array.from({ length: type.beds }, () => `
      <div class="plan-furniture"><div class="plan-bed" aria-hidden="true"></div><span>${bedName}</span></div>`).join('');
    const services = typeId === 'family' ? '<div class="plan-wet">Nhà vệ sinh</div><div class="plan-wet plan-shower">Phòng tắm</div>' : '<div class="plan-wet">Vệ sinh<br>và tắm</div>';
    return `<figure class="room-plan">
      <figcaption><strong>Sơ đồ bố trí</strong><span>Minh họa, không theo tỷ lệ</span></figcaption>
      <div class="plan-map plan-${typeId}">
        <div class="plan-bedroom"><p>Khu ngủ</p><div class="plan-beds">${beds}</div></div>
        <div class="plan-services">${services}</div>
        <div class="plan-entry">Cửa vào</div>
      </div>
    </figure>`;
  }


  function auth(register) {
    const password = (name,title) => `<label>${title}<span class="password"><input name="${name}" type="password" required minlength="8" placeholder="Tối thiểu 8 ký tự" autocomplete="${register?'new-password':'current-password'}"><button type="button" data-do="show">Hiện</button></span></label>`;
    $('#auth').innerHTML = `<header class="between">${brand()}<a href="#trang-chu">Về trang chủ ↗</a></header>
    <div class="auth-grid"><aside><small>STELLARYS · SÀI GÒN</small><h2>${register?'Stellarys Suite':'Deluxe Garden'}</h2></aside>
    <form class="stack" id="member"><small>${register?'GIA NHẬP STELLARYS':'KHÔNG GIAN THÀNH VIÊN'}</small>
    <h1>${register?(setupKey?'Tạo tài khoản chủ khách sạn':'Tạo tài khoản'):'Chào mừng trở lại'}</h1>
    <p>${register?'Dùng email và mật khẩu từ 8 ký tự.':'Dùng email của bạn để quản lý kỳ nghỉ hoặc vào ca làm việc.'}</p>
    ${register?field('Họ và tên','name'):''}${field('Email','email','email',profile.email)}${password('pass','Mật khẩu')}
    ${register?password('repeat','Xác nhận mật khẩu')+'<label class="inline"><input type="checkbox" required>Tôi đồng ý với điều khoản sử dụng.</label>':'<div class="between"><label class="inline"><input name="remember" type="checkbox">Ghi nhớ đăng nhập</label><button type="button" data-do="forgot">Quên mật khẩu?</button></div>'}
    <button class="gold">${register?'Tạo tài khoản':'Đăng nhập'}</button><hr>
    <div class="between">${register?'Bạn đã có tài khoản? <a href="#dang-nhap">Đăng nhập</a>':'Bạn chưa có tài khoản? <a href="#dang-ky">Đăng ký ngay</a>'}</div>
</form></div>
    <small class="between">© 2026 Stellarys Hotel. Mọi quyền được bảo lưu.<a href="#booking-policy">Điều khoản sử dụng</a></small>`;
    $('#member').onsubmit = e => {
      e.preventDefault();
      const f = new FormData(e.target);
      if (register && f.get('pass')!==f.get('repeat')) return popup('Kiểm tra mật khẩu','Hai mật khẩu chưa khớp.');
      send(register?'register':'login',{name:f.get('name'),email:f.get('email'),password:f.get('pass'),
        remember:f.has('remember'),setup:register?setupKey:undefined},()=>{
        e.target.reset();
        if(state.adminRole) {
          dateIn.value=dateIn.min;
          dateOut.value=dateInput(1);
          updateCheckOutDate();
        }
        guestNotice='Đăng nhập thành công. Chào mừng '+guestName()+' trở lại Stellarys!';
        location.hash=state.adminRole?portal():(selectedTypeId?'dat-phong':'trang-chu');
      });
    };
  }

  function checkout() {
    if (!state.signedIn) { location.replace('#dang-nhap'); return; }
    const type = roomTypes[selectedTypeId], dates = selectedDates();
    if(!type || !dates.valid || availableRooms(selectedTypeId,dates).length<options.quantity) {
      $('#page').innerHTML = '<p class="warm">Vui lòng chọn lại phòng và ngày lưu trú.</p>'+action('phong','Tìm phòng');
      return;
    }
    const {total,depositAmount,balance} = quoteStay(type,dates);
    const qty = options.quantity;
    $('#page').innerHTML = `<small><a href="#phong">Phòng & hạng phòng</a> / ${type.name} / Đặt phòng</small>
      <h1>Hoàn tất kỳ nghỉ của bạn</h1><b>1. Chọn phòng　 —　 2. Thông tin đặt phòng　 —　 3. Xác nhận</b>
      <form class="checkout" id="reserve">
      <div class="stack"><div class="box stack"><h3>Thông tin khách đặt phòng</h3><p>Kiểm tra thông tin để khách sạn có thể liên hệ với bạn.</p>
      <div class="duo">${field('Họ và tên *','name','text',guestName())}${field('Số điện thoại *','phone','tel','','required pattern="[0-9 +]{8,18}"')}</div>
      ${field('Email *','email','email',state.adminRole?'':profile.email)}
      <label class="inline"><input type="checkbox" name="other">Tôi đặt cho người khác</label>
      <div hidden id="visitor-box">${field('Tên khách lưu trú','visitor','text','','disabled')}</div></div>
      <div class="box stack"><h3>Khách đi cùng & loại giá</h3>${roomSummary()} · ${options.pet?'Có':'Không'} mang thú cưng
      <a href="#phong" class="text-button">Chỉnh sửa khách & tùy chọn →</a>
      <div class="soft">${options.work?'Giá công tác • cần xác nhận thông tin công ty':'Giá tiêu chuẩn'}<p>Các ưu đãi và phụ phí đề xuất chưa áp dụng vào tổng tiền.</p></div>
      ${options.work?field('Tên công ty và mã số thuế','company'):''}${options.pet?field('Số thú cưng và cân nặng từng con','pets'):''}</div>
      <div class="box stack"><h3>Cá nhân hóa kỳ nghỉ</h3>${field('Thời gian đến dự kiến','arrival','time',state.settings.checkIn)}
      ${field('Yêu cầu đặc biệt (không bắt buộc)','note','text','','maxlength="250"')}<p>Yêu cầu tùy thuộc vào tình trạng phòng khi nhận.</p></div>
      <div class="box stack"><h3>Thanh toán</h3>${['Thanh toán tại khách sạn','Chuyển khoản ngân hàng','Thẻ thanh toán'].map((v,i)=>`<label class="inline"><input type="radio" name="payment" value="${v}" ${i===0?'checked':''}>${v}</label>`).join('')}
      <p>Lễ tân xác nhận sau khi nhận tiền. Website không thu tiền trực tuyến. Đặt trước từ 7 ngày cần cọc 20%, phần còn lại trả khi nhận phòng.</p></div>
      <div class="box stack"><h3>Thông tin cần biết</h3>Nhận phòng từ ${escape(state.settings.checkIn)} · Trả phòng trước ${escape(state.settings.checkOut)}
      <p>Mang theo giấy tờ tùy thân của tất cả khách lưu trú.</p><b>Trẻ em & thú cưng</b><p>Trẻ từ 12 tuổi tính giá người lớn. Động vật hỗ trợ không tính phụ phí.</p>
      <b>Trả phòng sớm</b><p>Mức hoàn tiền đề xuất phụ thuộc thời điểm báo trước và số đêm chưa sử dụng.</p>
      <a class="text-button" target="_blank" rel="noopener" href="#booking-policy">Xem chính sách lưu trú & biểu phí chi tiết ↗</a></div></div>
      <aside class="box stack"><img src="${type.image}" alt=""><h3>${type.name}</h3><p>${type.area} m² · ${type.bedLabel} · ${type.view}</p><hr>
      ${row('Nhận phòng',displayDate(dates.checkIn))}${row('Trả phòng',displayDate(dates.checkOut))}${row('Thời gian',dates.nights+' đêm')}${row('Số lượng',qty+' phòng')}<hr>
      ${row(money(type.price)+' × '+dates.nights+' đêm × '+qty,money(total*qty))}
      ${row('Cần đặt cọc',money(depositAmount*qty))}${row('Trả khi nhận phòng',money(balance*qty))}
      <h3>${row('Tổng cộng',money(total*qty))}</h3><hr>
      <div class="soft">${qty>1?'Mỗi phòng có một mã đặt phòng riêng.':'Không có phụ phí bổ sung trong đơn này.'}</div>
      <p>Bằng việc đặt phòng, bạn đồng ý với chính sách lưu trú của khách sạn.</p>
      <button class="gold">${depositAmount?'Đặt phòng · cần cọc 20%':'Xác nhận đặt phòng'}</button></aside></form>`;
    const form = $('#reserve');
    form.elements.other.onchange = e => {
      $('#visitor-box').hidden = form.elements.visitor.disabled = !e.target.checked;
      form.elements.visitor.required = e.target.checked;
    };
    form.onsubmit = e => {
      e.preventDefault();
      if(!state.signedIn) return;
      const data=Object.fromEntries(new FormData(form));
      send('bookings',{...data,...options,type:selectedTypeId,checkIn:dates.checkIn,checkOut:dates.checkOut,
        quotedTotal:total*qty,quotedDeposit:depositAmount*qty},({groupId})=>{
        rememberStay();
        selectedTypeId=null;
        guestNotice='';
        tab='all';
        location.hash='xac-nhan/'+groupId;
      });
    };
  }

  function orderCard(item,detail=false) {
    const room = findRoom(item.roomId), type = roomTypes[room.typeId];
    const pending = item.status==='PENDING' && !item.paid;
    return `<article class="stack box">${detail?`<h3>Mã đặt phòng: ${escape(item.code)}</h3><hr>`:''}
      <div class="order"><img src="${type.image}" alt=""><div class="stack"><b class="green">${escape(item.code)} · ${bookingLabels[item.status]}</b>
      <h3>${type.name} · ${room.roomNumber}</h3>${displayDate(item.checkIn)} – ${displayDate(item.checkOut)} · ${item.guests} khách
      <p>${escape(item.guestName)} · ${escape(item.payment || 'Thanh toán tại khách sạn')}</p></div>
      ${detail?'':`<div class="stack"><h3>${money(item.total)}</h3>${action('chi-tiet/'+item.code,'Xem chi tiết')}
      ${pending?`<button class="text-button" data-cancel="${escape(item.code)}">Hủy đặt phòng</button>`:action('phong','Đặt lại','text-button')}</div>`}</div>
      ${detail?`<hr>${(item.charges||[]).map(c=>row(escape(c.label),money(c.amount))).join('')}${row('Tổng chi phí lưu trú',money(item.total))}<p>${paymentDetail(item)}</p><p>${escape(item.preferences)} ${escape(item.note)}</p>`:''}</article>`;
  }

  function account(hash) {
    const items = state.bookings.filter(b=>b.isGuest).reverse();
    if(!state.signedIn) {
      $('#page').innerHTML = '<h1>Kỳ nghỉ của tôi</h1>'+action('dang-nhap','Đăng nhập')+action('dang-ky','Tạo tài khoản','text-button');
      return;
    }
    if(hash.includes('/')) {
      const [page,key] = hash.split('/');
      const group = items.filter(b=>page==='xac-nhan'?b.group===key:b.code===key);
      $('#page').innerHTML = `<div class="stack confirmation">${page==='xac-nhan' && group.length && group.every(b=>b.status==='PENDING')?`<div class="notice stack"><b>ĐẶT PHÒNG THÀNH CÔNG</b><h1>Kỳ nghỉ của bạn đã sẵn sàng!</h1><p>Cảm ơn ${escape(guestName())}. Đơn đã được lưu. Bạn có thể xem lại trong mục Đơn của tôi.</p></div>`:''}
        ${group.map(b=>orderCard(b,true)).join('') || 'Không tìm thấy đơn.'}
        <div class="box stack"><h3>Hẹn gặp bạn tại Stellarys</h3>Nhận phòng từ ${escape(state.settings.checkIn)} · Trả phòng trước ${escape(state.settings.checkOut)}<p>Vui lòng xuất trình mã đặt phòng cùng giấy tờ tùy thân tại lễ tân.</p></div>
        <div class="inline">${action('tai-khoan','Xem đơn của tôi')}${action('trang-chu','Về trang chủ','outline')}</div></div>`;
      return;
    }
    const tabs = {all:'Tất cả',...bookingLabels};
    $('#page').innerHTML = `<small>Tài khoản / Đơn của tôi</small><div class="between"><h1>Kỳ nghỉ của tôi</h1><button class="outline" data-do="password">Đổi mật khẩu</button></div><p>Theo dõi, quản lý và tìm lại những chuyến đi của bạn.</p>
      ${guestNotice?message(guestNotice):''}<div class="inline">${Object.entries(tabs).map(([key,title])=>`<button class="${tab===key?'gold':'outline'}" data-tab="${key}">${title} (${items.filter(i=>key==='all'||i.status===key).length})</button>`).join('')}</div>
      ${items.filter(i=>tab==='all'||i.status===tab).map(i=>orderCard(i)).join('') || '<p>Chưa có đơn trong mục này.</p>'}
      <div class="box between">Bạn cần hỗ trợ về kỳ nghỉ của bạn?${action('booking-policy','Chính sách lưu trú →','text-button')}</div>`;
  }


  const badge = (label, variant = '') => `<span class="status-badge ${variant}">${escape(label)}</span>`;
  const panel = (heading, body) => `<section class="operations-panel"><h2>${heading}</h2>${body}</section>`;


  function renderAssignments() {
    const floors = Array.from(new Set(rooms.map((room) => room.floor)));
    const groups = floors.map((floor) => {
      const floorRooms = rooms.filter((room) => room.floor === floor);
      const rows = floorRooms.map((room) => {
        const assignee = state.assignments[room.id];
        const options = Object.entries(housekeepers).map(([id, name]) =>
          `<option value="${id}"${id === assignee ? ' selected' : ''}>${escape(name)}</option>`).join('');
        const status = roomStatus(room);
        return `<label class="assignment-room"><span><strong>Phòng ${room.roomNumber}</strong>${badge(roomLabels[status], status)}</span>
          <select name="${room.id}" aria-label="Nhân viên vệ sinh phòng ${room.roomNumber}"><option value=""${assignee ? '' : ' selected'}>Chưa phân công</option>${options}</select></label>`;
      }).join('');
      return `<details class="assignment-floor" data-floor="${floor}"${openAssignmentFloors.has(floor) ? ' open' : ''}>
        <summary><strong>Tầng ${floor}</strong><span>${floorRooms.length} phòng</span></summary><div class="assignment-rooms">${rows}</div></details>`;
    }).join('');
    return ops.bulk()+panel('Phân công theo phòng', `<form id="cleaning-assignments" class="assignment-form">
      <p>Thông báo sau khi khách trả phòng sẽ gửi cho nhân viên được giao phòng đó.</p>
      <div class="assignment-floors">${groups}</div>
      <div class="assignment-footer"><button class="primary-button" type="submit">Lưu phân công</button></div>
    </form>`);
  }


  const countStatus = status => state.bookings.filter(b=>b.status===status).length;
  const countRooms = status => rooms.filter(r=>roomStatus(r)===status).length;
  const todayCount = key => state.bookings.filter(b=>b[key]===dateInput() && b.status!=='CANCELED').length;
  const metrics = values => `<div class="metric-grid">${Object.entries(values).map(([k,v])=>`<div><span>${k}</span><strong>${v}</strong></div>`).join('')}</div>`;
  const exportButton = '<button class="outline" data-do="print">Xuất báo cáo</button>';
  function dashboard() {
    if(state.adminRole==='manager') return ops.shift();
    const today = dateInput(), month = today.slice(0,7);
    const monthly = state.bookings.filter(b=>b.status!=='CANCELED' && b.checkIn.startsWith(month));
    const paid = state.bookings.filter(b=>b.status==='CHECKED_OUT' && b.closed?.startsWith(month));
    const revenue = day => paid.reduce((sum,b)=>sum+(+b.closed.slice(-2)<=day?b.total:0),0);
    const end = +today.slice(-2), total = revenue(end);
    const used = countRooms('OCCUPIED'), ratio = Math.round(100*used/rooms.length);
    const days = Array.from({length:Math.min(7,end)},(_,i)=>Math.ceil(end*(i+1)/Math.min(7,end)));
    return `<div class="between tools">Tháng ${month.slice(5)} / ${month.slice(0,4)} ${exportButton}</div>
      ${metrics({'Doanh thu tháng':money(total),'Đơn nhận phòng trong tháng':monthly.length,'Công suất hiện tại':ratio+'%','Đơn chờ nhận':countStatus('PENDING')})}
      <div class="dash">${panel('Doanh thu lũy kế tháng '+month.slice(5),`<h2>${money(total)}</h2>
        ${total ? `<div class="chart">${days.map(d=>`<div><small>${+(revenue(d)/1e6).toFixed(2)}</small><i style="height:${total?revenue(d)*150/total:0}px"></i><small>${d}/${month.slice(5)}</small></div>`).join('')}</div>` : `<div class="empty-month"><h3>Chưa có doanh thu tháng này</h3>
          <p>Doanh thu sẽ hiển thị sau khi lễ tân hoàn tất trả phòng.</p>
          <div class="inline">${ops.btn('new','Tạo đặt phòng','gold')}${action('quan-tri/rooms','Xem sơ đồ phòng','outline')}</div></div>`}
        ${total?'<p>Đơn vị triệu đồng · Tính theo ngày trả phòng thực tế của đơn đã hoàn tất.</p>':''}`)}
        ${panel('Đơn đặt phòng',`<div class="stack"><h2>${state.bookings.length}</h2>${Object.entries(bookingLabels).map(([key,value])=>row(value,countStatus(key))).join('')}${action('quan-tri/bookings','Xem tất cả đơn','outline')}</div>`)}</div>
      <div class="duo">${panel('Hiện trạng phòng',`<div class="stack"><h2>${used} / ${rooms.length} phòng đang sử dụng</h2><progress max="100" value="${ratio}"></progress>${row('Sẵn sàng',countRooms('EMPTY'))}${row('Cần dọn',countRooms('NEEDS_CLEANING'))}</div>`)}
      ${panel('Hoạt động hôm nay',`<div class="stack">${row('Khách đến',todayCount('checkIn'))}${row('Khách đi',todayCount('checkOut'))}${row('Đang lưu trú',countStatus('CHECKED_IN'))}</div>`)}</div>`;
  }

  function desk() {
    const sortKey=deskStatus==='PENDING'?'checkIn':'checkOut';
    const list = state.bookings.filter(b=>b.status===deskStatus).sort((a,b)=>a[sortKey].localeCompare(b[sortKey]));
    const current = list.find(b=>b.code===selectedBooking) || list[0];
    const entering = deskStatus==='PENDING';
    const room = current && findRoom(current.roomId);
    const title = entering?'nhận phòng':'trả phòng';
    return `${metrics({'Khách đến hôm nay':todayCount('checkIn'),'Khách đi hôm nay':todayCount('checkOut'),'Phòng đang sử dụng':countRooms('OCCUPIED')+' / '+rooms.length,'Phòng sẵn sàng':countRooms('EMPTY')})}
      <div class="desk"><section class="box stack"><div class="inline">${['PENDING','CHECKED_IN'].map((status,i)=>`<button data-desk="${status}" class="${status===deskStatus?'gold':'outline'}">${i?'Trả':'Nhận'} phòng　${countStatus(status)}</button>`).join('')}</div>
      <input type="search" class="lookup" placeholder="Tìm tên khách, mã đặt phòng…">
      ${list.map(b=>`<button class="between pick ${b===current?'warm':''}" data-pick="${escape(b.code)}"><span><b>${escape(b.guestName)}</b><small>${escape(b.code)} · ${roomTypes[findRoom(b.roomId).typeId].name} · ${b.guests} khách</small></span>${displayDate(entering?b.checkIn:b.checkOut)}</button>`).join('') || '<p>Chưa có đơn trong mục này.</p>'}<p id="no-desk" hidden>Không tìm thấy khách phù hợp.</p></section>
      <aside class="box stack"><h3>Chi tiết ${title}</h3>${current?`<h2>${escape(current.guestName)}</h2>${escape(current.code)} · ${current.guests} khách<hr>
      ${row('Nhận phòng',displayDate(current.checkIn))}${row('Trả phòng',displayDate(current.checkOut))}${row('Hạng phòng',roomTypes[room.typeId].name)}
      <div class="soft">Phòng được phân<h3>${room.roomNumber} · Tầng ${room.floor}</h3>${roomLabels[roomStatus(room)]}</div>
      ${row('Tổng tiền',money(current.total))}<p>${paymentDetail(current)}</p>
      <p>${escape([current.arrival,current.preferences,current.note].filter(Boolean).join(' · '))}</p>
      ${ops.btn('booking:'+current.code,entering?'Chi tiết · Đổi phòng':'Chi tiết · Thêm dịch vụ')}
      <b>Đối chiếu giấy tờ và thanh toán</b>
      <p>${escape(current.phone)} · ${escape(current.email)} · ${escape(current.payment)}</p>
      ${entering&&current.depositAmount&&!current.paid?`<button class="outline" data-deposit="${current.code}">Xác nhận đã thu cọc ${money(current.depositAmount)}</button>`:''}
      ${entering&&(current.checkIn>dateInput()||current.checkOut<=dateInput()||roomStatus(room)!=='EMPTY')?'<p class="soft">Chưa đúng ngày nhận hoặc phòng chưa sẵn sàng.</p>':`<button class="gold" data-process="${escape(current.code)}">Xác nhận ${title}</button>`}`:'Chưa chọn đơn'}</aside></div>
      ${panel('Trả phòng hôm nay',state.bookings.filter(b=>b.status==='CHECKED_IN'&&b.checkOut===dateInput()).map(b=>row(escape(b.guestName),`<button class="gold" data-process="${escape(b.code)}">Hoàn tất trả phòng</button>`)).join('')||'Chưa có đơn đến hạn.') }`;
  }

  function reservations() {
    return `
      ${metrics({'Tổng đơn':state.bookings.length,'Chờ nhận phòng':countStatus('PENDING'),'Khách đến hôm nay':todayCount('checkIn'),'Khách đi hôm nay':todayCount('checkOut')})}
      <div class="box stack"><h3>Danh sách đặt phòng</h3><div class="inline">
      ${Object.entries({all:'Tất cả',...bookingLabels}).map(([key,label])=>`<button class="status-badge ${key}" aria-pressed="${key==='all'}" data-filter="${key}">${label}　${key==='all'?state.bookings.length:countStatus(key)}</button>`).join('')}</div>
      <div class="inline tools"><input type="search" class="lookup" placeholder="Tìm mã đơn, tên, số điện thoại…"><input aria-label="Ngày lưu trú" type="date" id="stay-date"><select id="class-filter"><option value="">Tất cả hạng phòng</option>${Object.entries(roomTypes).map(([id,r])=>`<option value="${id}">${r.name}</option>`).join('')}</select></div>
      ${renderBookings()}</div>`;
  }

  function filterBookings() {
    const normalize=value=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replaceAll('đ','d').trim();
    const key = normalize($('.lookup').value);
    document.querySelectorAll('.pick').forEach(el=>el.hidden=!normalize(el.textContent).includes(key));
    if($('.desk')) {
      const visible = $('.pick:not([hidden])');
      $('#no-desk').hidden = !!visible || !$('.pick');
      $('.desk aside').hidden = !$('.pick.warm:not([hidden])');
    }
    const day = $('#stay-date')?.value, category = $('#class-filter')?.value;
    document.querySelectorAll('tr[data-code]').forEach(el=>{
      const b = state.bookings.find(b=>b.code===el.dataset.code);
      el.hidden = !normalize(el.textContent).includes(key) ||
        ($('.lookup').dataset.status && $('.lookup').dataset.status!=='all' && b.status!==$('.lookup').dataset.status) ||
        (day && (day<b.checkIn || day>b.checkOut)) || (category && findRoom(b.roomId).typeId!==category);
    });
    if($('#empty-results')) $('#empty-results').hidden=!!$('tr[data-code]:not([hidden])');
  }

  function renderBookings(showActions = true) {
    const active = state.bookings.slice().reverse().map((booking) => {
      const action = booking.status==='CHECKED_IN'?'Chi tiết lưu trú':'Chi tiết';
      return `<tr role="row" data-code="${escape(booking.code)}">
        <th scope="row" role="rowheader" class="booking-code">${ops.btn('booking:'+booking.code,escape(booking.code),'text-button')}<small>${booking.source==='WALK_IN'?'Tại quầy':'Trực tuyến'}</small></th>
        <td role="cell" class="booking-guest"><span class="booking-label" aria-hidden="true">Khách</span>${escape(booking.guestName)}<small>${escape(booking.phone)}</small></td>
        <td role="cell" class="booking-room"><span class="booking-label" aria-hidden="true">Phòng</span>${escape(findRoom(booking.roomId)?.roomNumber || '—')}</td>
        <td role="cell" class="booking-dates"><span class="booking-label" aria-hidden="true">Ngày lưu trú</span>${displayDate(booking.checkIn)} – ${displayDate(booking.checkOut)}</td>
        <td role="cell" class="booking-status">${badge(bookingLabels[booking.status], booking.status)}</td>
        ${showActions ? `<td role="cell" class="booking-payment"><span class="booking-label" aria-hidden="true">Thanh toán</span><strong>${formatMoney.format(booking.total)}</strong><small>${paymentDetail(booking)}</small></td>
        <td role="cell" class="booking-action${action ? '' : ' booking-action-empty'}">${action ? `<button type="button" class="text-button table-action" data-op="booking:${escape(booking.code)}">${action}</button>` : '—'}</td>` : ''}
      </tr>`;
    }).join('');
    return panel('Danh sách đặt phòng', `<div class="table-scroll" role="region" aria-label="Bảng đặt phòng" tabindex="0"><table class="booking-table" role="table"><thead role="rowgroup"><tr role="row"><th scope="col">Mã đơn</th><th scope="col">Khách</th><th scope="col">Phòng</th><th scope="col">Ngày lưu trú</th><th scope="col">Trạng thái</th>${showActions ? '<th scope="col">Thanh toán</th><th scope="col">Thao tác</th>' : ''}</tr></thead><tbody role="rowgroup">${active}</tbody></table></div><p id="empty-results" ${active?'hidden':''}>${active?'Không có đơn phù hợp với bộ lọc.':'Chưa có đơn đặt phòng. Chọn “Tạo đặt phòng” để thêm đơn đầu tiên.'}</p>`);
  }


  function renderStaff() {
    return panel('Tạo tài khoản nhân viên',`<form id="new-staff" class="operations-form">
      ${field('Họ và tên','name')}${field('Email','email','email')}${field('Mật khẩu ban đầu','password','password','','required minlength="8" autocomplete="new-password"')}
      <label>Vai trò<select name="role">${['receptionist','housekeeping','manager'].map(id=>`<option value="${id}">${roles[id].name}</option>`).join('')}</select></label>
      <button class="gold">Tạo tài khoản</button></form>`)+panel('Nhân viên',`<div class="stack">${state.staff.map(u=>`<div class="between"><span>${escape(u.name)} · ${roles[u.role].name}<small>${escape(u.email)}</small></span><button class="outline" data-staff="${u.id}" data-active="${!u.isActive}">${u.isActive?'Khóa tài khoản':'Mở khóa'}</button></div>`).join('')||'Chưa có nhân viên.'}</div>`);
  }
  function rates(){
    if(!canAccess('assignments')) return '';
    return panel('Giá mỗi đêm',`<div class="trio">${Object.entries(roomTypes).map(([id,t])=>`<form class="stack" data-rate="${id}">${field(t.name+' (đ)','price','number',t.price,'required min="1000" max="100000000"')}<button class="outline">Lưu giá</button></form>`).join('')}</div>`);
  }

  const renderSettings = () => panel('Thông tin lưu trú', `<form id="operations-settings" class="operations-form">
    <label>Tên khách sạn<input name="name" required maxlength="80" value="${escape(state.settings.name)}"></label>
    <label>Giờ nhận phòng<input name="checkIn" type="time" required value="${escape(state.settings.checkIn)}"></label>
    <label>Giờ trả phòng<input name="checkOut" type="time" required value="${escape(state.settings.checkOut)}"></label>
    <button class="primary-button" type="submit">Lưu cấu hình</button></form>`);

  const navIcons={overview:'grid',rooms:'bed',bookings:'calendar',desk:'account',housekeeping:'mark',assignments:'people',reports:'area',staff:'people',settings:'clock',rates:'bed',cashier:'calendar'};
  function renderOperations(section) {
    const role=roles[state.adminRole];
    const titles={overview:state.adminRole==='manager'?'Điều hành ca':'Tổng quan kinh doanh',bookings:'Quản lý đặt phòng',desk:'Nhận và trả phòng',
      housekeeping:state.housekeeperId?'Công việc của tôi':'Buồng phòng',cashier:'Sổ thu trong ngày',reports:'Báo cáo kinh doanh',rates:'Giá phòng theo đêm'};
    const links={...sectionLabels};
    if(state.adminRole==='manager') links.overview='Điều hành ca';
    if(state.housekeeperId) links.housekeeping='Việc của tôi';
    $('#admin-view').dataset.role=state.adminRole;
    $('.operations-sidebar .logo').textContent=state.settings.name;
    $('#admin-hotel-name').textContent=new Date(dateInput()).toLocaleDateString('vi-VN',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
    $('#admin-identity').innerHTML=`<span class="avatar">${escape(profile.name.slice(0,1))}</span><div>${escape(profile.name)}<small>${escape(profile.email)}</small></div>`;
    $('#staff-role').textContent=role.name;
    const cleaningCount=rooms.filter(room=>hasCleaningTask(room)&&ownsCleaningTask(room)).length;
    $('#admin-nav').innerHTML=role.sections.map(item=>`<a href="#quan-tri/${item}"${item===section?' aria-current="page"':''}>${icon(navIcons[item])}${links[item]}${item==='housekeeping'&&cleaningCount?`<span class="nav-count">${cleaningCount}</span>`:''}</a>`).join('');
    ops=window.createHotelOps({state,rooms,roomTypes,roomStatus,findRoom,roomLabels,bookingLabels,housekeepers,
      dateInput,displayDate,money,escape,icon,action,row,panel,popup,send,saved,badge,metrics,canAccess,processReservation,
      ui:opView,current:()=>state,reopen:code=>ops.handle('booking:'+code),rerender:route,
      setDesk:status=>{deskStatus=status;selectedBooking=null;}});
    const sections={overview:dashboard,rooms:ops.board,bookings:reservations,desk,housekeeping:ops.tasks,
      assignments:renderAssignments,reports:ops.reports,cashier:()=>ops.payments(dateInput()),rates,staff:renderStaff,settings:renderSettings};
    const quick=['bookings','desk','rooms'].includes(section)&&!state.housekeeperId;
    const buttons=quick?ops.btn('new','＋ Tạo đặt phòng','gold'):section==='housekeeping'&&canAccess('assignments')?action('quan-tri/assignments','Phân công'):'';
    $('#admin-content').innerHTML=`<header class="operations-title between"><div><h1>${titles[section]||links[section]}</h1></div>
      <div class="inline">${section==='bookings'||section==='cashier'?ops.btn('print','In danh sách'):''}${buttons}</div></header>
      ${operationsNotice?`<p id="operations-notice" class="reservation-notice" role="status" tabindex="-1">${escape(operationsNotice)}</p>`:''}${sections[section]()}`;
  }

  function route() {
    $('#auth').hidden = true;
    dialog.close();
    const hash = location.hash.slice(1);
    const adminRoute = hash.startsWith('quan-tri/');
    const role = Object.hasOwn(roles, state.adminRole) ? roles[state.adminRole] : null;
    if(hash==='vai-tro'||hash==='chon-nhan-vien'||(adminRoute&&!role?.sections)){
      location.replace('#'+(state.signedIn?portal():'dang-nhap'));
      return;
    }
    const section = hash.split('/')[1];
    if (adminRoute && !role.sections.includes(section)) { location.replace(`#quan-tri/${role.sections[0]}`); return; }
    $('#guest-view').hidden = adminRoute;
    $('#admin-view').hidden = !adminRoute;
    if(adminRoute) renderOperations(section);
    else showGuest(hash);
  }

  function processReservation(code,deposit=false) {
    const item=state.bookings.find(b=>b.code===code);
    if(!item) return;
    const action=deposit?'deposit':item.status==='PENDING'?'checkin':'checkout';
    const amount=deposit?item.depositAmount:item.total-item.paid;
    const title=deposit?'Ghi nhận cọc':action==='checkin'?'Nhận phòng':'Trả phòng';
    const room=findRoom(item.roomId).roomNumber;
    if(action==='checkin' && (item.checkIn>dateInput() || item.checkOut<=dateInput() || roomStatus(findRoom(item.roomId))!=='EMPTY')){
      popup('Chưa thể nhận phòng','Kiểm tra ngày lưu trú và trạng thái vệ sinh phòng trước khi thu tiền.');
      return;
    }
    if(!confirm(title+' '+room+' · '+item.guestName+'?'+(amount?' Xác nhận đã thu '+money(amount)+'.':''))) return;
    send('bookings/'+code+'/'+action,{expected:{roomId:item.roomId,total:item.total,paid:item.paid}},()=>saved(action==='checkout'?'Đã trả phòng '+room+' và chuyển sang Cần dọn.':title+' thành công · '+code));
  }

  function updateCheckOutDate() {
    dateOut.min = dateIn.value ? new Date(Date.parse(dateIn.value) + dayLength).toISOString().slice(0, 10) : '';
    dateOut.max = dateIn.value ? new Date(Date.parse(dateIn.value) + 30*dayLength).toISOString().slice(0,10) : '';
    if (dateOut.value < dateOut.min || dateOut.value > dateOut.max) dateOut.value = dateOut.min;
  }


  function showGuest(hash) {
    const authPage = ['dang-nhap','dang-ky'].includes(hash);
    $('#auth').hidden = !authPage;
    $('#guest-view').hidden = authPage;
    if(authPage) return auth(hash==='dang-ky');
    $('#guest-view').classList.toggle('resort-home',['','trang-chu','hang-phong','trai-nghiem','uu-dai','tim-phong'].includes(hash));
    header();
    const policy = hash==='booking-policy';
    const page = ['tai-khoan','dat-phong','chi-tiet','xac-nhan'].includes(hash.split('/')[0]);
    $('#policy').hidden = !policy;
    $('#page').hidden = !page;
    $('#browse').hidden = page || policy;
    if(page) return hash==='dat-phong'?checkout():account(hash);
    if(policy) return;
    selectedTypeId = null;
    searched = hash==='phong';
    $('#browse').classList.toggle('searching',searched);
    $('#welcome').hidden = searched || !guestNotice;
    $('#welcome').innerHTML = message(guestNotice);
    $('#intro h1').innerHTML=translate('Nghỉ giữa <em>Sài Gòn</em>','A stay in <em>Saigon</em>');
    $('#intro a').innerHTML=translate('Khám phá phòng nghỉ','Explore rooms')+icon('down');
    $('#all-photos').innerHTML=icon('grid')+translate('Xem ảnh','Photos');
    $('#intro [data-slide="-1"]').innerHTML=icon('left');
    $('#intro [data-slide="1"]').innerHTML=icon('right');
    changePhoto(0);
    resetHeroTimer();
    $('#room-title h2').textContent=translate('Chọn phòng cho kỳ nghỉ','Find your room');
    $('#search-title h1').textContent=translate('Phòng còn trống','Available rooms');
    $('#arrival-time').textContent='từ '+state.settings.checkIn;
    $('#departure-time').textContent='trước '+state.settings.checkOut;
    renderRooms();
    if(hash==='hang-phong') $('#listing').scrollIntoView();
    if(['trai-nghiem','uu-dai','tim-phong'].includes(hash)) (document.getElementById(hash)||$('#room-search')).scrollIntoView();
  }

  filters();
  $('#toggle-filters').onclick = event => {
    const button=event.currentTarget;
    button.setAttribute('aria-expanded',String(button.getAttribute('aria-expanded')!=='true'));
    renderRooms();
  };
  $('#room-search').onsubmit = e => {
    e.preventDefault();
    if(searched) renderRooms();
    else location.hash='phong';
  };
  dateIn.addEventListener('change',updateCheckOutDate);
  $('#browse').onchange = e=>{
    if(['work','pet'].includes(e.target.name)) options[e.target.name] = e.target.checked;
    renderRooms();
  };
  $('#admin-content').onchange=e=>{
    const key={'report-period':'month','room-status':'status','room-floor':'floor'}[e.target.id];
    if(key && (key!=='month'||(e.target.value&&e.target.validity.valid))){
      opView[key]=e.target.value;
      route();
    }
  };
  $('#admin-content').oninput = e=>{
    if(e.target.matches('.lookup,#stay-date,#class-filter')) filterBookings();
  };
  document.addEventListener('keydown',e=>{
    if(dialog.open && $('#lightbox') && ['ArrowLeft','ArrowRight'].includes(e.key)) changePhoto(e.key==='ArrowLeft'?-1:1);
    if(e.key==='Escape') {
      $('#mast [data-do="navigation"]')?.setAttribute('aria-expanded','false');
      $('.profile')?.removeAttribute('open');
      closeLangMenu();
    }
  });
  document.addEventListener('click', e=>{
    if(!e.target.closest('.profile') || e.target.closest('.profile button,.profile a')) $('.profile')?.removeAttribute('open');
    if(!e.target.closest('.lang-menu')) closeLangMenu();
    if(!e.target.closest('[data-do="navigation"]')) $('#mast [data-do="navigation"]')?.setAttribute('aria-expanded','false');
    const button = e.target.closest('button');
    if(!button) return;
    const d = button.dataset;
    if(d.do==='print') window.print();
    if(d.do==='sync'){
      if(!$('#admin-content form[data-edited]')||confirm('Bỏ các thay đổi chưa lưu để tải dữ liệu mới?')) location.reload();
      return;
    }
    if(d.do==='navigation'){
      button.setAttribute('aria-expanded',String(button.getAttribute('aria-expanded')!=='true'));
      return;
    }
    if(d.do==='gallery') { gallery(); return; }
    if('photo' in d || 'thumb' in d) { changePhoto(Number(d.photo??d.thumb)-slide); return; }
    if(d.date) {
      bookingDateLimits();
      calendar({start:dateIn,end:dateOut,part:d.date,lang,popup,apply(from,to){
        dateIn.value=from;
        dateOut.value=to;
        updateCheckOutDate();
        dialog.close();
        renderRooms();
      }});
      return;
    }
    if(d.op && !$('#admin-view').hidden) { ops.handle(d.op); return; }
    if(d.slide) { changePhoto(Number(d.slide)); return; }
    if(d.step) {
      $('#guests').elements.quantity.setCustomValidity('');
      const input = button.parentElement.querySelector('input');
      input.stepUp(Number(d.step));
    }
    if(d.do==='show') {
      const input = button.previousElementSibling;
      input.type = input.type==='password'?'text':'password';
      button.textContent = input.type==='password'?'Hiện':'Ẩn';
    }
    if(d.do==='forgot') popup('Khôi phục tài khoản','Liên hệ người quản trị máy chủ để xác minh danh tính và đặt lại mật khẩu.');
    if(d.do==='password'){
      popup('Đổi mật khẩu',`<form id="change-pass" class="stack">${field('Mật khẩu hiện tại','current','password')}${field('Mật khẩu mới','password','password','','required minlength="8"')}<button class="gold">Lưu mật khẩu</button></form>`);
      $('#change-pass').onsubmit=event=>{
        event.preventDefault();
        send('password',Object.fromEntries(new FormData(event.target)),()=>{dialog.close(); popup('Tài khoản','Đã thay đổi mật khẩu.');});
      };
    }
    if(d.staff && confirm('Xác nhận thay đổi trạng thái tài khoản nhân viên?')) send('staff/status',{id:d.staff,active:d.active==='true'},()=>saved('Đã cập nhật nhân viên.'));
    if(d.deposit) processReservation(d.deposit,true);
    if(d.do==='close') dialog.close();
    if(d.do==='guests') guests();
    if(d.do==='wifi-qr') { openWifiQr(); return; }
    if(d.do==='copy-qr-url') {
      const input=$('#qr-url-input');
      if(input) {
        navigator.clipboard?.writeText(input.value).catch(()=>{ input.select(); document.execCommand('copy'); });
        button.textContent=translate('Đã sao chép ✓','Copied ✓');
        setTimeout(()=>{ button.textContent=translate('Sao chép','Copy'); },1800);
      }
      return;
    }
    if(d.do==='lang') {
      const menu=button.nextElementSibling;
      const open=menu.hidden;
      button.setAttribute('aria-expanded',String(open));
      menu.hidden=!open;
      return;
    }
    if(d.language) {
      lang=d.language;
      document.documentElement.lang=lang;
      closeLangMenu();
      header();
      if(!$('#browse').hidden) showGuest(location.hash.slice(1));
    }
    if(d.do==='reset') {
      options.work=options.pet=false;
      filters();
      $('#sort').value='asc';
      renderRooms();
    }
    if(d.do==='logout') send('logout',{},()=>{ try { sessionStorage.removeItem(draftKey); } catch {} location.hash='trang-chu'; location.reload(); });
    if(d.roomType) {
      if(state.housekeeperId) return popup('Tài khoản buồng phòng',action(portal(),'Xem việc được giao'));
      selectedTypeId=d.roomType;
      const type=roomTypes[selectedTypeId];
      const dates=selectedDates();
      const canBook=availableRooms(selectedTypeId,dates).length>=options.quantity;
      const quote=quoteStay(type,dates);
      popup(type.name,`<div class="room-preview">
        <img src="${type.image}" alt="${type.name}">
        <div class="stack">
        ${roomFacts(type)}
        <p>${type.view} · ${type.description}</p>
        <p>${type.amenities.map(k=>({breakfast:'Bữa sáng',balcony:'Ban công riêng',pool:'Hướng hồ bơi',bath:'Bồn tắm'})[k]).join(' · ')} · Wi-Fi miễn phí</p>
        <details><summary>Xem sơ đồ phòng</summary>${renderFloorPlan(selectedTypeId,type)}</details>
        <hr>${row(displayDate(dates.checkIn)+' – '+displayDate(dates.checkOut),dates.nights+' đêm')}
        <p>${roomSummary()}</p>
        ${canBook?`${row('Tổng tiền',money(quote.total*options.quantity))}
          ${row('Tiền cọc',quote.depositAmount?money(quote.depositAmount*options.quantity):'Không cần cọc')}
          <button class="gold" data-do="book">${state.signedIn?'Tiếp tục đặt phòng':'Đăng nhập để đặt phòng'}</button>`:
          `<p>${dates.error||'Phòng này chưa phù hợp với ngày hoặc số khách đã chọn.'}</p>`}
        <button class="text-button" data-do="adjust">Đổi ngày hoặc số khách →</button></div></div>`);
    }
    if(d.do==='adjust') { selectedTypeId=null; dialog.close(); $('#room-search').scrollIntoView({block:'center'}); $('#party').focus({preventScroll:true}); }
    if(d.do==='book') { rememberStay(selectedTypeId); dialog.close(); location.hash=state.signedIn?'dat-phong':'dang-nhap'; }
    if(d.tab) { tab=d.tab; account('tai-khoan'); }
    if(d.cancel && state.signedIn && confirm('Hủy đặt phòng '+d.cancel+'?')) {
      send('bookings/'+d.cancel+'/cancel',{},()=>{
        guestNotice='Đã hủy đặt phòng '+d.cancel;
        account('tai-khoan');
      });
    }
    if(d.filter) {
      $('.lookup').dataset.status=d.filter;
      document.querySelectorAll('[data-filter]').forEach(el=>el.setAttribute('aria-pressed',el===button));
      filterBookings();
    }
    if(d.desk||d.pick) {
      const query=d.pick?$('.lookup').value:'';
      deskStatus=d.desk||deskStatus;
      selectedBooking=d.pick;
      renderOperations('desk');
      $('.lookup').value=query;
      filterBookings();
    }
  });


  $('#admin-content').addEventListener('click',event=>{
    const code=event.target.closest('[data-process]')?.dataset.process;
    if(code) processReservation(code);
  });
  $('#admin-content').addEventListener('input',event=>{
    if(event.target.form) event.target.form.dataset.edited='1';
  });
  $('#admin-content').addEventListener('submit',event=>{
    event.preventDefault();
    const form=event.target;
    const data=Object.fromEntries(new FormData(form));
    if(form.id==='cleaning-assignments'){
      openAssignmentFloors=new Set(Array.from(form.querySelectorAll('.assignment-floor[open]'),el=>Number(el.dataset.floor)));
      const changes=Object.entries(data).filter(([id,worker])=>(state.assignments[id]||'')!==worker)
        .map(([id,worker])=>({id,worker,previous:state.assignments[id]||''}));
      send('assignments',{changes},()=>saved('Đã lưu phân công vệ sinh.'));
    } else if(form.dataset.cleaningRoom){
      const id=form.dataset.cleaningRoom;
      send('cleaning',{id,...data,previous:roomStatus(findRoom(id))},()=>{
        $('#handover-announcement').hidden=true;
        saved('Phòng '+findRoom(id).roomNumber+' · '+roomLabels[data.status]);
      });
    } else if(form.id==='operations-settings') send('settings',data,()=>saved('Đã lưu cấu hình.'));
    else if(form.id==='new-staff') send('staff',data,()=>saved('Đã tạo tài khoản nhân viên.'));
    else if(form.dataset.rate) send('rates',{type:form.dataset.rate,price:Number(data.price)},()=>saved('Đã lưu giá phòng.'));
  });

  async function start() {
    applyState(await api('state'));
    restoreStay();
    window.addEventListener('hashchange',()=>{
      operationsNotice='';
      $('#handover-announcement').hidden=true;
      window.scrollTo({top:0,behavior:'instant'});
      route();
    });
    route();
    document.body.hidden=false;
    setInterval(refresh,5000);
    window.addEventListener('focus',refresh);
  }
  start().catch(err=>{
    console.error(err);
    document.body.hidden=false;
    document.body.innerHTML='<main class="wrap stack"><h1>Chưa kết nối được máy chủ</h1><a href="/" class="gold">Thử lại</a></main>';
  });
})();
