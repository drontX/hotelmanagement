(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const rooms = window.hotelRooms;
  const roomTypes = structuredClone(window.hotelRoomTypes);
  const dateIn = $('#check-in');
  const dateOut = $('#check-out');
  const guestCount = $('#guest-count');
  const dialog = $('#room-dialog');
  const confirmDialog = $('#confirm-dialog');
  const backToTop = $('#back-to-top');
  let revealObserver = null;

  function askConfirm({ title, message: body, confirmText, cancelText, danger = false }) {
    const t = translate;
    return new Promise((resolve) => {
      if (!confirmDialog) { resolve(true); return; }
      confirmDialog.innerHTML = `<form method="dialog" class="stack confirm-box">
        <h3 id="confirm-dialog-title">${escape(title || t('Xác nhận','Confirm'))}</h3>
        <p>${escape(body || '')}</p>
        <div class="inline confirm-actions">
          <button type="submit" class="outline" value="cancel">${escape(cancelText || t('Hủy','Cancel'))}</button>
          <button type="submit" class="${danger ? 'danger-btn' : 'gold'}" value="ok">${escape(confirmText || t('Xác nhận','Confirm'))}</button>
        </div>
      </form>`;
      const done = (result) => {
        confirmDialog.removeEventListener('close', onClose);
        confirmDialog.removeEventListener('click', onBackdrop);
        resolve(result);
      };
      const onClose = () => done(confirmDialog.returnValue === 'ok');
      const onBackdrop = (ev) => { if (ev.target === confirmDialog) confirmDialog.close('cancel'); };
      confirmDialog.addEventListener('close', onClose);
      confirmDialog.addEventListener('click', onBackdrop);
      confirmDialog.returnValue = 'cancel';
      confirmDialog.showModal();
      confirmDialog.querySelector(danger ? '[value="cancel"]' : '[value="ok"]')?.focus();
    });
  }

  function syncHeaderScroll() {
    const bar = $('#guest-view .line');
    if (bar) bar.classList.toggle('scrolled', window.scrollY > 56);
    if (backToTop) backToTop.hidden = $('#guest-view').hidden || window.scrollY < 480;
  }

  function setupReveal() {
    const targets = document.querySelectorAll('#listing, #trai-nghiem, #amenities, #reviews, #contact-map');
    if (!targets.length) return;
    if (revealObserver) { revealObserver.disconnect(); revealObserver = null; }
    if (reducedMotion() || !('IntersectionObserver' in window) || searched) {
      targets.forEach(el => { el.classList.remove('reveal'); el.classList.add('revealed'); });
      return;
    }
    revealObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('revealed');
          revealObserver?.unobserve(entry.target);
        }
      }
    }, { threshold: 0.08 });
    const vh = window.innerHeight || 900;
    targets.forEach(el => {
      const rect = el.getBoundingClientRect();
      if (rect.top < vh * 0.96) {
        el.classList.remove('reveal');
        el.classList.add('revealed');
      } else {
        el.classList.remove('revealed');
        el.classList.add('reveal');
        revealObserver.observe(el);
      }
    });
  }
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
  const sectionLabels = { overview: 'Tổng quan', rooms: 'Sơ đồ phòng', calendar: 'Lịch phòng', bookings: 'Đặt phòng', desk: 'Nhận / trả phòng', members: 'Thẻ thành viên', housekeeping: 'Buồng phòng', assignments: 'Phân công vệ sinh', shifts: 'Ca trực', rates: 'Hạng phòng & Phòng', cashier: 'Sổ thu', reports: 'Báo cáo', marketing: 'Ưu đãi & Phản hồi', staff: 'Nhân sự', settings: 'Cài đặt' };

  const roles = {
    guest: { title: 'Guest', name: 'Khách lưu trú', description: 'Xem phòng, đặt phòng và tra cứu đơn của bạn.' },
    manager: { title: 'Manager', name: 'Quản lý', description: 'Phân công vệ sinh, theo dõi vận hành và xem báo cáo.', sections: ['overview', 'rooms', 'calendar', 'bookings', 'desk', 'members', 'housekeeping', 'assignments', 'shifts', 'rates', 'cashier', 'reports', 'marketing'] },
    receptionist: { title: 'Receptionist', name: 'Lễ tân', description: 'Quản lý đặt phòng, nhận phòng và trả phòng cho khách.', sections: ['bookings', 'desk', 'members', 'rooms', 'calendar', 'shifts', 'cashier'] },
    housekeeping: { title: 'Housekeeping', name: 'Nhân viên vệ sinh', description: 'Nhận thông báo và cập nhật những phòng được phân công.', sections: ['housekeeping', 'rooms', 'shifts'] },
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
  const opView={month:dateInput().slice(0,7),floor:'',status:'',jobs:'all',calStart:dateInput(),shiftWeekStart:dateInput(),memberFilter:'all'};
  let ops;
  let searched=false, guestNotice='', operationsNotice='', selectedTypeId=null;
  let openAssignmentFloors=new Set([1]);
  let busy=false, revision=0, previousState='';
  let seenBookingCodes=null;
  const setupKey = location.hash.startsWith('#thiet-lap/') ? location.hash.split('/')[1] : '';
  if(setupKey) history.replaceState(null,'','#dang-ky');

  function playChime() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if(!AC) return;
      const ctx = new AC();
      const now = ctx.currentTime;
      [880, 1174.66].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.12);
        gain.gain.setValueAtTime(0.001, now + idx * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.12 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.12 + 0.35);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(now + idx * 0.12); osc.stop(now + idx * 0.12 + 0.36);
      });
    } catch {}
  }

  function showToast(title, detail, bookingCode='') {
    const stack = $('#toast-stack');
    if(!stack) return;
    const item = document.createElement('div');
    item.className = 'toast-card';
    item.innerHTML = `<div class="toast-body"><strong>${escape(title)}</strong><p>${escape(detail)}</p></div>
      <div class="toast-actions">${bookingCode?`<button type="button" class="gold" data-toast-booking="${escape(bookingCode)}">Xem đơn</button>`:''}<button type="button" class="outline" data-toast-close="1" aria-label="Đóng">×</button></div>`;
    stack.appendChild(item);
    setTimeout(()=>item.remove(), 9000);
  }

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
    if(Array.isArray(s.rooms) && s.rooms.length) {
      rooms.splice(0, rooms.length, ...s.rooms);
    }
    const defaultGallery = {
      single:['ui/images/garden.png','ui/images/resort.png','ui/images/pool.png'],
      double:['ui/images/pool.png','ui/images/resort.png','ui/images/garden.png'],
      family:['ui/images/suite.png','ui/images/pool.png','ui/images/resort.png','ui/images/garden.png']
    };
    for(const t of s.types) {
      if(!roomTypes[t.id]) roomTypes[t.id] = {name:t.name,image:'ui/images/resort.png',view:'',amenities:['breakfast'],beds:1,bedLabel:t.bedLabel||'King',area:t.area||30,description:t.description||''};
      const imgs = Array.isArray(t.images) && t.images.length ? t.images : (defaultGallery[t.id] || [roomTypes[t.id].image]);
      Object.assign(roomTypes[t.id],{
        name:t.name||roomTypes[t.id].name,price:t.price,
        weekendRate:t.weekendRate||t.price,holidayRate:t.holidayRate||t.price,
        capacity:t.capacity,
        area:t.area||roomTypes[t.id].area,bedLabel:t.bedLabel||roomTypes[t.id].bedLabel,
        description:t.description||roomTypes[t.id].description,images:imgs,image:imgs[0]||roomTypes[t.id].image
      });
    }
    if(seenBookingCodes===null) seenBookingCodes = new Set((s.bookings||[]).map(b=>b.code));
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
      const incoming = ['owner','manager','receptionist'].includes(state.adminRole)
        ? (s.bookings||[]).filter(b=>!seenBookingCodes.has(b.code) && b.status==='PENDING')
        : [];
      for(const b of (s.bookings||[])) seenBookingCodes.add(b.code);
      if(incoming.length) {
        playChime();
        for(const b of incoming.slice(0,3)) {
          const rm = (s.rooms||rooms).find(r=>r.id===b.roomId);
          showToast('Đơn đặt phòng mới · '+b.code, `${b.guestName} · Phòng ${rm?.roomNumber||'—'} (${displayDate(b.checkIn)} – ${displayDate(b.checkOut)})`, b.code);
        }
      }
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

  const vietnamHolidays = new Set(['01-01','04-30','05-01','09-02']);
  function nightlySubtotal(type, dates) {
    const base = type.price;
    const wk = type.weekendRate && type.weekendRate > 0 ? type.weekendRate : base;
    const hol = type.holidayRate && type.holidayRate > 0 ? type.holidayRate : base;
    if (!dates.checkIn || (wk === base && hol === base)) return { baseSubtotal: base * dates.nights, weekendNights: 0, holidayNights: 0 };
    const startMs = Date.parse(dates.checkIn + 'T00:00:00Z');
    let baseSubtotal = 0, weekendNights = 0, holidayNights = 0;
    for (let i = 0; i < dates.nights; i++) {
      const d = new Date(startMs + i * dayLength);
      const md = d.toISOString().slice(5, 10);
      const dow = d.getUTCDay();
      if (vietnamHolidays.has(md)) { baseSubtotal += hol; holidayNights++; }
      else if (dow === 5 || dow === 6) { baseSubtotal += wk; weekendNights++; }
      else { baseSubtotal += base; }
    }
    return { baseSubtotal, weekendNights, holidayNights };
  }

  function quoteStay(type, dates) {
    const { baseSubtotal, weekendNights, holidayNights } = nightlySubtotal(type, dates);
    const stayRate = dates.nights >= 30 ? 0.25 : dates.nights >= 7 ? 0.15 : 0;
    const workRate = options.work ? 0.10 : 0;
    const autoRate = Math.max(stayRate, workRate);
    const autoDiscount = Math.round(baseSubtotal * autoRate);
    const afterAuto = baseSubtotal - autoDiscount;
    const vCode = (options.voucher || '').trim().toUpperCase();
    const vObj = (state?.vouchers || []).find(v => v.code === vCode && dates.nights >= (v.minNights || 1));
    const voucherDiscount = vObj
      ? (vObj.type === 'percent' ? Math.round(afterAuto * vObj.value / 100) : Math.min(vObj.value, Math.round(afterAuto * 0.5)))
      : 0;
    const afterVoucher = Math.max(0, afterAuto - voucherDiscount);
    const maxPtsPerRoom = Math.floor((afterVoucher * 0.3) / 1000);
    const availPerRoom = (!state?.adminRole && profile?.points > 0) ? Math.floor((options.redeemPoints || 0) / Math.max(1, options.quantity)) : 0;
    const redeemedPoints = Math.min(Math.max(0, availPerRoom), maxPtsPerRoom);
    const pointsDiscount = redeemedPoints * 1000;
    const petRate = options.pet ? (options.petTier === 'medium' ? 300000 : options.petTier === 'small' ? 150000 : 0) : 0;
    const petSurcharge = petRate * dates.nights;
    const discountAmount = autoDiscount + voucherDiscount + pointsDiscount;
    const total = Math.max(0, baseSubtotal - discountAmount + petSurcharge);
    const depositAmount = dates.requiresDeposit ? Math.round(total * depositRate) : 0;
    return { baseSubtotal, weekendNights, holidayNights, autoRate, autoDiscount, voucherDiscount, voucherCode: vObj ? vObj.code : '', maxPtsPerRoom, redeemedPoints, pointsDiscount, petSurcharge, discountAmount, total, depositAmount, balance: total - depositAmount };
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
  function setHeroPaused(paused) {
    heroPaused = paused;
    const intro = $('#intro');
    if (intro) intro.classList.toggle('hero-paused', paused);
    if (paused) { clearInterval(heroTimer); heroTimer = null; }
    else resetHeroTimer();
  }
  $('#intro')?.addEventListener('mouseenter', () => setHeroPaused(true));
  $('#intro')?.addEventListener('mouseleave', () => setHeroPaused(false));
  $('#intro')?.addEventListener('focusin', () => setHeroPaused(true));
  $('#intro')?.addEventListener('focusout', () => setHeroPaused(false));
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
  const options = {adult:2, baby:0, child:0, quantity:1, work:false, pet:false, petTier:'none', voucher:'', redeemPoints:0};
  let lang = (()=>{ try { return localStorage.getItem('stellarys-lang')==='en'?'en':'vi'; } catch { return 'vi'; } })();
  document.documentElement.lang = lang;
  let tab = 'all', selectedBooking, deskStatus = 'PENDING';
  const translate = (vi,en) => lang === 'vi' ? vi : en;
  const bookingLabel = status => {
    const en = { PENDING: 'Pending check-in', CHECKED_IN: 'Checked in', CHECKED_OUT: 'Checked out', CANCELED: 'Canceled' };
    return lang === 'en' ? (en[status] || status) : (bookingLabels[status] || status);
  };
  const roomSummary = () => translate(`${options.adult} người lớn · ${options.child+options.baby} trẻ em · ${options.quantity} phòng`, `${options.adult} adults · ${options.child+options.baby} children · ${options.quantity} rooms`);
  const message = msg => `<p class="notice" role="status">${escape(msg)}</p>`;
  const field = (title,name,type='text',value='', extra='required') => `<label>${title}<input name="${name}" type="${type}" value="${escape(value)}" ${extra}></label>`;

  function header() {
    const t = translate;
    $('#mast').innerHTML=`<button data-do="navigation" aria-controls="hotel-links" aria-expanded="false" aria-label="Menu">${icon('menu')}</button>
      ${brand()}<nav id="hotel-links">
      ${action('phong',t('Phòng nghỉ','Rooms'),'')}
      <button data-do="gallery">${t('Thư viện ảnh','Gallery')}</button>
      ${action('booking-policy',t('Thông tin lưu trú','Stay info'),'')}
      ${action('tra-cuu',t('Tra cứu đơn','Track booking'),'')}
      ${state.signedIn?action('tai-khoan',t('Đơn của tôi','My stays'),''):''}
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
          <div>${action('tai-khoan',t('Đơn của tôi','My stays'),'')}${state.adminRole?action(portal(),t('Vận hành','Operations'),''):''}
          <button data-do="password">${t('Đổi mật khẩu','Change password')}</button><button data-do="logout">${t('Đăng xuất','Sign out')}</button></div></details>`:
        `<a href="#dang-nhap">${icon('account')}<span>${t('Đăng nhập','Sign in')}</span></a>`}
        ${state.adminRole?action(portal(),t('Vận hành','Operations')):action('phong',t('Đặt phòng','Book now'))}
      </div>`;
    $('#mast nav a[href="'+(['#phong','#booking-policy','#tai-khoan','#tra-cuu'].includes(location.hash)?location.hash:'#trang-chu')+'"]')?.setAttribute('aria-current','page');
    $('#foot').className = state.signedIn ? 'light' : 'dark';
    $('#foot').innerHTML = `<div class="wrap">${state.signedIn ? '' : `<div class="between call"><div><h2>${escape(state.settings.name)} & Retreat</h2><p>${escape(state.settings.address)}</p></div>${action('phong',t('Khám phá phòng','Explore rooms'))}</div>`}
      <div class="footgrid"><div>${brand()}<p>${escape(state.settings.address)}<br>${escape(state.settings.phone)} · ${escape(state.settings.email)}</p></div>
      <div><b>${t('Khám phá','Explore')}</b><a href="#phong">${t('Phòng nghỉ','Rooms & Suites')}</a><a href="#amenities">${t('Tiện ích','Amenities')}</a><a href="#reviews">${t('Đánh giá','Guest reviews')}</a><a href="#contact-map">${t('Vị trí & Liên hệ','Location & Contact')}</a></div>
      <div><b>${t('Hỗ trợ','Support')}</b><a href="#booking-policy">${t('Chính sách lưu trú','Stay policy')}</a><a href="#tra-cuu">${t('Tra cứu đơn nhanh','Track booking')}</a><a href="#tai-khoan">${t('Đơn của tôi','My stays')}</a><a href="#vai-tro">${t('Cổng nhân viên ↗','Staff portal ↗')}</a></div>
      ${state.signedIn ? '' : `<div><b>${t('Tài khoản','Account')}</b><a href="#dang-nhap">${t('Đăng nhập','Sign in')}</a><a href="#dang-ky">${t('Đăng ký thành viên','Create account')}</a></div>`}</div>
      <small class="between">© 2026 ${escape(state.settings.name)}. ${t('Mọi quyền được bảo lưu.','All rights reserved.')}<a href="#booking-policy">${t('Điều khoản sử dụng','Terms of use')}</a></small></div>`;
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


  async function renderVietQrBox(container, amount, infoText) {
    if(!container) return;
    const t = translate;
    container.innerHTML = `<p class="soft">${t('Đang tạo mã VietQR…','Generating VietQR…')}</p>`;
    try {
      const qr = await api(`qr?kind=vietqr&amount=${Math.max(0,Math.round(amount))}&info=${encodeURIComponent(infoText)}`);
      container.innerHTML = `<div class="vietqr-card">
        <div class="vietqr-svg">${qr.svg}</div>
        <div class="vietqr-info stack">
          <b>${t('Chuyển khoản nhanh VietQR','VietQR Instant Transfer')}</b>
          <span>${escape(qr.bankName)} · <code>${escape(qr.bankAccount)}</code></span>
          <span>${t('Chủ TK','Account')}: <strong>${escape(qr.bankOwner)}</strong></span>
          <span>${t('Số tiền','Amount')}: <strong class="green">${money(qr.amount)}</strong></span>
          <span>${t('Nội dung','Note')}: <code>${escape(qr.info)}</code></span>
        </div>
      </div>`;
    } catch {
      container.innerHTML = `<p class="soft">${t('Không thể tạo mã VietQR lúc này.','Unable to generate VietQR right now.')}</p>`;
    }
  }

  async function printReceipt(code, preset=null) {
    const t = translate;
    const b = preset || state.bookings.find(x=>x.code===code);
    if(!b) return;
    const rm = b.roomNumber ? {roomNumber:b.roomNumber, floor:''} : findRoom(b.roomId);
    const typeName = b.roomType || roomTypes[rm?.typeId]?.name || '';
    const charges = b.charges || [];
    const extras = charges.reduce((s,c)=>s+c.amount,0);
    let qrSvg = b.checkinQr || '';
    if(!qrSvg) {
      try { qrSvg = (await api(`qr?kind=checkin&code=${encodeURIComponent('STELLARYS:'+b.code)}`)).svg; } catch {}
    }
    popup(t('Phiếu xác nhận & Hóa đơn','Booking Confirmation & Invoice'),`<div class="receipt-sheet stack" id="printable-receipt">
      <div class="between receipt-head">
        <div>
          <strong class="receipt-brand">${escape(state.settings.name)}</strong>
          <small>${escape(state.settings.address)}<br>${escape(state.settings.phone)} · ${escape(state.settings.email)}</small>
        </div>
        <div class="receipt-qr">${qrSvg}<small>${escape(b.code)}</small></div>
      </div>
      <hr>
      <div class="duo">
        <div class="stack">
          <b>${t('Khách lưu trú','Guest')}</b>
          <span>${escape(b.guestName)}</span>
          ${b.phone?`<small>${escape(b.phone)}</small>`:''}
          ${b.email?`<small>${escape(b.email)}</small>`:''}
        </div>
        <div class="stack">
          <b>${t('Chi tiết lưu trú','Stay details')}</b>
          ${b.invoiceNumber?`<small>${t('Số hóa đơn VAT','VAT Invoice')}: <strong>${escape(b.invoiceNumber)}</strong></small>`:''}
          <span>${escape(typeName)} · ${t('Phòng','Room')} ${escape(rm?.roomNumber||'—')}</span>
          <span>${displayDate(b.checkIn)} – ${displayDate(b.checkOut)} · ${b.guests} ${t('khách','guests')}</span>
          <small>${t('Trạng thái','Status')}: <strong>${bookingLabel(b.status)}</strong></small>
        </div>
      </div>
      <hr>
      <div class="stack receipt-lines">
        ${row(t('Tiền phòng','Room charge'), money(b.total - extras + (b.discount||0)))}
        ${b.discount?row(t('Ưu đãi / Voucher','Discount / Voucher'), '−' + money(b.discount)):''}
        ${charges.map(c=>row(escape(c.label), money(c.amount))).join('')}
        ${b.vatAmount?row(t('Trong đó thuế GTGT (8%)','Includes VAT (8%)'), money(b.vatAmount)):''}
        <hr>
        <h3>${row(t('Tổng thanh toán','Total'), money(b.total))}</h3>
        ${row(t('Đã thanh toán','Paid'), money(b.paid))}
        ${row(t('Còn lại','Balance due'), money(Math.max(0, b.total - b.paid)))}
      </div>
      <p class="soft receipt-foot">${t('Xuất trình mã QR này tại quầy lễ tân khi nhận phòng. Nhận phòng từ ','Present this QR code at reception upon check-in. Check-in from ')}${escape(state.settings.checkIn)} · ${t('Trả phòng trước ','Check-out before ')}${escape(state.settings.checkOut)}.</p>
      <div class="inline no-print">
        <button type="button" class="gold" data-do="print">${t('In / Lưu PDF','Print / Save PDF')}</button>
        <button type="button" class="outline" data-do="close">${t('Đóng','Close')}</button>
      </div>
    </div>`);
  }

  function lineIcon(name) {
    const paths = {
      pool: '<path d="M3 16c1.5 1.2 3 1.2 4.5 0s3-1.2 4.5 0 3 1.2 4.5 0 3-1.2 4.5 0"/><path d="M3 20c1.5 1.2 3 1.2 4.5 0s3-1.2 4.5 0 3 1.2 4.5 0 3-1.2 4.5 0"/><path d="M7 12V6a2 2 0 0 1 4 0v6"/><path d="M15 12V6a2 2 0 0 1 4 0v6"/><path d="M7 9h8"/>',
      spa: '<path d="M12 21c4.5-2.5 7-6.5 7-11.5C15.5 9.5 13 11 12 14c-1-3-3.5-4.5-7-4.5 0 5 2.5 9 7 11.5Z"/><path d="M12 14V4"/>',
      dining: '<path d="M4 17h16"/><path d="M5 17a7 7 0 0 1 14 0"/><path d="M12 10V7"/><path d="M10 7h4"/><path d="M3 20h18"/>',
      shuttle: '<path d="M5 16h14v-4l-2-5H7l-2 5v4Z"/><path d="M5 16v2h2v-2"/><path d="M17 16v2h2v-2"/><circle cx="8" cy="13.5" r=".8"/><circle cx="16" cy="13.5" r=".8"/>',
      pin: '<path d="M12 21s-6-5.4-6-10a6 6 0 1 1 12 0c0 4.6-6 10-6 10Z"/><circle cx="12" cy="11" r="2.2"/>',
      phone: '<path d="M6.5 4h3l1.5 4-2 1.5a11 11 0 0 0 5.5 5.5L16 13l4 1.5v3a2 2 0 0 1-2.2 2A15.5 15.5 0 0 1 4.5 6.2 2 2 0 0 1 6.5 4Z"/>',
      mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>'
    };
    return `<svg class="line-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]||''}</svg>`;
  }

  function renderHomeSections() {
    const t = translate;
    const amenEl = $('#amenities');
    if(amenEl) {
      const items = [
        ['pool', t('Hồ bơi vô cực','Infinity Pool'), t('Hồ bơi nước ấm ngoài trời nhìn ra trung tâm Sài Gòn, mở cửa 06:00–22:00.','Heated outdoor pool overlooking Saigon skyline, open 06:00–22:00.')],
        ['spa', t('Stellarys Spa & Xông hơi','Stellarys Spa & Sauna'), t('Liệu trình thảo mộc Đông Dương, phòng xông hơi khô và bể sục thư giãn.','Indochine botanical treatments, dry sauna, and hydrotherapy jacuzzi.')],
        ['dining', t('Nhà hàng & Bữa sáng','Fine Dining & Breakfast'), t('Buffet sáng Á – Âu miễn phí cho mọi hạng phòng cùng quầy cà phê đặc sản.','Complimentary Asian & Western breakfast buffet plus specialty coffee bar.')],
        ['shuttle', t('Đưa đón sân bay 24/7','24/7 Airport Shuttle'), t('Xe riêng đón tiễn sân bay Tân Sơn Nhất chỉ 20 phút di chuyển.','Private airport transfers to Tan Son Nhat in just 20 minutes.')]
      ];
      const list = (state.amenities && state.amenities.length)
        ? state.amenities.map(a => [a.icon, lang === 'en' ? a.titleEn : a.titleVi, lang === 'en' ? a.descEn : a.descVi])
        : items;
      amenEl.innerHTML = `<div><small>${t('TRẢI NGHIỆM TẠI STELLARYS','EXPERIENCE STELLARYS')}</small><h2>${t('Tiện ích nổi bật','Signature amenities')}</h2></div>
        <div class="quad">${list.map(([ico,title,desc])=>`<article class="amenity-card"><span class="amenity-ico">${lineIcon(ico)}</span><h3>${title}</h3><p>${desc}</p></article>`).join('')}</div>`;
    }
    const revEl = $('#reviews');
    if(revEl) {
      const reviews = [
        ['Minh Anh N.', 'Stellarys Suite', '5.0 / 5', t('Phòng rộng, ban công nhìn thẳng xuống hồ bơi rất thư giãn. Nhân viên lễ tân hỗ trợ nhận phòng nhanh gọn.','Spacious suite with a gorgeous pool view balcony. Front desk check-in was effortless.')],
        ['David L.', 'Premier Pool View', '4.9 / 5', t('Vị trí ngay trung tâm Quận 1 nhưng bên trong cực kỳ yên tĩnh. Bữa sáng ngon và sạch sẽ.','Right in District 1 yet remarkably peaceful inside. Delicious breakfast and spotless rooms.')],
        ['Hoàng Phúc T.', 'Deluxe Garden', '5.0 / 5', t('Đặt phòng trực tuyến rõ ràng, quét QR kiểm tra đơn tiện lợi. Sẽ quay lại trong chuyến công tác tới.','Clear online booking and handy QR check-in slip. Will definitely return on my next business trip.')]
      ];
      const stats = state.reviewStats || {count:0,average:0};
      const typeName = id => roomTypes[id]?.name || 'Stellarys';
      const dbReviews = state.reviews || [];
      revEl.innerHTML = `<div class="between"><div><small>${t('ĐÁNH GIÁ TỪ KHÁCH LƯU TRÚ','GUEST REVIEWS')}</small><h2>${t('Được khách hàng tin chọn','Trusted by our guests')}</h2></div>${stats.count?`<span class="review-pill">${stats.average.toFixed(1)} / 5 · ${stats.count} ${t('đánh giá','reviews')}</span>`:''}</div>
        ${dbReviews.length?`<div class="trio">${dbReviews.slice(0,3).map(r=>`<article class="review-card stack"><div class="between"><span class="review-score">${r.rating}.0 / 5</span><small>${escape(typeName(r.roomTypeId))}</small></div><p>“${escape(r.comment)}”</p><strong>${escape(r.guestName)}</strong>${r.reply?`<div class="review-reply"><b>${t('Phản hồi từ khách sạn','Hotel reply')}</b><p>${escape(r.reply)}</p></div>`:''}</article>`).join('')}</div>`
          :`<p class="soft">${t('Chưa có đánh giá nào được hiển thị.','No reviews to display yet.')}</p>`}`;
    }
    const mapEl = $('#contact-map');
    if(mapEl) {
      const addr = escape(state.settings.address);
      const mapQuery = encodeURIComponent(state.settings.address);
      mapEl.innerHTML = `<div class="contact-grid">
        <div class="stack">
          <small>${t('VỊ TRÍ & LIÊN HỆ','LOCATION & CONTACT')}</small>
          <h2>${escape(state.settings.name)}</h2>
          <p>${t('Tọa lạc ngay trung tâm TP. Hồ Chí Minh, thuận tiện di chuyển đến Nhà hát Thành phố, phố đi bộ Nguyễn Huệ và sân bay.','Located in the heart of Ho Chi Minh City, steps from the Opera House, Nguyen Hue Walking Street, and easy airport access.')}</p>
          <div class="contact-list stack">
            <span>${lineIcon('pin')}<span><strong>${t('Địa chỉ','Address')}:</strong> ${addr}</span></span>
            <span>${lineIcon('phone')}<span><strong>Hotline:</strong> <a href="tel:${escape(state.settings.phone)}">${escape(state.settings.phone)}</a></span></span>
            <span>${lineIcon('mail')}<span><strong>Email:</strong> <a href="mailto:${escape(state.settings.email)}">${escape(state.settings.email)}</a></span></span>
            <span>${icon('clock')}<span><strong>${t('Nhận / Trả phòng','Check-in / out')}:</strong> ${escape(state.settings.checkIn)} / ${escape(state.settings.checkOut)}</span></span>
          </div>
          <div class="inline">
            <a class="gold" href="#phong">${t('Đặt phòng ngay','Book your stay')}</a>
            <a class="outline" href="#tra-cuu">${t('Tra cứu đơn đặt phòng','Track booking')}</a>
          </div>
        </div>
        <div class="map-card stack">
          <div class="map-visual">
            <div class="map-pin">${lineIcon('pin')}<strong>${escape(state.settings.name)}</strong><small>${addr}</small></div>
            <iframe class="map-embed" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://maps.google.com/maps?q=${mapQuery}&amp;z=15&amp;output=embed" title="${escape(state.settings.name)}"></iframe>
          </div>
          <a class="text-button" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${mapQuery}">${t('Mở chỉ đường trên Google Maps ↗','Open in Google Maps ↗')}</a>
        </div>
      </div>
      <form id="contact-form" class="contact-form stack">
        <div><small>${t('GỬI YÊU CẦU','SEND A REQUEST')}</small><h3>${t('Liên hệ với lễ tân','Contact our concierge')}</h3><p>${t('Để lại lời nhắn về đặt phòng đoàn, sự kiện hay yêu cầu đặc biệt. Chúng tôi phản hồi trong 24 giờ.','Leave a message about group bookings, events or special requests. We reply within 24 hours.')}</p></div>
        <div class="trio">
          ${field(t('Họ và tên *','Full name *'),'name','text','','required minlength="2" maxlength="80"')}
          ${field('Email *','email','email','','required maxlength="254"')}
          ${field(t('Số điện thoại','Phone'),'phone','tel','','maxlength="20"')}
        </div>
        <label>${t('Nội dung *','Message *')}<textarea name="message" rows="4" required minlength="10" maxlength="1000"></textarea></label>
        <div class="inline"><button class="gold">${t('Gửi lời nhắn','Send message')}</button><span id="contact-status" role="status"></span></div>
      </form>`;
      $('#contact-form').onsubmit = e => {
        e.preventDefault();
        const form = e.target;
        send('contact', Object.fromEntries(new FormData(form)), () => {
          form.reset();
          $('#contact-status').textContent = t('Đã gửi. Cảm ơn bạn đã liên hệ!','Sent. Thank you for reaching out!');
        });
      };
    }
  }

  function quickLookup() {
    const t = translate;
    $('#page').innerHTML = `<div class="lookup-shell stack">
      <div class="stack lookup-head">
        <small><a href="#trang-chu">${t('Trang chủ','Home')}</a> / ${t('Tra cứu đơn','Track booking')}</small>
        <h1>${t('Tra cứu đơn đặt phòng','Track your reservation')}</h1>
        <p>${t('Nhập mã đặt phòng và số điện thoại (hoặc 4 số cuối) để xem trạng thái và mã QR check-in mà không cần đăng nhập.','Enter your booking code and phone number (or last 4 digits) to check status and get your check-in QR without signing in.')}</p>
      </div>
      <form id="lookup-form" class="box stack lookup-box">
        <div class="duo lookup-fields">
          ${field(t('Mã đặt phòng *','Booking code *'),'code','text','','required placeholder="VD: ST-A1B2C3D4"')}
          ${field(t('Số điện thoại (hoặc 4 số cuối) *','Phone number (or last 4 digits) *'),'phone','tel','','required placeholder="VD: 0901234567"')}
        </div>
        <div class="lookup-actions"><button class="gold">${t('Tra cứu ngay','Look up booking')}</button></div>
      </form>
      <div id="lookup-result"></div>
    </div>`;
    $('#lookup-form').onsubmit = async e => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(e.target));
      const box = $('#lookup-result');
      box.innerHTML = `<p class="soft">${t('Đang tìm kiếm…','Searching…')}</p>`;
      try {
        const res = await api('lookup', data);
        box.innerHTML = `<article class="box stack lookup-card">
          <div class="between"><div><b class="green">${escape(res.code)} · ${bookingLabel(res.status)}</b><h3>${escape(res.roomType)} · ${t('Phòng','Room')} ${escape(res.roomNumber)}</h3></div>
          <div class="receipt-qr">${res.checkinQr}</div></div>
          <hr>
          ${row(t('Khách lưu trú','Guest'), escape(res.guestName))}
          ${row(t('Ngày lưu trú','Stay dates'), `${displayDate(res.checkIn)} – ${displayDate(res.checkOut)} · ${res.guests} ${t('khách','guests')}`)}
          ${row(t('Tổng tiền','Total'), money(res.total))}
          ${row(t('Thanh toán','Payment'), paymentDetail(res))}
          <div class="inline">
            <button type="button" class="gold" id="lookup-print">${t('In phiếu / Hóa đơn QR','Print Confirmation / QR')}</button>
          </div>
        </article>`;
        $('#lookup-print').onclick = () => printReceipt(res.code, res);
      } catch(err) {
        box.innerHTML = `<p class="warm">${escape(err.message || t('Không tìm thấy đơn phù hợp.','Booking not found.'))}</p>`;
      }
    };
  }

  function auth(register) {
    const t = translate;
    const password = (name,title) => `<label>${title}<span class="password"><input name="${name}" type="password" required minlength="8" placeholder="${t('Tối thiểu 8 ký tự','At least 8 characters')}" autocomplete="${register?'new-password':'current-password'}"><button type="button" data-do="show">${t('Hiện','Show')}</button></span></label>`;
    $('#auth').innerHTML = `<header class="between">${brand()}<a href="#trang-chu">${t('Về trang chủ ↗','Back to home ↗')}</a></header>
    <div class="auth-grid"><aside><small>STELLARYS · SÀI GÒN</small><h2>${register?'Stellarys Suite':'Deluxe Garden'}</h2></aside>
    <form class="stack" id="member"><small>${register?t('GIA NHẬP STELLARYS','JOIN STELLARYS'):t('KHÔNG GIAN THÀNH VIÊN','MEMBER SPACE')}</small>
    <h1>${register?(setupKey?t('Tạo tài khoản chủ khách sạn','Create hotel owner account'):t('Tạo tài khoản','Create account')):t('Chào mừng trở lại','Welcome back')}</h1>
    <p>${register?t('Dùng email và mật khẩu từ 8 ký tự.','Use your email and a password of at least 8 characters.'):t('Dùng email của bạn để quản lý kỳ nghỉ hoặc vào ca làm việc.','Sign in with your email to manage stays or access staff operations.')}</p>
    ${register?field(t('Họ và tên','Full name'),'name'):''}${field('Email','email','email',profile.email)}${password('pass',t('Mật khẩu','Password'))}
    ${register?password('repeat',t('Xác nhận mật khẩu','Confirm password'))+`<label class="inline"><input type="checkbox" required>${t('Tôi đồng ý với điều khoản sử dụng.','I agree to the terms of use.')}</label>`:`<div class="between"><label class="inline"><input name="remember" type="checkbox">${t('Ghi nhớ đăng nhập','Remember me')}</label><button type="button" data-do="forgot">${t('Quên mật khẩu?','Forgot password?')}</button></div>`}
    <button class="gold">${register?t('Tạo tài khoản','Create account'):t('Đăng nhập','Sign in')}</button><hr>
    <div class="between">${register?`${t('Bạn đã có tài khoản?','Already have an account?')} <a href="#dang-nhap">${t('Đăng nhập','Sign in')}</a>`:`${t('Bạn chưa có tài khoản?','New to Stellarys?')} <a href="#dang-ky">${t('Đăng ký ngay','Create account')}</a>`}</div>
</form></div>
    <small class="between">© 2026 ${escape(state.settings.name)}. ${t('Mọi quyền được bảo lưu.','All rights reserved.')}<a href="#booking-policy">${t('Điều khoản sử dụng','Terms of use')}</a></small>`;
    $('#member').onsubmit = e => {
      e.preventDefault();
      const f = new FormData(e.target);
      if (register && f.get('pass')!==f.get('repeat')) return popup(t('Kiểm tra mật khẩu','Check password'),t('Hai mật khẩu chưa khớp.','Passwords do not match.'));
      send(register?'register':'login',{name:f.get('name'),email:f.get('email'),password:f.get('pass'),
        remember:f.has('remember'),setup:register?setupKey:undefined},()=>{
        e.target.reset();
        if(state.adminRole) {
          dateIn.value=dateIn.min;
          dateOut.value=dateInput(1);
          updateCheckOutDate();
        }
        guestNotice=t('Đăng nhập thành công. Chào mừng ','Signed in successfully. Welcome back ')+guestName()+t(' trở lại Stellarys!',' to Stellarys!');
        location.hash=state.adminRole?portal():(selectedTypeId?'dat-phong':'trang-chu');
      });
    };
  }

  function checkout() {
    const t = translate;
    if (!state.signedIn) { location.replace('#dang-nhap'); return; }
    const type = roomTypes[selectedTypeId], dates = selectedDates();
    if(!type || !dates.valid || availableRooms(selectedTypeId,dates).length<options.quantity) {
      $('#page').innerHTML = `<p class="warm">${t('Vui lòng chọn lại phòng và ngày lưu trú.','Please select your room and stay dates again.')}</p>`+action('phong',t('Tìm phòng','Find rooms'));
      return;
    }
    const q = quoteStay(type,dates);
    const qty = options.quantity;
    const totalGroup = q.total * qty;
    const depositGroup = q.depositAmount * qty;
    const balanceGroup = q.balance * qty;
    const vouchersList = state.vouchers || [];
    $('#page').innerHTML = `<small><a href="#phong">${t('Phòng & hạng phòng','Rooms & Suites')}</a> / ${escape(type.name)} / ${t('Đặt phòng','Checkout')}</small>
      <h1>${t('Hoàn tất kỳ nghỉ của bạn','Complete your reservation')}</h1><b>${t('1. Chọn phòng　 —　 2. Thông tin đặt phòng　 —　 3. Xác nhận','1. Select room　 —　 2. Guest details　 —　 3. Confirmation')}</b>
      <form class="checkout" id="reserve">
      <div class="stack"><div class="box stack"><h3>${t('Thông tin khách đặt phòng','Guest information')}</h3><p>${t('Kiểm tra thông tin để khách sạn có thể liên hệ với bạn.','Please verify your contact details for reservation updates.')}</p>
      <div class="duo">${field(t('Họ và tên *','Full name *'),'name','text',guestName())}${field(t('Số điện thoại *','Phone number *'),'phone','tel','','required pattern="[0-9 +]{8,18}"')}</div>
      ${field('Email *','email','email',state.adminRole?'':profile.email)}
      <label class="inline"><input type="checkbox" name="other">${t('Tôi đặt cho người khác','I am booking for someone else')}</label>
      <div hidden id="visitor-box">${field(t('Tên khách lưu trú','Guest name'),'visitor','text','','disabled')}</div></div>
      <div class="box stack"><h3>${t('Khách đi cùng, ưu đãi & mã khuyến mãi','Guests, discounts & voucher')}</h3>${roomSummary()} · ${options.pet?t('Có mang thú cưng','With pets'):t('Không mang thú cưng','No pets')}
      <a href="#phong" class="text-button">${t('Chỉnh sửa khách & tùy chọn →','Edit guests & options →')}</a>
      ${options.pet?`<label>${t('Cân nặng thú cưng (tính phụ phí/phòng/đêm)','Pet size (surcharge per room/night)')}<select id="checkout-pet-tier">
        <option value="none"${options.petTier==='none'?' selected':''}>${t('Động vật hỗ trợ (Miễn phí)','Service animal (Free)')}</option>
        <option value="small"${options.petTier==='small'?' selected':''}>${t('Nhỏ · đến 5 kg (+150.000đ/đêm)','Small · up to 5 kg (+150,000₫/night)')}</option>
        <option value="medium"${options.petTier==='medium'?' selected':''}>${t('Vừa · trên 5–15 kg (+300.000đ/đêm)','Medium · 5–15 kg (+300,000₫/night)')}</option>
      </select></label>`:''}
      <div class="voucher-row">
        <input type="text" id="voucher-input" value="${escape(options.voucher)}" placeholder="${t('Nhập mã giảm giá (VD: STELLARYS10)','Enter voucher code (e.g. STELLARYS10)')}">
        <button type="button" class="outline" id="apply-voucher">${t('Áp dụng','Apply')}</button>
      </div>
      ${vouchersList.length?`<div class="inline voucher-chips">${vouchersList.map(v=>`<button type="button" class="chip-btn${options.voucher===v.code?' active':''}" data-voucher-pick="${escape(v.code)}">${escape(v.label)}</button>`).join('')}</div>`:''}
      ${!state.adminRole && (profile.points||0)>0 ? `<div class="points-redeem-box stack">
        <div class="between"><b>${t('Đổi điểm thành viên','Redeem member points')}</b><span>${t('Hiện có','Balance')}: <strong>${profile.points} ${t('điểm','pts')}</strong> (1 ${t('điểm','pt')} = 1.000đ)</span></div>
        <div class="voucher-row">
          <input type="number" id="redeem-points-input" min="0" max="${Math.min(profile.points, q.maxPtsPerRoom * qty)}" step="1" value="${q.redeemedPoints * qty}" placeholder="${t('Nhập số điểm muốn đổi','Points to redeem')}">
          <button type="button" class="outline" id="apply-points">${t('Áp dụng','Apply')}</button>
          <button type="button" class="chip-btn" id="max-points">${t('Dùng tối đa','Use max')} (${Math.min(profile.points, q.maxPtsPerRoom * qty)})</button>
        </div>
        <small>${t('Tối đa 30% tiền phòng sau ưu đãi. Điểm sẽ được hoàn lại nếu bạn hủy đơn.','Up to 30% of room subtotal after discounts. Points are refunded upon cancellation.')}</small>
      </div>` : ''}
      ${options.work?field(t('Tên công ty và mã số thuế','Company name & tax ID'),'company'):''}${options.pet?field(t('Ghi chú thú cưng','Pet notes'),'pets'):''}</div>
      <div class="box stack"><h3>${t('Cá nhân hóa kỳ nghỉ','Personalize your stay')}</h3>${field(t('Thời gian đến dự kiến','Estimated arrival'),'arrival','time',state.settings.checkIn)}
      ${field(t('Yêu cầu đặc biệt (không bắt buộc)','Special requests (optional)'),'note','text','','maxlength="250"')}<p>${t('Yêu cầu tùy thuộc vào tình trạng phòng khi nhận.','Requests are subject to availability upon check-in.')}</p></div>
      <div class="box stack"><h3>${t('Thanh toán','Payment method')}</h3>${[
        ['Thanh toán tại khách sạn', t('Thanh toán tại khách sạn','Pay at hotel')],
        ['Chuyển khoản ngân hàng', t('Chuyển khoản ngân hàng (VietQR)','Bank transfer (VietQR)')],
        ['Thẻ thanh toán', t('Thẻ thanh toán','Payment card')]
      ].map(([v,lbl],i)=>`<label class="inline"><input type="radio" name="payment" value="${v}" ${i===0?'checked':''}>${lbl}</label>`).join('')}
      <div id="checkout-vietqr" hidden></div>
      <p>${t('Lễ tân xác nhận sau khi nhận tiền. Đặt trước từ 7 ngày cần cọc 20%, phần còn lại trả khi nhận phòng.','Reception confirms once payment is received. Bookings 7+ days in advance require a 20% deposit.')}</p></div>
      <div class="box stack"><h3>${t('Thông tin cần biết','Good to know')}</h3>${t('Nhận phòng từ ','Check-in from ')}${escape(state.settings.checkIn)} · ${t('Trả phòng trước ','Check-out before ')}${escape(state.settings.checkOut)}
      <p>${t('Mang theo giấy tờ tùy thân của tất cả khách lưu trú.','Please bring valid ID for all guests.')}</p>
      <a class="text-button" target="_blank" rel="noopener" href="#booking-policy">${t('Xem chính sách lưu trú & biểu phí chi tiết ↗','View full stay policy & fees ↗')}</a></div></div>
      <aside class="box stack"><img src="${type.image}" alt=""><h3>${escape(type.name)}</h3><p>${type.area} m² · ${escape(type.bedLabel)} · ${escape(type.view)}</p><hr>
      ${row(t('Nhận phòng','Check-in'),displayDate(dates.checkIn))}${row(t('Trả phòng','Check-out'),displayDate(dates.checkOut))}${row(t('Thời gian','Duration'),dates.nights+' '+t('đêm','nights'))}${row(t('Số lượng','Quantity'),qty+' '+t('phòng','rooms'))}<hr>
      ${row(`${dates.nights} ${t('đêm','nights')} × ${qty} ${t('phòng','rooms')}`, money(q.baseSubtotal * qty))}
      ${(q.weekendNights||q.holidayNights)?`<small class="soft">${t('Gồm ','Includes ')}${[q.weekendNights?`${q.weekendNights} ${t('đêm cuối tuần','weekend night(s)')}`:'',q.holidayNights?`${q.holidayNights} ${t('đêm ngày lễ','holiday night(s)')}`:''].filter(Boolean).join(', ')}</small>`:''}
      ${q.autoDiscount?row(t(`Ưu đãi tự động (-${Math.round(q.autoRate*100)}%)`,`Auto discount (-${Math.round(q.autoRate*100)}%)`), '−'+money(q.autoDiscount*qty)):''}
      ${q.voucherDiscount?row(`Voucher ${q.voucherCode}`, '−'+money(q.voucherDiscount*qty)):''}
      ${q.pointsDiscount?row(t(`Đổi ${q.redeemedPoints*qty} điểm`,`Redeem ${q.redeemedPoints*qty} pts`), '−'+money(q.pointsDiscount*qty)):''}
      ${q.petSurcharge?row(t('Phụ phí thú cưng','Pet surcharge'), '+'+money(q.petSurcharge*qty)):''}
      ${row(t('Cần đặt cọc','Deposit due'),money(depositGroup))}${row(t('Trả khi nhận phòng','Pay at check-in'),money(balanceGroup))}
      <h3>${row(t('Tổng cộng','Total'),money(totalGroup))}</h3><hr>
      <div class="soft">${qty>1?t('Mỗi phòng có một mã đặt phòng riêng.','Each room receives its own booking code.'):t('Giá đã tính ưu đãi và phụ phí (nếu có).','Price reflects applied discounts & surcharges.')}</div>
      <button class="gold">${depositGroup?t('Đặt phòng · cần cọc 20%','Book now · 20% deposit'):t('Xác nhận đặt phòng','Confirm booking')}</button></aside></form>`;
    const form = $('#reserve');
    const qrBox = $('#checkout-vietqr');
    const toggleVietQr = () => {
      const isBank = form.elements.payment.value === 'Chuyển khoản ngân hàng';
      qrBox.hidden = !isBank;
      if(isBank) renderVietQrBox(qrBox, depositGroup || totalGroup, `STELLARYS ${dates.checkIn.replaceAll('-','')}`);
    };
    form.querySelectorAll('input[name="payment"]').forEach(r => r.onchange = toggleVietQr);
    const petSel = $('#checkout-pet-tier');
    if(petSel) petSel.onchange = () => { options.petTier = petSel.value; checkout(); };
    const applyVoucher = (code) => {
      const clean = code.trim().toUpperCase();
      if(clean && !vouchersList.some(v=>v.code===clean)) return popup(t('Mã khuyến mãi','Voucher'), t('Mã không hợp lệ. Thử: STELLARYS10, WELCOME200 hoặc VIP15.','Invalid code. Try: STELLARYS10, WELCOME200, or VIP15.'));
      options.voucher = clean;
      checkout();
    };
    $('#apply-voucher').onclick = () => applyVoucher($('#voucher-input').value);
    form.querySelectorAll('[data-voucher-pick]').forEach(btn => btn.onclick = () => applyVoucher(btn.dataset.voucherPick === options.voucher ? '' : btn.dataset.voucherPick));
    const maxAllowedPts = Math.min(profile.points || 0, q.maxPtsPerRoom * qty);
    if($('#apply-points')) $('#apply-points').onclick = () => {
      options.redeemPoints = Math.max(0, Math.min(maxAllowedPts, Math.floor(Number($('#redeem-points-input').value) || 0)));
      checkout();
    };
    if($('#max-points')) $('#max-points').onclick = () => {
      options.redeemPoints = options.redeemPoints >= maxAllowedPts ? 0 : maxAllowedPts;
      checkout();
    };
    form.elements.other.onchange = e => {
      $('#visitor-box').hidden = form.elements.visitor.disabled = !e.target.checked;
      form.elements.visitor.required = e.target.checked;
    };
    form.onsubmit = e => {
      e.preventDefault();
      if(!state.signedIn) return;
      const data=Object.fromEntries(new FormData(form));
      send('bookings',{...data,...options,redeemPoints:q.redeemedPoints*qty,type:selectedTypeId,checkIn:dates.checkIn,checkOut:dates.checkOut,
        quotedTotal:totalGroup,quotedDeposit:depositGroup},({groupId})=>{
        options.voucher='';
        options.redeemPoints=0;
        rememberStay();
        selectedTypeId=null;
        guestNotice='';
        tab='all';
        location.hash='xac-nhan/'+groupId;
      });
    };
  }

  function orderCard(item,detail=false) {
    const t = translate;
    const room = findRoom(item.roomId), type = roomTypes[room.typeId];
    const pending = item.status==='PENDING' && !item.paid;
    return `<article class="stack box">${detail?`<div class="between"><h3>${t('Mã đặt phòng','Booking code')}: ${escape(item.code)}</h3><button type="button" class="outline" data-receipt="${escape(item.code)}">${t('In phiếu / QR','Print Slip / QR')}</button></div><hr>`:''}
      <div class="order"><img src="${type.image}" alt=""><div class="stack"><b class="green">${escape(item.code)} · ${bookingLabel(item.status)}</b>
      <h3>${escape(type.name)} · ${room.roomNumber}</h3>${displayDate(item.checkIn)} – ${displayDate(item.checkOut)} · ${item.guests} ${t('khách','guests')}
      <p>${escape(item.guestName)} · ${escape(item.payment || t('Thanh toán tại khách sạn','Pay at hotel'))}</p></div>
      ${detail?'':`<div class="stack"><h3>${money(item.total)}</h3>${action('chi-tiet/'+item.code,t('Xem chi tiết','View details'))}
      ${item.status==='CHECKED_OUT'&&!item.reviewed?`<button type="button" class="outline" data-review-write="${escape(item.code)}">${t('Viết đánh giá','Write a review')}</button>`:item.reviewed?`<small>${t('Đã gửi đánh giá','Review submitted')}</small>`:''}
      ${pending?`<button class="text-button" data-cancel="${escape(item.code)}">${t('Hủy đặt phòng','Cancel booking')}</button>`:action('phong',t('Đặt lại','Book again'),'text-button')}</div>`}</div>
      ${detail?`<hr>${item.discount?row(t('Ưu đãi / Voucher','Discount / Voucher'),'−'+money(item.discount)):''}${(item.charges||[]).map(c=>row(escape(c.label),money(c.amount))).join('')}${row(t('Tổng chi phí lưu trú','Total stay cost'),money(item.total))}<p>${paymentDetail(item)}</p><p>${escape(item.preferences)} ${escape(item.note)}</p>`:''}</article>`;
  }

  function memberLogoSvg() {
    return `<svg class="mc-logo-svg" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <circle cx="20" cy="20" r="18" stroke="url(#mcGoldGrad)" stroke-width="1.2"/>
      <path d="M20 6L23.2 16.8L34 20L23.2 23.2L20 34L16.8 23.2L6 20L16.8 16.8L20 6Z" fill="url(#mcGoldGrad)"/>
      <circle cx="20" cy="20" r="3" fill="#0c0e10"/>
      <defs><linearGradient id="mcGoldGrad" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
        <stop stop-color="#f7e2a8"/><stop offset=".5" stop-color="#d4a652"/><stop offset="1" stop-color="#a87928"/>
      </linearGradient></defs>
    </svg>`;
  }
  function chipSvg() {
    return `<svg class="mc-chip-svg" viewBox="0 0 44 32" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="42" height="30" rx="5" fill="url(#chipGrad)" stroke="#b88b3a" stroke-width="1"/>
      <path d="M1 12h13v8H1M30 12h13v8H30M14 1v30M30 1v30M14 16h16" stroke="#6c4d14" stroke-width="1" stroke-opacity=".65"/>
      <defs><linearGradient id="chipGrad" x1="0" y1="0" x2="44" y2="32" gradientUnits="userSpaceOnUse">
        <stop stop-color="#f4dca0"/><stop offset=".45" stop-color="#d6a955"/><stop offset="1" stop-color="#9e7226"/>
      </linearGradient></defs>
    </svg>`;
  }
  function nfcSvg() {
    return `<svg class="mc-nfc-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
      <path d="M7.5 16.5a6.5 6.5 0 0 1 0-9"/><path d="M11 19a10 10 0 0 1 0-14"/><path d="M14.5 21.2a13.5 13.5 0 0 1 0-18.4"/>
    </svg>`;
  }
  function cardMeta(u) {
    const raw = (u.memberCardNumber || '5892000000000000').replace(/\D/g, '').padEnd(16, '0').slice(0, 16);
    const formatted = raw.replace(/(.{4})/g, '$1  ').trim();
    const cvv = String(100 + ((Number(raw.slice(-6)) * 7 + 13) % 899));
    const pts = u.points || 0;
    const tier = pts >= 2000
      ? { name: 'ROYAL BLACK', next: null, pct: 100, need: 0 }
      : pts >= 500
        ? { name: 'GOLD ELITE', next: 'ROYAL BLACK', pct: Math.min(100, Math.round(((pts - 500) / 1500) * 100)), need: 2000 - pts }
        : { name: 'BLACK MEMBER', next: 'GOLD ELITE', pct: Math.min(100, Math.round((pts / 500) * 100)), need: 500 - pts };
    return { raw, formatted, cvv, exp: '12/29', pts, tier };
  }
  function cardFacesHtml(u, isStatic = false) {
    const m = cardMeta(u);
    const hotelName = escape((state.settings.name || 'STELLARYS HOTEL').toUpperCase());
    const holder = escape((u.name || 'STELLARYS GUEST').toUpperCase());
    const linkBadge = u.physicalCardUid
      ? (u.physicalCardUid.startsWith('ORDERED:')
        ? (lang === 'en' ? 'Pending Front Desk issuance' : 'Đang chờ Lễ tân in & cấp thẻ')
        : (lang === 'en' ? 'Physical card active: ' : 'Thẻ cứng đã kích hoạt: ') + escape(u.physicalCardUid))
      : (lang === 'en' ? 'Digital · Request physical card at Reception' : 'Thẻ điện tử · Đăng ký cấp thẻ cứng tại Lễ tân');
    const faceCls = isStatic ? 'mc-face mc-face-static' : 'mc-face';
    const front = `<div class="${faceCls} mc-front">
      <div class="mc-top">
        <div class="mc-brand">${memberLogoSvg()}<div><strong>${hotelName}</strong><small>HOTEL &amp; RETREAT · PRIVILEGE</small></div></div>
        <div class="mc-tier-wrap"><span class="mc-tier">${m.tier.name}</span>${nfcSvg()}</div>
      </div>
      <div class="mc-mid">${chipSvg()}<div class="mc-emblem-lines" aria-hidden="true"><span></span><span></span></div></div>
      <div class="mc-bottom">
        <div class="mc-holder"><small>${lang === 'en' ? 'MEMBER NAME' : 'CHỦ THẺ'}</small><strong>${holder}</strong></div>
        <div class="mc-points"><small>${lang === 'en' ? 'BALANCE' : 'ĐIỂM TÍCH LŨY'}</small><strong>${m.pts.toLocaleString('vi-VN')} <span>PTS</span></strong></div>
      </div>
    </div>`;
    const back = `<div class="${faceCls} mc-back">
      <div class="mc-stripe" aria-hidden="true"></div>
      <div class="mc-back-body">
        <div class="mc-sig-row">
          <div class="mc-sig-strip"><span>AUTHORIZED SIGNATURE</span><em>${holder}</em></div>
          <div class="mc-cvv"><small>CVV</small><strong>${m.cvv}</strong></div>
        </div>
        <div class="mc-number-block">
          <small>${lang === 'en' ? 'CARD NUMBER' : 'SỐ THẺ THÀNH VIÊN'}</small>
          <div class="mc-number">${m.formatted}</div>
        </div>
        <div class="mc-back-foot">
          <div class="mc-back-meta">
            <span><small>VALID THRU</small><strong>${m.exp}</strong></span>
            <span><small>CONCIERGE</small><strong>${escape(state.settings.phone || '028 3822 8899')}</strong></span>
            <small class="mc-link-status">${linkBadge}</small>
          </div>
          <div class="mc-qr" data-card-qr="${escape(m.raw)}"></div>
        </div>
      </div>
    </div>`;
    return { front, back, meta: m };
  }
  async function hydrateCardQrs() {
    const boxes = document.querySelectorAll('[data-card-qr]');
    if (!boxes.length) return;
    const raw = boxes[0].dataset.cardQr;
    try {
      const { svg } = await api(`qr?kind=checkin&code=${encodeURIComponent('STELLARYS-CARD:' + raw)}`);
      boxes.forEach(el => { el.innerHTML = svg; });
    } catch {}
  }

  function account(hash) {
    const t = translate;
    const items = state.bookings.filter(b=>b.isGuest).reverse();
    if(!state.signedIn) {
      $('#page').innerHTML = `<h1>${t('Kỳ nghỉ của tôi','My stays')}</h1>`+action('dang-nhap',t('Đăng nhập','Sign in'))+action('dang-ky',t('Tạo tài khoản','Create account'),'text-button');
      return;
    }
    if(hash.includes('/')) {
      const [page,key] = hash.split('/');
      const group = items.filter(b=>page==='xac-nhan'?b.group===key:b.code===key);
      const needsBankQr = group.length && group.some(b=>b.status==='PENDING' && !b.paid && b.payment==='Chuyển khoản ngân hàng');
      const qrPayAmount = group.reduce((s,b)=>s+(b.depositAmount||b.total-b.paid),0);
      $('#page').innerHTML = `<div class="stack confirmation">${page==='xac-nhan' && group.length && group.every(b=>b.status==='PENDING')?`<div class="notice stack"><b>${t('ĐẶT PHÒNG THÀNH CÔNG','BOOKING CONFIRMED')}</b><h1>${t('Kỳ nghỉ của bạn đã sẵn sàng!','Your stay is ready!')}</h1><p>${t('Cảm ơn ','Thank you ')}${escape(guestName())}. ${t('Đơn đã được lưu. Bạn có thể in phiếu QR hoặc xem lại trong Đơn của tôi.','Your reservation is saved. You can print your QR confirmation or view it under My Stays.')}</p></div>`:''}
        ${needsBankQr?'<div id="confirm-vietqr"></div>':''}
        ${group.map(b=>orderCard(b,true)).join('') || t('Không tìm thấy đơn.','Booking not found.')}
        <div class="box stack"><h3>${t('Hẹn gặp bạn tại Stellarys','See you at Stellarys')}</h3>${t('Nhận phòng từ ','Check-in from ')}${escape(state.settings.checkIn)} · ${t('Trả phòng trước ','Check-out before ')}${escape(state.settings.checkOut)}<p>${t('Vui lòng xuất trình mã QR đặt phòng cùng giấy tờ tùy thân tại lễ tân.','Please present your booking QR code and valid ID at reception.')}</p></div>
        <div class="inline">${action('tai-khoan',t('Xem đơn của tôi','View my stays'))}${action('trang-chu',t('Về trang chủ','Back to home'),'outline')}</div></div>`;
      if(needsBankQr) renderVietQrBox($('#confirm-vietqr'), qrPayAmount, group.map(b=>b.code).join(' '));
      return;
    }
    const tabs = {all:t('Tất cả','All'),PENDING:bookingLabel('PENDING'),CHECKED_IN:bookingLabel('CHECKED_IN'),CHECKED_OUT:bookingLabel('CHECKED_OUT'),CANCELED:bookingLabel('CANCELED')};
    const ptsLog = (state.pointHistory || []);
    let memberHub = '';
    if (profile.role === 'guest') {
      const { front, back, meta } = cardFacesHtml(profile, false);
      const completed = items.filter(i => i.status === 'CHECKED_OUT').length;
      const tierMsg = meta.tier.next
        ? t(`Còn ${meta.tier.need.toLocaleString('vi-VN')} điểm để lên hạng ${meta.tier.next}`, `${meta.tier.need.toLocaleString('vi-VN')} pts away from ${meta.tier.next}`)
        : t('Bạn đang ở hạng thành viên cao nhất', 'You have reached our highest membership tier');
      memberHub = `<section class="member-hub">
        <div class="mc-stage stack">
          <div class="mc-scene" id="member-card-scene" role="button" tabindex="0" aria-label="${t('Chạm để xoay thẻ thành viên','Tap to flip membership card')}">
            <div class="mc-card" id="member-card-3d">${front}${back}</div>
          </div>
          <small class="mc-hint">${t('Chạm vào thẻ để xoay mặt trước / mặt sau','Tap card to flip front / back')}</small>
        </div>
        <div class="member-summary stack">
          <div class="between">
            <div><small>${t('THẺ THÀNH VIÊN STELLARYS','STELLARYS PRIVILEGE CARD')}</small><h2>${meta.tier.name}</h2></div>
            <span class="mc-pts-pill">${meta.pts.toLocaleString('vi-VN')} ${t('điểm','pts')} ≈ ${money(meta.pts * 1000)}</span>
          </div>
          <div class="mc-progress-wrap">
            <div class="mc-progress-track"><span style="width:${meta.tier.pct}%"></span></div>
            <small>${tierMsg}</small>
          </div>
          <div class="mc-stats">
            <div><small>${t('SỐ THẺ','CARD NUMBER')}</small><strong class="mc-stat-num">${meta.formatted}</strong></div>
            <div><small>${t('KỲ NGHỈ HOÀN TẤT','COMPLETED STAYS')}</small><strong>${completed}</strong></div>
          </div>
          <div class="inline mc-actions">
            <button type="button" class="gold mc-btn-gold" data-do="flip-card">${t('Xoay mặt thẻ','Flip card')}</button>
            ${profile.physicalCardUid && !profile.physicalCardUid.startsWith('ORDERED:')
              ? `<span class="mc-active-chip">${t('Thẻ cứng đã kích hoạt','Physical card active')}: <code>${escape(profile.physicalCardUid)}</code></span><button type="button" class="outline mc-btn-dark" data-do="request-card">${t('Yêu cầu cấp lại thẻ','Request replacement')}</button>`
              : profile.physicalCardUid && profile.physicalCardUid.startsWith('ORDERED:')
                ? `<span class="mc-pending-chip">${t('Đã gửi yêu cầu — Lễ tân đang in & cấp thẻ','Request sent — Front Desk is processing')}</span>`
                : `<button type="button" class="outline mc-btn-dark" data-do="request-card">${t('Đăng ký cấp thẻ cứng tại quầy','Request physical card at Reception')}</button>`}
          </div>
          <small class="mc-policy-note">${t('Lưu ý: Việc in và kích hoạt liên kết thẻ cứng do Quầy Lễ tân thực hiện để đảm bảo bảo mật tài khoản.','Note: Physical card printing and NFC/serial activation are handled exclusively by Front Desk for account security.')}</small>
        </div>
      </section>`;
    }
    const ptsCard = profile.role==='guest' ? `<section class="box stack points-history-card">
      <div class="between"><h3>${t('Lịch sử tích & đổi điểm','Points History')}</h3><span class="review-pill">${profile.points||0} ${t('điểm','pts')} ≈ ${money((profile.points||0)*1000)}</span></div>
      <p>${t('Tích 1 điểm cho mỗi 10.000đ khi trả phòng. Dùng trực tiếp ở bước Đặt phòng để giảm tối đa 30% tiền phòng.','Earn 1 point per 10,000₫ upon check-out. Redeem directly at checkout for up to 30% off room charges.')}</p>
      ${ptsLog.length ? `<div class="stack">${ptsLog.slice(0,8).map(p=>`<div class="between pts-row"><span><strong>${escape(p.description)}</strong><small>${new Date(p.createdAt).toLocaleDateString('vi-VN')}</small></span><b class="${p.points>=0?'green':''}">${p.points>=0?'+':''}${p.points} ${t('điểm','pts')}</b></div>`).join('')}</div>` : `<small>${t('Chưa có giao dịch điểm nào.','No point transactions yet.')}</small>`}
    </section>` : '';
    $('#page').innerHTML = `<small>${t('Tài khoản / Đơn của tôi','Account / My stays')}</small><div class="between"><h1>${t('Kỳ nghỉ của tôi','My stays')}</h1><div class="inline"><button class="outline" data-do="password">${t('Đổi mật khẩu','Change password')}</button></div></div><p>${t('Theo dõi kỳ nghỉ, điểm thưởng và thẻ thành viên Stellarys của bạn.','Track your reservations, loyalty points, and Stellarys Privilege Card.')}</p>
      ${guestNotice?message(guestNotice):''}
      ${memberHub}
      <div class="inline">${Object.entries(tabs).map(([key,title])=>`<button class="${tab===key?'gold':'outline'}" data-tab="${key}">${title} (${items.filter(i=>key==='all'||i.status===key).length})</button>`).join('')}</div>
      ${items.filter(i=>tab==='all'||i.status===tab).map(i=>orderCard(i)).join('') || `<p>${t('Chưa có đơn trong mục này.','No bookings in this category.')}</p>`}
      ${ptsCard}
      <div class="box between">${t('Bạn cần hỗ trợ về kỳ nghỉ của bạn?','Need help with your stay?')}${action('booking-policy',t('Chính sách lưu trú →','Stay policy →'),'text-button')}</div>`;
    if (profile.role === 'guest') {
      const scene = $('#member-card-scene');
      const toggleFlip = () => $('#member-card-3d')?.classList.toggle('is-flipped');
      scene?.addEventListener('click', toggleFlip);
      scene?.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggleFlip(); } });
      hydrateCardQrs();
    }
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
    const typeCards = Object.entries(roomTypes).map(([id,t])=>{
      const imgs = (t.images && t.images.length ? t.images : [t.image]);
      return `<form class="stack box room-type-form" data-room-type-edit="${id}">
        <h3>${escape(t.name)} <small>(${escape(id)})</small></h3>
        ${field('Tên hạng phòng','name','text',t.name,'required maxlength="80"')}
        <div class="duo">
          ${field('Giá ngày thường (đ)','price','number',t.price,'required min="1000" max="100000000"')}
          ${field('Sức chứa (khách)','capacity','number',t.capacity,'required min="1" max="12"')}
        </div>
        <div class="duo">
          ${field('Giá cuối tuần T6–T7 (đ)','weekendRate','number',t.weekendRate||t.price,'required min="1000" max="100000000"')}
          ${field('Giá ngày lễ (đ)','holidayRate','number',t.holidayRate||t.price,'required min="1000" max="100000000"')}
        </div>
        <div class="duo">
          ${field('Diện tích (m²)','area','number',t.area,'required min="10" max="500"')}
          ${field('Loại giường','bedLabel','text',t.bedLabel,'required maxlength="60"')}
        </div>
        <label>Mô tả<textarea name="description" rows="2" maxlength="400">${escape(t.description||'')}</textarea></label>
        <div class="stack">
          <label>Ảnh hạng phòng<input name="images" value="${escape(imgs.join(', '))}"></label>
          <div class="upload-row">
            <input type="file" accept="image/jpeg,image/png,image/webp" class="room-file-input" aria-label="Chọn ảnh tải lên">
            <button type="button" class="outline" data-upload-room-image="${id}">Tải ảnh từ máy</button>
          </div>
          <div class="edit-thumbs">${imgs.map(src=>`<span class="edit-thumb"><img src="${escape(src)}" alt=""><button type="button" data-remove-img="${escape(src)}" aria-label="Xóa ảnh">×</button></span>`).join('')}</div>
        </div>
        <button class="gold">Lưu hạng phòng</button>
      </form>`;
    }).join('');
    const roomRows = rooms.map(r=>`<div class="between room-mgmt-row">
      <span><strong>Phòng ${escape(r.roomNumber)}</strong> · Tầng ${r.floor} · ${escape(roomTypes[r.typeId]?.name||r.typeId)} ${badge(roomLabels[roomStatus(r)],roomStatus(r))}</span>
      <button type="button" class="text-button" data-delete-room="${escape(r.id)}">Xóa</button>
    </div>`).join('');
    return panel('Quản lý hạng phòng & giá',`<div class="trio">${typeCards}</div>`) +
      panel('Thêm phòng mới',`<form id="new-room-form" class="operations-form inline-grid">
        ${field('Số phòng (VD: 401)','roomNumber','text','','required pattern="[A-Za-z0-9\\-]{2,12}"')}
        ${field('Tầng','floor','number','4','required min="1" max="50"')}
        <label>Hạng phòng<select name="typeId">${Object.entries(roomTypes).map(([id,t])=>`<option value="${id}">${escape(t.name)}</option>`).join('')}</select></label>
        <button class="gold">Thêm phòng</button>
      </form>`) +
      panel(`Danh sách phòng (${rooms.length} phòng)`,`<div class="stack room-mgmt-list">${roomRows}</div>`);
  }

  const activityLabels={BOOKING_CREATED:'Tạo đơn',BOOKING_CANCELED:'Hủy đơn',CHECKED_IN:'Nhận phòng',CHECKED_OUT:'Trả phòng',
    DEPOSIT_RECEIVED:'Thu cọc',ROOM_RELOCATED:'Đổi phòng',CHARGE_ADDED:'Thêm phí dịch vụ',
    MAINTENANCE_REPORTED:'Báo hỏng phòng',MAINTENANCE_RELEASED:'Hoàn tất sửa phòng',
    REVIEW_SUBMITTED:'Khách gửi đánh giá',REVIEW_APPROVED:'Duyệt đánh giá',REVIEW_HIDDEN:'Ẩn đánh giá',
    REVIEW_PENDING:'Chuyển đánh giá về chờ duyệt',VOUCHER_CREATED:'Tạo mã khuyến mãi',VOUCHER_ENABLED:'Bật mã khuyến mãi',
    VOUCHER_DISABLED:'Tắt mã khuyến mãi',AMENITY_CREATED:'Thêm tiện ích',AMENITY_UPDATED:'Cập nhật tiện ích',
    AMENITY_ENABLED:'Bật tiện ích',AMENITY_DISABLED:'Ẩn tiện ích',IMAGE_UPLOADED:'Tải ảnh phòng',
    ROOM_TYPE_UPDATED:'Cập nhật hạng phòng',PASSWORD_RESET:'Đặt lại mật khẩu OTP',
    WEBHOOK_PAYMENT_RECEIVED:'Tự động nhận VietQR',SHIFT_ASSIGNED:'Phân ca trực',SHIFT_REMOVED:'Xóa ca trực',
    MEMBER_CARD_LINKED:'Liên kết thẻ cứng',MEMBER_CARD_ORDERED:'Khách đăng ký thẻ cứng',
    MEMBER_CARD_ISSUED:'Lễ tân cấp & liên kết thẻ cứng',MEMBER_CARD_REVOKED:'Thu hồi thẻ cứng',
    SETTINGS_UPDATED:'Cập nhật cài đặt',RATE_UPDATED:'Đổi giá phòng'};
  function renderMarketing(){
    const m=state.manage||{vouchers:[],amenities:[],reviews:[],messages:[],activity:[]};
    const reviewStatus={PENDING:'Chờ duyệt',APPROVED:'Đang hiển thị',HIDDEN:'Đã ẩn'};
    const msgStatus={NEW:'Mới',READ:'Đã đọc',REPLIED:'Đã phản hồi'};
    const time=v=>new Date(v).toLocaleString('vi-VN',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Ho_Chi_Minh'});
    const voucherRows=m.vouchers.map(v=>`<tr>
      <td><strong>${escape(v.code)}</strong><small>${escape(v.label)}</small></td>
      <td>${v.type==='percent'?v.value+'%':money(v.value)}</td>
      <td>${v.minNights} đêm</td>
      <td>${v.usedCount} / ${v.maxUses??'∞'}</td>
      <td>${v.expiresAt?displayDate(v.expiresAt):'Không giới hạn'}</td>
      <td>${badge(v.isActive?'Đang bật':'Đã tắt',v.isActive?'EMPTY':'MAINTENANCE')}</td>
      <td><button type="button" class="text-button" data-voucher-toggle="${escape(v.id)}" data-active="${!v.isActive}">${v.isActive?'Tắt':'Bật'}</button></td>
    </tr>`).join('');
    const reviewItems=m.reviews.map(r=>`<article class="mod-item stack">
      <div class="between"><span><strong>${escape(r.guestName)}</strong> · ${r.rating}/5 · ${escape(roomTypes[r.roomTypeId]?.name||'')}<small>${time(r.createdAt)}</small></span>${badge(reviewStatus[r.status]||r.status,r.status==='APPROVED'?'EMPTY':r.status==='HIDDEN'?'MAINTENANCE':'PENDING')}</div>
      <p>“${escape(r.comment)}”</p>
      <form class="inline mod-form" data-review-moderate="${escape(r.id)}">
        <input name="reply" maxlength="400" placeholder="Phản hồi công khai (không bắt buộc)" value="${escape(r.reply||'')}">
        <button class="gold" name="status" value="APPROVED">Duyệt</button>
        <button class="outline" name="status" value="HIDDEN">Ẩn</button>
      </form>
    </article>`).join('');
    const messageItems=m.messages.map(x=>`<article class="mod-item stack">
      <div class="between"><span><strong>${escape(x.name)}</strong> · <a href="mailto:${escape(x.email)}">${escape(x.email)}</a>${x.phone?' · '+escape(x.phone):''}<small>${time(x.createdAt)}</small></span>${badge(msgStatus[x.status]||x.status,x.status==='NEW'?'PENDING':'EMPTY')}</div>
      <p>${escape(x.message)}</p>
      <div class="inline">${x.status!=='READ'?`<button type="button" class="outline" data-message-status="${escape(x.id)}" data-status="READ">Đánh dấu đã đọc</button>`:''}${x.status!=='REPLIED'?`<button type="button" class="text-button" data-message-status="${escape(x.id)}" data-status="REPLIED">Đã phản hồi</button>`:''}</div>
    </article>`).join('');
    const amenityRows=(m.amenities||[]).map(a=>`<tr>
      <td><strong>${escape(a.titleVi)}</strong><small>${escape(a.titleEn)}</small></td>
      <td>${escape(a.icon)}</td>
      <td>${a.sortOrder}</td>
      <td>${badge(a.isActive?'Đang hiện':'Đã ẩn',a.isActive?'EMPTY':'MAINTENANCE')}</td>
      <td><button type="button" class="text-button" data-amenity-toggle="${escape(a.id)}" data-active="${!a.isActive}">${a.isActive?'Ẩn':'Hiện'}</button></td>
    </tr>`).join('');
    const activityRows=m.activity.map(a=>`<div class="log-row"><time>${time(a.createdAt)}</time><div><b>${escape(activityLabels[a.action]||a.action)}${a.target?' · '+escape(a.target):''}</b><small>${escape(a.actorName||'Hệ thống')}${a.detail?' · '+escape(a.detail):''}</small></div></div>`).join('');
    return metrics({'Mã đang bật':m.vouchers.filter(v=>v.isActive).length,'Lượt dùng mã':m.vouchers.reduce((s,v)=>s+v.usedCount,0),
        'Đánh giá chờ duyệt':m.reviews.filter(r=>r.status==='PENDING').length,'Tin nhắn mới':m.messages.filter(x=>x.status==='NEW').length})
      + panel('Mã khuyến mãi',`<div class="table-scroll"><table class="booking-table voucher-table"><thead><tr><th>Mã</th><th>Giảm</th><th>Tối thiểu</th><th>Đã dùng</th><th>Hết hạn</th><th>Trạng thái</th><th></th></tr></thead><tbody>${voucherRows}</tbody></table></div>
        <form id="new-voucher" class="operations-form voucher-form">
          ${field('Mã (chữ in hoa, số)','code','text','','required pattern="[A-Za-z0-9]{3,20}"')}
          <label>Loại giảm<select name="type"><option value="percent">Phần trăm (%)</option><option value="flat">Số tiền / phòng (đ)</option></select></label>
          ${field('Giá trị','value','number','','required min="1"')}
          ${field('Số đêm tối thiểu','minNights','number','1','required min="1" max="30"')}
          ${field('Giới hạn lượt dùng','maxUses','number','','min="1" placeholder="Không giới hạn"')}
          ${field('Ngày hết hạn','expiresAt','date','','')}
          <button class="gold">Tạo mã</button>
        </form>`)
      + panel('Tiện ích hiển thị trang chủ',`<div class="table-scroll"><table class="booking-table voucher-table"><thead><tr><th>Tiện ích</th><th>Biểu tượng</th><th>Thứ tự</th><th>Trạng thái</th><th></th></tr></thead><tbody>${amenityRows}</tbody></table></div>
        <form id="new-amenity" class="operations-form voucher-form">
          ${field('Tên tiếng Việt','titleVi','text','','required minlength="2" maxlength="80"')}
          ${field('Tên tiếng Anh','titleEn','text','','required minlength="2" maxlength="80"')}
          <label>Biểu tượng<select name="icon"><option value="pool">Hồ bơi (pool)</option><option value="spa">Spa (spa)</option><option value="dining">Nhà hàng (dining)</option><option value="shuttle">Đưa đón (shuttle)</option><option value="pin">Vị trí (pin)</option></select></label>
          ${field('Mô tả tiếng Việt','descVi','text','','required minlength="5" maxlength="240"')}
          ${field('Mô tả tiếng Anh','descEn','text','','required minlength="5" maxlength="240"')}
          ${field('Thứ tự','sortOrder','number','5','required min="0" max="99"')}
          <button class="gold">Thêm tiện ích</button>
        </form>`)
      + panel('Đánh giá của khách',`<div class="stack">${reviewItems||'<p>Chưa có đánh giá.</p>'}</div>`)
      + panel('Tin nhắn liên hệ',`<div class="stack">${messageItems||'<p>Chưa có tin nhắn.</p>'}</div>`)
      + panel('Nhật ký hoạt động',`<div class="ledger">${activityRows||'<p>Chưa có hoạt động.</p>'}</div>`);
  }

  const renderSettings = () => panel('Thông tin khách sạn & lưu trú', `<form id="operations-settings" class="operations-form stack">
    <div class="duo">
      <label>Tên khách sạn<input name="name" required maxlength="80" value="${escape(state.settings.name)}"></label>
      <label>Hotline<input name="phone" maxlength="40" value="${escape(state.settings.phone||'')}"></label>
    </div>
    <div class="duo">
      <label>Địa chỉ<input name="address" maxlength="180" value="${escape(state.settings.address||'')}"></label>
      <label>Email liên hệ<input name="email" type="email" maxlength="120" value="${escape(state.settings.email||'')}"></label>
    </div>
    <div class="duo">
      <label>Giờ nhận phòng<input name="checkIn" type="time" required value="${escape(state.settings.checkIn)}"></label>
      <label>Giờ trả phòng<input name="checkOut" type="time" required value="${escape(state.settings.checkOut)}"></label>
    </div>
    <hr>
    <h3>Cấu hình tài khoản nhận chuyển khoản VietQR</h3>
    <div class="duo">
      <label>Mã BIN ngân hàng (VD: 970436 = VCB)<input name="bankId" maxlength="20" value="${escape(state.settings.bankId||'970436')}"></label>
      <label>Tên ngân hàng<input name="bankName" maxlength="60" value="${escape(state.settings.bankName||'Vietcombank')}"></label>
    </div>
    <div class="duo">
      <label>Số tài khoản<input name="bankAccount" maxlength="40" value="${escape(state.settings.bankAccount||'')}"></label>
      <label>Tên chủ tài khoản<input name="bankOwner" maxlength="80" value="${escape(state.settings.bankOwner||'')}"></label>
    </div>
    <div class="inline"><button class="primary-button" type="submit">Lưu cấu hình</button></div></form>`) +
    panel('Webhook xác nhận chuyển khoản tự động (SePay / Casso)',`<div class="stack">
      <p>Cấu hình biến môi trường <code>BANK_WEBHOOK_SECRET</code> trên máy chủ và trỏ Webhook ngân hàng về endpoint sau để tự động gạch nợ khi tiền vào:</p>
      <p><code>POST ${escape(location.origin)}/api/webhooks/bank-transfer</code></p>
      <small>Header: <code>X-Webhook-Secret: &lt;secret&gt;</code> · Body JSON: <code>{"content": "ST-XXXXXXXX", "amount": 500000, "transactionId": "TX123"}</code></small>
    </div>`) +
    panel('Sao lưu cơ sở dữ liệu cục bộ (SQLite)',`<div class="between">
      <p>Tải bản sao lưu tệp <code>backend/prisma/hotel.db</code> về máy tính để lưu trữ an toàn.</p>
      <a class="gold" href="/api/backup" download>Tải bản sao lưu (.db)</a>
    </div>`);

  const navIcons={marketing:'mark',overview:'grid',rooms:'bed',calendar:'calendar',bookings:'calendar',desk:'account',members:'account',housekeeping:'mark',assignments:'people',shifts:'clock',reports:'area',staff:'people',settings:'clock',rates:'bed',cashier:'calendar'};
  function renderOperations(section) {
    const role=roles[state.adminRole];
    const titles={overview:state.adminRole==='manager'?'Điều hành ca':'Tổng quan kinh doanh',calendar:'Lịch phòng 14 ngày',shifts:'Lịch ca trực nhân sự',bookings:'Quản lý đặt phòng',desk:'Nhận và trả phòng',members:'Cấp & quản lý thẻ thành viên',
      housekeeping:state.housekeeperId?'Công việc của tôi':'Buồng phòng',cashier:'Sổ thu trong ngày',reports:'Báo cáo kinh doanh',rates:'Quản lý hạng phòng & Phòng',marketing:'Ưu đãi, đánh giá & liên hệ'};
    const links={...sectionLabels};
    if(state.adminRole==='manager') links.overview='Điều hành ca';
    if(state.housekeeperId) links.housekeeping='Việc của tôi';
    $('#admin-view').dataset.role=state.adminRole;
    $('.operations-sidebar .logo').textContent=state.settings.name;
    $('#admin-hotel-name').textContent=new Date(dateInput()).toLocaleDateString('vi-VN',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
    $('#admin-identity').innerHTML=`<span class="avatar">${escape(profile.name.slice(0,1))}</span><div>${escape(profile.name)}<small>${escape(profile.email)}</small></div>`;
    $('#staff-role').textContent=role.name;
    const cleaningCount=rooms.filter(room=>hasCleaningTask(room)&&ownsCleaningTask(room)).length;
    const pendingCardsCount=(state.members||[]).filter(m=>m.physicalCardUid?.startsWith('ORDERED:')).length;
    $('#admin-nav').innerHTML=role.sections.map(item=>`<a href="#quan-tri/${item}"${item===section?' aria-current="page"':''}>${icon(navIcons[item])}${links[item]}${item==='housekeeping'&&cleaningCount?`<span class="nav-count">${cleaningCount}</span>`:item==='members'&&pendingCardsCount?`<span class="nav-count">${pendingCardsCount}</span>`:''}</a>`).join('');
    ops=window.createHotelOps({state,rooms,roomTypes,roomStatus,findRoom,roomLabels,bookingLabels,housekeepers,
      dateInput,displayDate,money,escape,icon,action,row,panel,popup,send,saved,badge,metrics,canAccess,processReservation,
      printReceipt,askConfirm,cardMeta,ui:opView,current:()=>state,reopen:code=>ops.handle('booking:'+code),rerender:route,
      setDesk:status=>{deskStatus=status;selectedBooking=null;}});
    const sections={overview:dashboard,rooms:ops.board,calendar:ops.calendar,bookings:reservations,desk,members:ops.members,housekeeping:ops.tasks,
      assignments:renderAssignments,shifts:ops.shifts,reports:ops.reports,cashier:()=>ops.payments(dateInput()),rates,staff:renderStaff,settings:renderSettings,marketing:renderMarketing};
    const quick=['bookings','desk','rooms','calendar'].includes(section)&&!state.housekeeperId;
    const buttons=quick?ops.btn('new','＋ Tạo đặt phòng','gold'):section==='housekeeping'&&canAccess('assignments')?action('quan-tri/assignments','Phân công'):'';
    $('#admin-content').innerHTML=`<header class="operations-title between"><div><h1>${titles[section]||links[section]}</h1></div>
      <div class="inline">${section==='bookings'||section==='cashier'||section==='shifts'?ops.btn('print','In danh sách'):''}${buttons}</div></header>
      ${operationsNotice?`<p id="operations-notice" class="reservation-notice" role="status" tabindex="-1">${escape(operationsNotice)}</p>`:''}${sections[section]()}`;
    const staffSel=$('#shift-staff-select');
    if(staffSel) {
      const syncShiftOptions=()=>{
        const opt=staffSel.selectedOptions[0];
        const r=opt?.dataset.role||'';
        const defs=(state.shiftDefinitions||[]).filter(d=>d.departments.includes(r));
        const typeSel=$('#shift-type-select');
        if(typeSel) typeSel.innerHTML=defs.map(d=>`<option value="${d.code}">${escape(d.label)} (${escape(d.time)})</option>`).join('');
      };
      staffSel.onchange=syncShiftOptions;
    }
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

  async function processReservation(code,deposit=false) {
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
    const ok = await askConfirm({
      title,
      message: `${title} phòng ${room} · ${item.guestName}?${amount ? ' Xác nhận đã thu ' + money(amount) + '.' : ''}`,
      confirmText: title
    });
    if(!ok) return;
    send('bookings/'+code+'/'+action,{expected:{roomId:item.roomId,total:item.total,paid:item.paid}},()=>saved(action==='checkout'?'Đã trả phòng '+room+' và chuyển sang Cần dọn.':title+' thành công · '+code));
  }

  function updateCheckOutDate() {
    dateOut.min = dateIn.value ? new Date(Date.parse(dateIn.value) + dayLength).toISOString().slice(0, 10) : '';
    dateOut.max = dateIn.value ? new Date(Date.parse(dateIn.value) + 30*dayLength).toISOString().slice(0,10) : '';
    if (dateOut.value < dateOut.min || dateOut.value > dateOut.max) dateOut.value = dateOut.min;
  }


  const originalPolicyVi = $('#policy')?.innerHTML || '';
  function renderPolicy() {
    const el = $('#policy');
    if(!el) return;
    if(lang === 'vi') { el.innerHTML = originalPolicyVi; return; }
    el.innerHTML = `<small>Home  /  Support  /  Stay policy</small><h1>A clear stay from before you arrive</h1><b>Stay policy & fee schedule</b><p>Learn how rates work for families, pets, business travel, extended stays, and early departures.</p>
      <div class="warm"><h3>Transparent pricing before confirmation</h3><p>Long-stay discounts, corporate rates, pet surcharges, and loyalty point redemptions are itemized directly at checkout before you confirm.</p></div>
      <h2>01  /  Accompanying guests</h2>
      <div class="duo"><article class="box stack"><h3>Children & bedding</h3><p>Ages are calculated on the check-in date.</p><div class="rule"><b>Under 6 years old</b><p>Complimentary stay and breakfast when sharing existing bedding with parents.</p></div>
<div class="rule"><b>Ages 6 to 11</b><p>Complimentary shared bedding; optional breakfast surcharge of 150,000–400,000₫/child/night.</p></div>
<div class="rule"><b>12 years and older</b><p>Counted toward adult room occupancy and standard rates.</p></div>
<p>Guests under 18 must be accompanied by a parent or legal guardian.</p></article>
      <article class="box stack"><h3>Pets & service animals</h3><p>Per room / per night surcharge</p><div class="rule"><b>Small · up to 5 kg</b><p>150,000₫ / night</p></div>
<div class="rule"><b>Medium · 5–15 kg</b><p>300,000₫ / night</p></div>
<div class="rule"><b>Large · over 15 kg</b><p>Please contact reception prior to booking</p></div><div class="notice"><h3>Service animals: Free</h3><p>No pet surcharge applies. Please notify us in advance so our team can assist you.</p></div></article></div>
      <h2>02  /  Rates, discounts & loyalty points</h2><p>Discounts apply automatically to room charges (non-stackable between corporate and long-stay — the better discount applies).</p><div class="box stack">
        <div class="scroll"><table><tr><td>Rate plan</td><td>Eligibility</td><td>Automatic discount</td><td>Notes</td></tr>
<tr><td>Standard</td><td>1–6 nights</td><td>Listed daily / weekend / holiday rate</td><td>Weekend applies Fri–Sat</td></tr>
<tr><td>Corporate</td><td>Business travel checkbox</td><td>10% off</td><td>Company name & tax code</td></tr>
<tr><td>Extended stay</td><td>7–29 consecutive nights</td><td>15% off</td><td>Applied automatically</td></tr>
<tr><td>Monthly stay</td><td>30 consecutive nights</td><td>25% off</td><td>Applied automatically</td></tr></table></div>
<p>Stellarys Loyalty Points: earn 1 point per 10,000₫ upon check-out and redeem up to 30% of your next room charge (1 point = 1,000₫).</p>
      </div>
      <h2>03  /  Early check-out & cancellations</h2><p>Pending unpaid reservations can be canceled directly under My Stays (vouchers and redeemed points are restored automatically). For checked-in early departures:</p>
      <div class="trio"><div class="notice stack"><b>48+ hours notice</b><h2>100% refund</h2><p>On remaining unused nights.</p></div><div class="warm stack"><b>24 to under 48 hours</b><h2>50% refund</h2><p>On remaining unused nights.</p></div><div class="soft stack"><b>Under 24 hours / no notice</b><h2>Non-refundable</h2><p>Applies to unannounced early departures.</p></div></div>
      <p>Need assistance before booking? Reach out via our homepage contact form or hotline ${escape(state.settings.phone)}.</p>`;
  }

  function showGuest(hash) {
    const t = translate;
    const authPage = ['dang-nhap','dang-ky'].includes(hash);
    $('#auth').hidden = !authPage;
    $('#guest-view').hidden = authPage;
    if(authPage) return auth(hash==='dang-ky');
    $('#guest-view').classList.toggle('resort-home',['','trang-chu','hang-phong','trai-nghiem','uu-dai','tim-phong','amenities','reviews','contact-map'].includes(hash));
    header();
    const policy = hash==='booking-policy';
    const page = ['tai-khoan','dat-phong','chi-tiet','xac-nhan','tra-cuu'].includes(hash.split('/')[0]);
    $('#policy').hidden = !policy;
    $('#page').hidden = !page;
    $('#browse').hidden = page || policy;
    if(page) return hash==='dat-phong'?checkout():hash==='tra-cuu'?quickLookup():account(hash);
    if(policy) { renderPolicy(); return; }
    selectedTypeId = null;
    searched = hash==='phong';
    $('#browse').classList.toggle('searching',searched);
    $('#welcome').hidden = searched || !guestNotice;
    $('#welcome').innerHTML = message(guestNotice);
    $('#intro h1').innerHTML=t('Nghỉ giữa <em>Sài Gòn</em>','A stay in <em>Saigon</em>');
    $('#intro a').innerHTML=t('Khám phá phòng nghỉ','Explore rooms')+icon('down');
    $('#all-photos').innerHTML=icon('grid')+t('Xem ảnh','Photos');
    $('#intro [data-slide="-1"]').innerHTML=icon('left');
    $('#intro [data-slide="1"]').innerHTML=icon('right');
    changePhoto(0);
    resetHeroTimer();
    $('#room-title small').textContent=t('PHÒNG & SUITE','ROOMS & SUITES');
    $('#room-title h2').textContent=t('Chọn phòng cho kỳ nghỉ','Find your room');
    $('#room-title .text-button').textContent=t('Xem tất cả phòng →','View all rooms →');
    $('#search-title h1').textContent=t('Phòng còn trống','Available rooms');
    $('#uu-dai h2').textContent=t('Thông tin lưu trú','Stay information');
    $('#uu-dai a').textContent=t('Xem chính sách lưu trú →','View stay policy →');
    $('#arrival-time').textContent=t('từ ','from ')+state.settings.checkIn;
    $('#departure-time').textContent=t('trước ','before ')+state.settings.checkOut;
    renderRooms();
    renderHomeSections();
    setupReveal();
    syncHeaderScroll();
    if(hash==='hang-phong') $('#listing').scrollIntoView();
    if(['trai-nghiem','uu-dai','tim-phong','amenities','reviews','contact-map'].includes(hash)) (document.getElementById(hash)||$('#room-search')).scrollIntoView();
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
    if(e.target.matches('.member-lookup')) {
      const q=e.target.value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replaceAll('đ','d').trim();
      document.querySelectorAll('tr[data-member-row]').forEach(tr=>{
        const hay=tr.dataset.memberRow.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll('đ','d');
        tr.hidden=!hay.includes(q);
      });
      return;
    }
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
      if(!$('#admin-content form[data-edited]')) { location.reload(); return; }
      askConfirm({
        title: 'Tải lại dữ liệu',
        message: 'Bỏ các thay đổi chưa lưu để tải dữ liệu mới?',
        confirmText: 'Tải lại',
        danger: true
      }).then(ok => { if(ok) location.reload(); });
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
    if(d.do==='forgot') {
      const t = translate;
      popup(t('Khôi phục mật khẩu qua OTP','Reset password via OTP'),`<form id="forgot-step1" class="stack">
        <p>${t('Nhập email tài khoản của bạn để nhận mã xác nhận 6 chữ số.','Enter your account email to receive a 6-digit verification code.')}</p>
        ${field('Email','email','email','','required')}
        <button class="gold">${t('Gửi mã xác nhận','Send verification code')}</button>
      </form><form id="forgot-step2" class="stack" hidden>
        <p id="forgot-msg" class="notice"></p>
        <input type="hidden" name="email">
        ${field(t('Mã OTP (6 chữ số)','OTP code (6 digits)'),'code','text','','required pattern="[0-9]{6}" maxlength="6" placeholder="123456"')}
        ${field(t('Mật khẩu mới (tối thiểu 8 ký tự)','New password (min. 8 chars)'),'password','password','','required minlength="8" autocomplete="new-password"')}
        <button class="gold">${t('Đặt lại mật khẩu','Reset password')}</button>
      </form>`);
      $('#forgot-step1').onsubmit = async ev => {
        ev.preventDefault();
        const emailVal = String(new FormData(ev.target).get('email')||'').trim();
        try {
          const res = await api('forgot-password',{email:emailVal});
          $('#forgot-step1').hidden = true;
          const s2 = $('#forgot-step2');
          s2.hidden = false;
          s2.elements.email.value = emailVal;
          $('#forgot-msg').textContent = res.devCode
            ? t(`Mã OTP cục bộ của bạn là: ${res.devCode} (hiệu lực 10 phút).`,`Your local OTP code is: ${res.devCode} (valid 10 mins).`)
            : t('Nếu email tồn tại, mã xác nhận 6 số đã được gửi.','If the email exists, a 6-digit code has been sent.');
        } catch(err) { popup(t('Lỗi','Error'), escape(err.message)); }
      };
      $('#forgot-step2').onsubmit = async ev => {
        ev.preventDefault();
        try {
          await api('reset-password', Object.fromEntries(new FormData(ev.target)));
          dialog.close();
          popup(t('Thành công','Success'), `<p>${t('Đã đặt lại mật khẩu thành công. Bạn có thể đăng nhập bằng mật khẩu mới.','Password has been reset. You can now sign in with your new password.')}</p>`);
        } catch(err) { popup(t('Chưa thể đặt lại','Reset failed'), escape(err.message)); }
      };
      return;
    }
    if(d.do==='password'){
      popup('Đổi mật khẩu',`<form id="change-pass" class="stack">${field('Mật khẩu hiện tại','current','password')}${field('Mật khẩu mới','password','password','','required minlength="8"')}<button class="gold">Lưu mật khẩu</button></form>`);
      $('#change-pass').onsubmit=event=>{
        event.preventDefault();
        send('password',Object.fromEntries(new FormData(event.target)),()=>{dialog.close(); popup('Tài khoản','Đã thay đổi mật khẩu.');});
      };
    }
    if(d.staff) {
      const activating = d.active === 'true';
      askConfirm({
        title: activating ? 'Mở khóa tài khoản' : 'Khóa tài khoản nhân viên',
        message: activating
          ? 'Cho phép nhân viên này đăng nhập lại vào hệ thống?'
          : 'Tài khoản sẽ bị đăng xuất ngay và gỡ khỏi phân công vệ sinh.',
        confirmText: activating ? 'Mở khóa' : 'Khóa tài khoản',
        danger: !activating
      }).then(ok => {
        if(ok) send('staff/status',{id:d.staff,active:activating},()=>saved('Đã cập nhật nhân viên.'));
      });
      return;
    }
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
    if(d.toastClose) { button.closest('.toast-card')?.remove(); return; }
    if(d.toastBooking) {
      button.closest('.toast-card')?.remove();
      if($('#admin-view').hidden) location.hash='quan-tri/bookings';
      setTimeout(()=>ops?.handle('booking:'+d.toastBooking), 80);
      return;
    }
    if(d.do==='flip-card') { $('#member-card-3d')?.classList.toggle('is-flipped'); return; }
    if(d.staffPrintCard && ['owner','manager','receptionist'].includes(state.adminRole)) {
      const target=(state.members||[]).find(m=>m.id===d.staffPrintCard);
      if(!target) return;
      const { front, back } = cardFacesHtml(target, true);
      popup(`In thẻ cứng · ${escape(target.name)}`, `<div class="card-print-sheet stack" id="printable-member-card">
        <p class="no-print">Bản in dành riêng cho Quầy Lễ tân chuẩn CR80 (85.6 × 53.98 mm, có vạch cắt). Khi in nhớ bật “Background graphics / Đồ họa nền” để giữ đúng màu đen &amp; chữ vàng.</p>
        <div class="card-print-grid">
          <div class="card-print-slot"><small class="no-print">Mặt trước</small>${front}</div>
          <div class="card-print-slot"><small class="no-print">Mặt sau</small>${back}</div>
        </div>
        <div class="inline no-print">
          <button type="button" class="gold" data-do="print">In thẻ 2 mặt / Lưu PDF</button>
          <button type="button" class="outline" data-staff-issue-card="${escape(target.id)}">Liên kết mã thẻ cứng</button>
          <button type="button" class="outline" data-do="close">Đóng</button>
        </div>
      </div>`);
      hydrateCardQrs();
      return;
    }
    if(d.staffIssueCard && ['owner','manager','receptionist'].includes(state.adminRole)) {
      const target=(state.members||[]).find(m=>m.id===d.staffIssueCard);
      if(!target) return;
      const meta=cardMeta(target);
      const isLinked=Boolean(target.physicalCardUid && !target.physicalCardUid.startsWith('ORDERED:'));
      const currentReq=target.physicalCardUid?.startsWith('ORDERED:')
        ? (target.physicalCardUid.includes('METAL')?'Khách yêu cầu: Kim loại đen khắc vàng (450.000đ)':'Khách yêu cầu: PVC đen nhám chữ vàng (150.000đ)')
        : '';
      popup(`Kích hoạt & liên kết thẻ cứng · ${escape(target.name)}`, `<div class="stack link-card-modal">
        <div class="soft stack">
          <div><strong>${escape(target.name)}</strong> · ${escape(target.email||'')}</div>
          <div>Số thẻ: <code>${meta.formatted}</code> · Hạng: <strong>${meta.tier.name}</strong> (${meta.pts} pts)</div>
          ${currentReq?`<div class="mc-req-note">${currentReq}</div>`:''}
        </div>
        <form id="staff-issue-form" class="stack">
          ${field('Mã Serial / NFC UID trên thẻ cứng (6–32 ký tự)','serial','text',isLinked?target.physicalCardUid:'','required pattern="[A-Za-z0-9\\-]{6,32}" placeholder="VD: ST-NFC-88421"')}
          <div class="inline">
            <button class="gold" type="submit">${isLinked?'Cập nhật mã thẻ cứng':'Kích hoạt & Liên kết'}</button>
            <button type="button" class="outline" data-staff-print-card="${escape(target.id)}">Mở bản in 2 mặt</button>
          </div>
        </form>
        ${isLinked?`<hr><div class="between"><small>Nếu khách làm mất hoặc hỏng thẻ cũ, thu hồi trước khi cấp thẻ mới.</small><button type="button" class="danger-btn" id="staff-revoke-card">Thu hồi thẻ</button></div>`:''}
      </div>`);
      $('#staff-issue-form').onsubmit=ev=>{
        ev.preventDefault();
        const serial=String(new FormData(ev.target).get('serial')||'');
        send('staff/member-card',{action:'issue',userId:target.id,serial},()=>{
          dialog.close();
          saved(`Đã kích hoạt & liên kết thẻ cứng ${serial.toUpperCase()} cho ${target.name}.`);
        });
      };
      if($('#staff-revoke-card')) $('#staff-revoke-card').onclick=()=>{
        askConfirm({
          title:'Thu hồi thẻ cứng',
          message:`Gỡ liên kết thẻ cứng ${target.physicalCardUid} khỏi tài khoản ${target.name}?`,
          confirmText:'Thu hồi',
          danger:true
        }).then(ok=>{
          if(ok) send('staff/member-card',{action:'revoke',userId:target.id},()=>{
            dialog.close();
            saved(`Đã thu hồi thẻ cứng của ${target.name}.`);
          });
        });
      };
      return;
    }
    if(d.do==='request-card') {
      const t = translate;
      popup(t('Đăng ký cấp thẻ cứng tại quầy Lễ tân','Request physical card at Reception'),`<div class="stack link-card-modal">
        <p>${t('Thẻ cứng Đen chữ Vàng sẽ được quầy Lễ tân in, kiểm tra thông tin và kích hoạt liên kết trực tiếp với tài khoản của bạn.','Physical Black & Gold cards are printed and activated by Reception directly for your account.')}</p>
        <form id="card-order-form" class="stack box">
          <label>${t('Chất liệu thẻ','Card material')}<select name="material">
            <option value="PVC_BLACK">${t('Thẻ PVC Đen Nhám chữ Vàng — 150.000đ','Matte Black PVC w/ Gold Foil — 150,000₫')}</option>
            <option value="METAL_BLACK_GOLD">${t('Thẻ Kim Loại Đen khắc Vàng (VIP) — 450.000đ','Engraved Black Metal Gold (VIP) — 450,000₫')}</option>
          </select></label>
          <label>${t('Hình thức nhận thẻ','Delivery method')}<select name="delivery" id="card-delivery-select">
            <option value="RECEPTION">${t('Nhận trực tiếp tại quầy lễ tân','Pick up at reception')}</option>
            <option value="SHIPPING">${t('Giao tận nơi','Home delivery')}</option>
          </select></label>
          ${field(t('Số điện thoại liên hệ *','Contact phone *'),'phone','tel','','required pattern="[0-9 +]{8,18}"')}
          <div id="card-address-wrap" hidden>${field(t('Địa chỉ giao thẻ','Delivery address'),'address','text','','maxlength="240"')}</div>
          <button class="gold">${t('Gửi yêu cầu cấp thẻ cứng','Submit card request')}</button>
        </form>
      </div>`);
      const delSel = $('#card-delivery-select');
      if (delSel) delSel.onchange = () => { $('#card-address-wrap').hidden = delSel.value !== 'SHIPPING'; };
      $('#card-order-form').onsubmit = ev => {
        ev.preventDefault();
        const fd = Object.fromEntries(new FormData(ev.target));
        send('member-card', { action: 'order', ...fd }, () => {
          dialog.close();
          guestNotice = t('Đã gửi yêu cầu cấp thẻ cứng. Vui lòng nhận và kích hoạt tại quầy Lễ tân.','Physical card request submitted. Reception will print and activate your card.');
          account('tai-khoan');
        });
      };
      return;
    }
    if(d.shiftDelete) {
      askConfirm({
        title: 'Xóa ca trực',
        message: 'Gỡ ca trực này khỏi lịch làm việc?',
        confirmText: 'Xóa ca',
        danger: true
      }).then(ok => {
        if (ok) send('shifts/delete', { id: d.shiftDelete }, () => saved('Đã xóa ca trực.'));
      });
      return;
    }
    if(d.voucherToggle) { send('vouchers/toggle',{id:d.voucherToggle,active:d.active==='true'},()=>saved('Đã cập nhật mã khuyến mãi.')); return; }
    if(d.amenityToggle) { send('amenities/toggle',{id:d.amenityToggle,active:d.active==='true'},()=>saved('Đã cập nhật tiện ích.')); return; }
    if(d.uploadRoomImage) {
      const form = button.closest('form');
      const fileInput = form?.querySelector('.room-file-input');
      const file = fileInput?.files?.[0];
      if(!file) return popup('Chọn ảnh','Vui lòng chọn một tệp ảnh (JPG, PNG, WebP) trước khi bấm tải lên.');
      button.disabled = true;
      button.textContent = 'Đang tải…';
      const fd = new FormData();
      fd.append('file', file);
      fetch('/api/upload/room-image',{method:'POST',headers:{'X-Stellarys':'1'},body:fd})
        .then(async r=>{const b=await r.json(); if(!r.ok) throw new Error(b.error||'Không thể tải ảnh.'); return b;})
        .then(({path:imgPath})=>{
          const inp = form.elements.images;
          const list = String(inp.value||'').split(',').map(s=>s.trim()).filter(Boolean);
          list.push(imgPath);
          inp.value = list.join(', ');
          fileInput.value = '';
          const strip = form.querySelector('.edit-thumbs');
          if(strip) strip.insertAdjacentHTML('beforeend',`<span class="edit-thumb"><img src="${escape(imgPath)}" alt=""><button type="button" data-remove-img="${escape(imgPath)}" aria-label="Xóa ảnh">×</button></span>`);
          form.dataset.edited = '1';
        })
        .catch(err=>popup('Tải ảnh thất bại',escape(err.message)))
        .finally(()=>{ button.disabled=false; button.textContent='Tải ảnh từ máy'; });
      return;
    }
    if(d.removeImg) {
      const form = button.closest('form');
      const inp = form?.elements.images;
      if(inp) {
        const list = String(inp.value||'').split(',').map(s=>s.trim()).filter(x=>x && x!==d.removeImg);
        inp.value = list.join(', ');
        form.dataset.edited = '1';
      }
      button.closest('.edit-thumb')?.remove();
      return;
    }
    if(d.messageStatus) { send('contact/status',{id:d.messageStatus,status:d.status},()=>saved('Đã cập nhật tin nhắn.')); return; }
    if(d.reviewWrite) {
      const t=translate, code=d.reviewWrite;
      const levels={5:t('Tuyệt vời','Excellent'),4:t('Rất tốt','Very good'),3:t('Ổn','Good'),2:t('Chưa tốt','Fair'),1:t('Kém','Poor')};
      popup(t('Đánh giá kỳ nghỉ','Review your stay'),`<form id="review-form" class="stack">
        <p>${t('Mã đơn','Booking')} <b>${escape(code)}</b></p>
        <label>${t('Mức độ hài lòng','Rating')}<select name="rating">${[5,4,3,2,1].map(n=>`<option value="${n}">${n} / 5 · ${levels[n]}</option>`).join('')}</select></label>
        <label>${t('Nhận xét (tối thiểu 10 ký tự)','Comment (min. 10 characters)')}<textarea name="comment" rows="4" required minlength="10" maxlength="600"></textarea></label>
        <button class="gold">${t('Gửi đánh giá','Submit review')}</button></form>`);
      $('#review-form').onsubmit=ev=>{
        ev.preventDefault();
        const f=new FormData(ev.target);
        send('reviews',{code,rating:Number(f.get('rating')),comment:String(f.get('comment'))},()=>{
          dialog.close();
          guestNotice=t('Cảm ơn bạn! Đánh giá sẽ hiển thị sau khi khách sạn duyệt.','Thank you! Your review will appear after approval.');
          account('tai-khoan');
        });
      };
      return;
    }
    if(d.receipt) { printReceipt(d.receipt); return; }
    if(d.deleteRoom) {
      askConfirm({
        title: 'Xóa phòng',
        message: 'Xóa phòng này khỏi danh sách? Chỉ xóa được các phòng chưa có lịch sử đặt.',
        confirmText: 'Xóa phòng',
        danger: true
      }).then(ok => {
        if(ok) send('rooms/delete',{id:d.deleteRoom},()=>saved('Đã xóa phòng.'));
      });
      return;
    }
    if(d.roomThumb) {
      const mainImg = $('#room-preview-main');
      if(mainImg) mainImg.src = d.roomThumb;
      document.querySelectorAll('[data-room-thumb]').forEach(el=>el.setAttribute('aria-pressed',String(el===button)));
      return;
    }
    if(d.language) {
      lang=d.language;
      try { localStorage.setItem('stellarys-lang', lang); } catch {}
      document.documentElement.lang=lang;
      closeLangMenu();
      route();
      return;
    }
    if(d.do==='reset') {
      options.work=options.pet=false;
      filters();
      $('#sort').value='asc';
      renderRooms();
    }
    if(d.do==='logout') send('logout',{},()=>{ try { sessionStorage.removeItem(draftKey); } catch {} location.hash='trang-chu'; location.reload(); });
    if(d.roomType) {
      const t = translate;
      if(state.housekeeperId) return popup(t('Tài khoản buồng phòng','Housekeeping account'),action(portal(),t('Xem việc được giao','View assigned tasks')));
      selectedTypeId=d.roomType;
      const type=roomTypes[selectedTypeId];
      const dates=selectedDates();
      const canBook=availableRooms(selectedTypeId,dates).length>=options.quantity;
      const quote=quoteStay(type,dates);
      const imgs=(type.images&&type.images.length?type.images:[type.image]);
      popup(type.name,`<div class="room-preview">
        <div class="room-gallery-col stack">
          <img id="room-preview-main" src="${imgs[0]}" alt="${escape(type.name)}">
          ${imgs.length>1?`<div class="room-thumbs">${imgs.map((src,i)=>`<button type="button" data-room-thumb="${escape(src)}" aria-pressed="${i===0}"><img src="${escape(src)}" alt="${escape(type.name)} ${i+1}"></button>`).join('')}</div>`:''}
        </div>
        <div class="stack">
        ${roomFacts(type)}
        <p>${escape(type.view)} · ${escape(type.description)}</p>
        <p>${type.amenities.map(k=>({breakfast:t('Bữa sáng','Breakfast'),balcony:t('Ban công riêng','Private balcony'),pool:t('Hướng hồ bơi','Pool view'),bath:t('Bồn tắm','Bathtub')})[k]).join(' · ')} · ${t('Wi-Fi miễn phí','Free Wi-Fi')}</p>
        <details><summary>${t('Xem sơ đồ phòng','View floor plan')}</summary>${renderFloorPlan(selectedTypeId,type)}</details>
        <hr>${row(displayDate(dates.checkIn)+' – '+displayDate(dates.checkOut),dates.nights+' '+t('đêm','nights'))}
        <p>${roomSummary()}</p>
        ${canBook?`${row(t('Tổng tiền','Total'),money(quote.total*options.quantity))}
          ${row(t('Tiền cọc','Deposit'),quote.depositAmount?money(quote.depositAmount*options.quantity):t('Không cần cọc','No deposit required'))}
          <button class="gold" data-do="book">${state.signedIn?t('Tiếp tục đặt phòng','Continue to booking'):t('Đăng nhập để đặt phòng','Sign in to book')}</button>`:
          `<p>${dates.error||t('Phòng này chưa phù hợp với ngày hoặc số khách đã chọn.','This room does not match your selected dates or guests.')}</p>`}
        <button class="text-button" data-do="adjust">${t('Đổi ngày hoặc số khách →','Change dates or guests →')}</button></div></div>`);
    }
    if(d.do==='adjust') { selectedTypeId=null; dialog.close(); $('#room-search').scrollIntoView({block:'center'}); $('#party').focus({preventScroll:true}); }
    if(d.do==='book') { rememberStay(selectedTypeId); dialog.close(); location.hash=state.signedIn?'dat-phong':'dang-nhap'; }
    if(d.tab) { tab=d.tab; account('tai-khoan'); }
    if(d.cancel && state.signedIn) {
      const t = translate;
      askConfirm({
        title: t('Hủy đặt phòng','Cancel booking') + ' ' + d.cancel,
        message: t('Phòng sẽ được trả lại danh sách trống và hoàn lại lượt mã khuyến mãi / điểm thành viên (nếu có).','The room will be released and any voucher use or redeemed points will be refunded.'),
        confirmText: t('Hủy đặt phòng','Cancel booking'),
        cancelText: t('Giữ lại','Keep booking'),
        danger: true
      }).then(ok => {
        if(!ok) return;
        send('bookings/'+d.cancel+'/cancel',{},()=>{
          guestNotice=t('Đã hủy đặt phòng ','Canceled booking ')+d.cancel;
          account('tai-khoan');
        });
      });
      return;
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
    else if(form.id==='new-shift-form') {
      send('shifts',{staffUserId:data.staffUserId,workDate:data.workDate,shiftType:data.shiftType,position:data.position||'',notes:data.notes||''},()=>saved('Đã lưu phân ca trực.'));
    }
    else if(form.id==='new-voucher') {
      send('vouchers',{code:data.code,type:data.type,value:Number(data.value),minNights:Number(data.minNights||1),
        maxUses:data.maxUses?Number(data.maxUses):null,expiresAt:data.expiresAt||null},()=>saved('Đã tạo mã '+String(data.code).toUpperCase()+'.'));
    }
    else if(form.id==='new-amenity') {
      send('amenities',{icon:data.icon,titleVi:data.titleVi,titleEn:data.titleEn,descVi:data.descVi,descEn:data.descEn,
        sortOrder:Number(data.sortOrder||5)},()=>saved('Đã thêm tiện ích '+data.titleVi+'.'));
    }
    else if(form.dataset.reviewModerate) {
      send('reviews/moderate',{id:form.dataset.reviewModerate,status:event.submitter?.value||'APPROVED',reply:data.reply||''},()=>saved('Đã cập nhật đánh giá.'));
    }
    else if(form.id==='new-room-form') send('rooms',{roomNumber:data.roomNumber,floor:Number(data.floor),typeId:data.typeId},()=>saved('Đã thêm phòng '+data.roomNumber+'.'));
    else if(form.dataset.roomTypeEdit) {
      const images=String(data.images||'').split(',').map(s=>s.trim()).filter(Boolean);
      send('room-types',{id:form.dataset.roomTypeEdit,name:data.name,price:Number(data.price),
        weekendRate:Number(data.weekendRate||data.price),holidayRate:Number(data.holidayRate||data.price),
        capacity:Number(data.capacity),area:Number(data.area),bedLabel:data.bedLabel,description:data.description,images},()=>saved('Đã cập nhật hạng phòng '+data.name+'.'));
    }
    else if(form.dataset.rate) send('rates',{type:form.dataset.rate,price:Number(data.price)},()=>saved('Đã lưu giá phòng.'));
  });

  async function start() {
    applyState(await api('state'));
    restoreStay();
    window.addEventListener('scroll', syncHeaderScroll, { passive: true });
    if (backToTop) backToTop.onclick = () => window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
    window.addEventListener('hashchange',()=>{
      operationsNotice='';
      $('#handover-announcement').hidden=true;
      window.scrollTo({top:0,behavior:'instant'});
      route();
      syncHeaderScroll();
    });
    route();
    syncHeaderScroll();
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
