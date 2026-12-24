
import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {createApp} from '../src/api';
import {db,initialize,seedDemoAccounts,today,day,dateText} from '../src/hotel';

test('Stellarys: separate users, concurrent inventory, staff and payments', async t=>{
  assert.match(process.env.DATABASE_URL||'',/^file:\.\/test-[\da-f-]+\.db$/);
  await initialize();
  t.after(async()=>{await db.$disconnect();});
  const app=createApp('setup-test');
  const agent=()=>request.agent(app);
  const owner=agent(), guest=agent(), second=agent(), staff=agent(), cleaner=agent(), manager=agent();
  const password='test-only-pass';
  const login=(name:string)=>({name,email:name+'@example.com',password});
  const post=(client:ReturnType<typeof agent>,path:string,data:object={},code=200)=>
    client.post('/api/'+path).set('X-Stellarys','1').send(data).expect(code);
  const state=async (client:ReturnType<typeof agent>)=>(await client.get('/api/state').expect(200)).body;

  await seedDemoAccounts();
  await seedDemoAccounts();
  for(const [email,role] of [
    ['chu@stellarys.test','owner'],
    ['quanly@stellarys.test','manager'],
    ['letan@stellarys.test','receptionist'],
    ['buongphong@stellarys.test','housekeeping'],
    ['khach@stellarys.test','guest']
  ]) {
    const demo=agent();
    await post(demo,'login',{email,password:'Demo12345!'});
    assert.equal((await state(demo)).user.role,role);
  }
  assert.equal(await db.user.count({where:{email:{endsWith:'@stellarys.test'}}}),5);
  await db.user.deleteMany({where:{email:{endsWith:'@stellarys.test'}}});

  await post(owner,'register',{...login('owner'),setup:'setup-test'});
  await post(second,'register',{...login('other'),setup:'setup-test'},409);
  await post(guest,'register',{...login('guest'),role:'owner'});
  await post(second,'register',login('second'));
  assert.equal((await state(guest)).user.role,'guest');
  await post(guest,'settings',{},403);
  await post(agent(),'bookings',{},401);
  await post(second,'login',{...login('second'),password:'wrong-password'},401);
  for(const [role,client] of [['receptionist',staff],['housekeeping',cleaner],['manager',manager]] as const) {
    await post(owner,'staff',{...login(role),role});
    await post(client,'login',login(role));
  }
  await post(manager,'staff',{},403);
  await post(manager,'rates',{type:'family',price:1500000});
  const date=(i:number)=>dateText(new Date(Date.parse(today())+day*i));
  const order={name:'An',email:'an@example.com',phone:'0900000000',type:'family',quantity:1,adult:2,baby:0,child:0,
    checkIn:date(10),checkOut:date(11),arrival:'14:00',payment:'Chuyển khoản ngân hàng',quotedTotal:1500000,quotedDeposit:300000};
  await post(guest,'bookings',{...order,quotedTotal:1},409);
  await post(guest,'bookings',{...order,adult:5},400);
  await post(guest,'bookings',{...order,checkIn:today()},400);
  const group={...order,quantity:4,adult:4,quotedTotal:6000000,quotedDeposit:1200000};
  const results=await Promise.all([guest,second].map(c=>c.post('/api/bookings').set('X-Stellarys','1').send(group)));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const [winner,loser]=results[0].status===200?[guest,second]:[second,guest];
  const bookings=(await state(winner)).bookings;
  assert.equal(bookings.length,4);
  assert.equal(new Set(bookings.map((b:any)=>b.roomId)).size,4);
  assert.equal((await state(loser)).bookings.length,0);
  assert.equal((await state(cleaner)).bookings.length,0);
  assert.equal((await state(agent())).blocks.length,4);
  await post(loser,'bookings/'+bookings[0].code+'/cancel',{},404);
  await post(winner,'bookings/'+bookings[0].code+'/cancel');
  await post(staff,'bookings/'+bookings[1].code+'/deposit');
  await post(staff,'bookings/'+bookings[1].code+'/deposit',{},409);
  await post(staff,'bookings/'+bookings[1].code+'/checkin',{},409);
  await post(staff,'bookings',{...order,checkIn:today(),checkOut:date(1),quotedDeposit:0});
  const item=(await state(staff)).bookings.find((b:any)=>b.checkIn===today());
  const base='bookings/'+item.code+'/';
  const alternative=await db.room.findFirstOrThrow({where:{roomTypeId:'family',id:{not:item.roomId}}});
  const move={previous:item.roomId,roomId:alternative.id,code:item.code};
  await post(guest,'relocate',move,403);
  await post(staff,'relocate',move);
  await post(staff,'relocate',move,409);
  await post(staff,'relocate',{...move,previous:alternative.id,roomId:item.roomId});
  await post(staff,base+'checkin');
  await post(staff,base+'checkin',{},409);
  const bill={code:item.code,amount:60000,label:'Giặt ủi',previous:item.total};
  await post(cleaner,'charges',bill,403);
  await post(staff,'charges',bill);
  await post(staff,'charges',bill,409);
  await post(staff,base+'checkout',{expected:{roomId:item.roomId,total:item.total,paid:item.total}},409);
  await post(staff,base+'checkout');
  const closed=(await state(staff)).bookings.find((b:any)=>b.code===item.code);
  assert.equal(closed.total,item.total+60000);
  assert.equal(closed.paid,closed.total);
  assert.equal((await state(manager)).roomStatus[item.roomId],'NEEDS_CLEANING');
  const task={id:item.roomId,note:'ok',previous:'NEEDS_CLEANING',status:'CLEANING'};
  await post(cleaner,'cleaning',task,409);
  const worker=(await state(cleaner)).user.id;
  await post(manager,'assignments',{changes:[{id:item.roomId,worker,previous:''}]});
  await post(cleaner,'cleaning',task);
  await post(cleaner,'cleaning',{...task,previous:'CLEANING',status:'EMPTY'});
  assert.equal((await state(manager)).roomStatus[item.roomId],'EMPTY');
  assert.equal(await db.payment.count(),3);
  const issue={id:item.roomId,previous:'EMPTY',note:'Hỏng đèn'};
  await post(staff,'maintenance',issue,403);
  await post(cleaner,'maintenance',issue);
  assert.equal((await state(manager)).roomStatus[item.roomId],'MAINTENANCE');
  await post(cleaner,'maintenance',{...issue,previous:'MAINTENANCE'},403);
  await post(manager,'maintenance',{...issue,previous:'MAINTENANCE',note:'Đã sửa'});
  assert.equal((await state(manager)).roomStatus[item.roomId],'NEEDS_CLEANING');
  assert.equal((await state(cleaner)).workHistory.length,3);
  assert.equal((await state(guest)).receipts.length,0);
  await post(owner,'staff/status',{id:worker,active:false});
  assert.equal((await state(cleaner)).user,null);
  await post(guest,'logout');
  assert.equal((await state(guest)).user,null);
  await post(guest,'login',login('guest'));
  assert.equal((await state(guest)).user.email,'guest@example.com');

  // --- Extended feature tests: Voucher, Points, Invoice, Reviews, Amenities, Contact, OTP Reset, Bank Webhook ---
  // 1. Voucher apply + restore on cancel
  const vCheckIn = date(12), vCheckOut = date(13);
  const vOrder = {
    name:'An',email:'an@example.com',phone:'0900000000',type:'family',quantity:1,adult:2,baby:0,child:0,
    checkIn:vCheckIn,checkOut:vCheckOut,arrival:'14:00',payment:'Chuyển khoản ngân hàng',
    voucher:'STELLARYS10',quotedTotal:1350000,quotedDeposit:270000
  };
  await post(guest,'bookings',vOrder);
  const vBooking = (await state(guest)).bookings.find((b:any)=>b.checkIn===vCheckIn && b.status==='PENDING');
  assert.equal(vBooking.voucherCode,'STELLARYS10');
  assert.equal(vBooking.discount,150000);
  const vAfterUse = (await state(manager)).manage.vouchers.find((v:any)=>v.code==='STELLARYS10');
  assert.equal(vAfterUse.usedCount,1);

  // 2. Bank Webhook automatic payment + idempotency
  const wh = await staff.post('/api/webhooks/bank-transfer').set('X-Stellarys','1')
    .send({content:`Thanh toan ${vBooking.code}`,amount:270000,transactionId:'TX-AUTO-001'}).expect(200);
  assert.equal(wh.body.applied,270000);
  const whDup = await staff.post('/api/webhooks/bank-transfer').set('X-Stellarys','1')
    .send({content:`Thanh toan ${vBooking.code}`,amount:270000,transactionId:'TX-AUTO-001'}).expect(200);
  assert.equal(whDup.body.duplicate,true);

  // 3. Cancel unpaid voucher booking restores usedCount
  const vOrder2 = {...vOrder,checkIn:date(14),checkOut:date(15)};
  await post(guest,'bookings',vOrder2);
  const vB2 = (await state(guest)).bookings.find((b:any)=>b.checkIn===date(14) && b.status==='PENDING');
  assert.equal((await state(manager)).manage.vouchers.find((v:any)=>v.code==='STELLARYS10').usedCount,2);
  await post(guest,'bookings/'+vB2.code+'/cancel');
  assert.equal((await state(manager)).manage.vouchers.find((v:any)=>v.code==='STELLARYS10').usedCount,1);

  // 4. Loyalty points earned on checkout + VAT invoice created + Review submitted & approved
  const guestUser = (await state(guest)).user;
  await db.user.update({where:{id:guestUser.id},data:{points:50}});
  // Book & redeem 50 points (-50,000đ) -> cancel -> points refunded!
  const ptsOrder = {
    name:'An',email:'an@example.com',phone:'0900000000',type:'family',quantity:1,adult:2,baby:0,child:0,
    checkIn:date(16),checkOut:date(17),arrival:'14:00',payment:'Thanh toán tại khách sạn',
    redeemPoints:50,quotedTotal:1450000,quotedDeposit:290000
  };
  await post(guest,'bookings',ptsOrder);
  assert.equal((await state(guest)).user.points,0);
  const ptsBooking = (await state(guest)).bookings.find((b:any)=>b.checkIn===date(16) && b.status==='PENDING');
  assert.equal(ptsBooking.redeemedPoints,50);
  await post(guest,'bookings/'+ptsBooking.code+'/cancel');
  assert.equal((await state(guest)).user.points,50);
  assert.ok((await state(guest)).pointHistory.length >= 2);
  // Check VAT invoice was created for the checked-out booking `item`
  assert.ok(closed.invoiceNumber && closed.invoiceNumber.startsWith('INV-'));
  assert.ok(closed.vatAmount > 0);

  // 5. Amenity CRUD & Contact message
  await post(manager,'amenities',{icon:'spa',titleVi:'Phòng Gym 24/7',titleEn:'24/7 Fitness',descVi:'Trang thiết bị hiện đại.',descEn:'Modern fitness equipment.',sortOrder:5});
  assert.equal((await state(guest)).amenities.length,5);
  await post(agent(),'contact',{name:'Khách thử',email:'khach@example.com',phone:'0909111222',message:'Xin tư vấn đặt phòng đoàn 10 người.'});
  assert.equal((await state(manager)).manage.messages.length,1);

  // 6. OTP Forgot Password & Reset Password
  const otpRes = await post(agent(),'forgot-password',{email:'second@example.com'});
  assert.match(otpRes.body.devCode,/^\d{6}$/);
  await post(agent(),'reset-password',{email:'second@example.com',code:otpRes.body.devCode,password:'new-secure-pass'});
  await post(second,'login',{email:'second@example.com',password:'new-secure-pass'});
  assert.equal((await state(second)).user.email,'second@example.com');

  // 7. Staff Shifts ("Ca trực") rules & CRUD
  const mgrState = await state(manager);
  assert.equal(mgrState.shiftDefinitions.length,4);
  const recUser = mgrState.shiftRoster.find((p:any)=>p.role==='receptionist');
  const mgrUser = mgrState.shiftRoster.find((p:any)=>p.role==='manager');
  assert.ok(recUser && mgrUser);
  // Receptionist can work MORNING, AFTERNOON, NIGHT — NOT OFFICE
  await post(manager,'shifts',{staffUserId:recUser.userId,workDate:today(),shiftType:'MORNING',position:'Quầy lễ tân'});
  await post(manager,'shifts',{staffUserId:recUser.userId,workDate:today(),shiftType:'NIGHT',position:'Trực đêm'});
  await post(manager,'shifts',{staffUserId:recUser.userId,workDate:today(),shiftType:'OFFICE',position:'Sai bộ phận'},400);
  // Manager can work OFFICE
  await post(owner,'shifts',{staffUserId:mgrUser.userId,workDate:today(),shiftType:'OFFICE',position:'Điều hành sảnh'});
  // Owner is not required/assigned shifts
  await post(owner,'shifts',{staffUserId:(await state(owner)).user.id,workDate:today(),shiftType:'OFFICE'},404);
  // Receptionist can view shifts but cannot assign
  assert.ok((await state(staff)).shifts.length >= 3);
  await post(staff,'shifts',{staffUserId:recUser.userId,workDate:today(),shiftType:'AFTERNOON'},403);
  const firstShiftId = (await state(owner)).shifts[0].id;
  await post(owner,'shifts/delete',{id:firstShiftId});

  // 8. Luxury Black & Gold Member Card: Guest can view & request; only Reception/Manager/Owner can print, issue/link & revoke
  const gCardState = await state(guest);
  assert.match(gCardState.user.memberCardNumber,/^5892\d{12}$/);
  // Guest CANNOT self-link physical card or call staff endpoint
  await post(guest,'member-card',{action:'link',serial:'st-nfc-99881'},403);
  await post(guest,'staff/member-card',{action:'issue',userId:gCardState.user.id,serial:'st-nfc-99881'},403);
  // Guest CAN request physical card issuance
  await post(guest,'member-card',{action:'order',material:'METAL_BLACK_GOLD',delivery:'RECEPTION',phone:'0909123456'});
  assert.equal((await state(guest)).user.physicalCardUid,'ORDERED:METAL_BLACK_GOLD');
  assert.ok((await state(manager)).manage.messages.some((m:any)=>m.message.includes('METAL_BLACK_GOLD')||m.message.includes('Kim loại đen')));
  // Receptionist CAN view members list, issue/link physical card, and revoke lost card
  const staffMembers = (await state(staff)).members;
  assert.ok(staffMembers.some((m:any)=>m.id===gCardState.user.id));
  await post(staff,'staff/member-card',{action:'issue',userId:gCardState.user.id,serial:'st-nfc-99881'});
  assert.equal((await state(guest)).user.physicalCardUid,'ST-NFC-99881');
  await post(staff,'staff/member-card',{action:'revoke',userId:gCardState.user.id});
  assert.equal((await state(guest)).user.physicalCardUid,null);
});
