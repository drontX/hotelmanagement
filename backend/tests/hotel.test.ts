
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
});
