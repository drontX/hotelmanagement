import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export const hotelId = 'stellarys';
export const db = new PrismaClient();
type Tx = Prisma.TransactionClient;
export class Problem extends Error {
  constructor(message:string, public status=400) { super(message); }
}

export async function initialize() {
  if (await db.hotel.findUnique({where:{id:hotelId}})) return;
  const {hotelRooms,hotelRoomTypes} = require('../../ui/rooms.js');
  const names:Record<string,string> = {single:'Deluxe Garden',double:'Premier Pool View',family:'Stellarys Suite'};
  await db.$transaction(async tx=>{
    await tx.hotel.create({data:{id:hotelId,slug:hotelId,name:'Stellarys Hotel',address:'TP. Hồ Chí Minh'}});
    for(const [id,name] of Object.entries(names)) {
      const type = hotelRoomTypes[id];
      await tx.roomType.create({data:{hotelId,id,code:id,name,baseRateDaily:type.price,
        weekendRate:type.price,holidayRate:type.price,baseRateHourly:0,area:type.area,
        maxGuests:type.capacity,bedType:type.bedLabel,description:type.description}});
    }
    await tx.room.createMany({data:hotelRooms.map((r:{id:string,roomNumber:string,floor:number,typeId:string})=>({
      hotelId,id:r.id,roomNumber:r.roomNumber,floor:r.floor,roomTypeId:r.typeId
    }))});
  });
}

// Take the SQLite writer lock before reading availability or status.
export function write<T>(fn:(tx:Tx)=>Promise<T>) {
  return db.$transaction(async tx=>{
    await tx.$executeRaw`UPDATE Hotel SET name=name WHERE id=${hotelId}`;
    return fn(tx);
  },{maxWait:10000,timeout:10000});
}

export const day = 86400000;
export const dateText = (date:Date)=>date.toISOString().slice(0,10);
export const today = ()=>dateText(new Date(Date.now()+7*3600000));
export const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const date = z.string().date();
const note = z.string().trim().max(250).optional();
export const order = z.object({
  type:z.enum(['single','double','family']),checkIn:date,checkOut:date,
  adult:z.number().int().min(1).max(24),baby:z.number().int().min(0).max(24),
  child:z.number().int().min(0).max(24),quantity:z.number().int().min(1).max(6),
  name:z.string().trim().min(1).max(100),visitor:z.string().trim().min(1).max(100).optional(),
  phone:z.string().trim().regex(/^\+?[0-9 ]{8,18}$/).refine(s=>s.replace(/\D/g,'').length>=8),
  email:z.string().trim().email().max(254).optional(),arrival:clock,note,company:note,pets:note,
  roomId:z.string().max(80).optional(),
  payment:z.enum(['Thanh toán tại khách sạn','Chuyển khoản ngân hàng','Thẻ thanh toán']),
  quotedTotal:z.number().int().positive(),quotedDeposit:z.number().int().nonnegative()
});

export async function reserve(tx:Tx,userId:string,staff:boolean,input:z.infer<typeof order>) {
  if(!staff && !input.email) throw new Problem('Vui lòng nhập email đặt phòng.');
  const hotel = await tx.hotel.findUniqueOrThrow({where:{id:hotelId}});
  const type = await tx.roomType.findUniqueOrThrow({where:{id:input.type}});
  const checkIn = new Date(input.checkIn), checkOut = new Date(input.checkOut);
  const lead = Date.parse(input.checkIn+'T'+hotel.checkInTime+'+07:00')-Date.now();
  const nights = (+checkOut- +checkIn)/day;
  const people = input.adult+input.child+input.baby;
  const {quantity} = input;
  if(nights<1 || nights>30 || lead>31*day || (staff?input.checkIn<today():lead<day))
    throw new Problem('Ngày lưu trú không hợp lệ. Vui lòng kiểm tra lại thời gian đặt phòng.');
  if(input.adult<quantity || people>quantity*type.maxGuests) throw new Problem('Số khách không phù hợp với sức chứa.');
  const totalAmount = nights*type.baseRateDaily;
  const depositAmount = lead>=7*day?Math.round(totalAmount*0.2):0;
  if(totalAmount*quantity!==input.quotedTotal || depositAmount*quantity!==input.quotedDeposit)
    throw new Problem('Giá phòng đã thay đổi. Hãy tải lại trang trước khi đặt.',409);
  if(input.roomId && (!staff || quantity!==1)) throw new Problem('Không thể chọn phòng cụ thể.',403);
  const available = await tx.room.findMany({where:{hotelId,id:input.roomId,roomTypeId:input.type,
    status: input.checkIn===today()?'EMPTY':{not:'MAINTENANCE'},
    bookings:{none:{status:{in:['PENDING','CHECKED_IN','CONFIRMED']},checkIn:{lt:checkOut},checkOut:{gt:checkIn}}}
  },orderBy:{roomNumber:'asc'},take:quantity});
  if(available.length<quantity) throw new Problem('Không còn đủ phòng trống. Hãy chọn lại ngày hoặc hạng phòng.',409);
  const groupId=randomUUID();
  const preferences=[input.company,input.pets,`${input.adult} người lớn · ${input.baby} trẻ dưới 6 tuổi · ${input.child} trẻ 6–11 tuổi · ${quantity} phòng`].filter(Boolean).join(' · ');
  for(const [i,room] of available.entries()){
    await tx.booking.create({data:{hotelId,roomId:room.id,groupId,userId,
      bookingCode:'ST-'+randomUUID().slice(0,8).toUpperCase(),checkIn,checkOut,
      guestName:input.visitor||input.name,guestPhone:input.phone,guestEmail:input.email,
      guests:Math.floor(people/quantity)+Number(i<people%quantity),
      totalAmount,depositAmount,roomRate:type.baseRateDaily,notes:input.note,preferences,
      arrival:input.arrival,method:input.payment,source:staff?'WALK_IN':'WEBSITE'}});
  }
  return {groupId};
}

export async function transition(tx:Tx,code:string,action:string,userId:string,operator:boolean,expected?:{roomId:string,total:number,paid:number}) {
  const b=await tx.booking.findUnique({where:{bookingCode:code},include:{room:true}});
  if(!b || b.hotelId!==hotelId || (!operator && b.userId!==userId)) throw new Problem('Không tìm thấy đơn.',404);
  if(expected && (expected.roomId!==b.roomId || expected.total!==b.totalAmount || expected.paid!==b.paidAmount))
    throw new Problem('Thông tin phòng hoặc số tiền đã thay đổi. Tải lại trước khi thu tiền.',409);
  if(action==='cancel') {
    if(b.status!=='PENDING'||b.paidAmount>0) throw new Problem('Không thể hủy đơn này. Vui lòng liên hệ lễ tân.',409);
    await tx.booking.update({where:{id:b.id},data:{status:'CANCELED'}});
    return;
  }
  if(!operator) throw new Problem('Bạn không có quyền thực hiện thao tác này.',403);
  const out=action==='checkout', deposit=action==='deposit';
  if(b.status!==(out?'CHECKED_IN':'PENDING')) throw new Problem('Trạng thái đơn đã thay đổi.',409);
  if(!out&&!deposit && (b.room.status!=='EMPTY'||today()<dateText(b.checkIn)||today()>=dateText(b.checkOut)))
    throw new Problem('Phòng chưa sẵn sàng hoặc chưa đúng ngày nhận phòng.',409);
  if(out && b.room.status!=='OCCUPIED') throw new Problem('Phòng đã thay đổi trạng thái.',409);
  if(deposit && (!b.depositAmount||b.paidAmount)) throw new Problem('Không có khoản cọc cần thu.',409);
  const amount=(deposit?b.depositAmount:b.totalAmount)-b.paidAmount;
  if(amount>0) await tx.payment.create({data:{bookingId:b.id,amount,provider:'FRONT_DESK',
    paymentType:deposit?'DEPOSIT':'FULL',paidAt:new Date(),status:'COMPLETED',metadata:{operator:userId,method:b.method}}});
  await tx.booking.update({where:{id:b.id},data:{paidAmount:{increment:amount},
    ...(deposit?{}:out?{status:'CHECKED_OUT',actualCheckOut:new Date()}:{status:'CHECKED_IN',actualCheckIn:new Date()})}});
  if(!deposit) await tx.room.update({where:{id:b.roomId},data:{status:out?'NEEDS_CLEANING':'OCCUPIED',notes:null}});
}

export const roomChange=z.object({code:z.string(),previous:z.string(),roomId:z.string()});
export async function relocate(tx:Tx,input:z.infer<typeof roomChange>) {
  const booking=await tx.booking.findFirst({where:{hotelId,bookingCode:input.code,status:'PENDING',roomId:input.previous},include:{room:true}});
  if(!booking || input.previous===input.roomId) throw new Problem('Đơn đã thay đổi hoặc không thể đổi phòng.',409);
  const room=await tx.room.findFirst({where:{
    hotelId,id:input.roomId,roomTypeId:booking.room.roomTypeId,
    status:dateText(booking.checkIn)<=today()?'EMPTY':{not:'MAINTENANCE'},
    bookings:{none:{status:{in:['PENDING','CHECKED_IN','CONFIRMED']},checkIn:{lt:booking.checkOut},checkOut:{gt:booking.checkIn}}}
  }});
  if(!room) throw new Problem('Phòng mới không cùng hạng, chưa sẵn sàng hoặc đã có người đặt.',409);
  await tx.booking.update({where:{id:booking.id},data:{roomId:room.id}});
}

export const charge=z.object({code:z.string(),label:z.string().trim().min(1).max(90),
  amount:z.number().int().positive().max(100000000),previous:z.number().int().positive()});
export async function addCharge(tx:Tx,userId:string,input:z.infer<typeof charge>) {
  const b=await tx.booking.findFirst({where:{hotelId,bookingCode:input.code,status:'CHECKED_IN',totalAmount:input.previous}});
  if(!b) throw new Problem('Tổng tiền hoặc trạng thái lưu trú đã thay đổi.',409);
  const existing=Array.isArray(b.extraCharges)?b.extraCharges:[];
  const item={label:input.label,amount:input.amount,by:userId,at:new Date().toISOString()};
  await tx.booking.update({where:{id:b.id},data:{extraCharges:[...existing,item],totalAmount:{increment:input.amount}}});
}

export const service=z.object({id:z.string(),previous:z.enum(['EMPTY','NEEDS_CLEANING','CLEANING','MAINTENANCE']),
  note:z.string().trim().min(2).max(240)});
export async function maintenance(tx:Tx,userId:string,cleaner:boolean,input:z.infer<typeof service>){
  const releasing=input.previous==='MAINTENANCE';
  if(cleaner && releasing) throw new Problem('Chỉ quản lý được mở lại phòng.',403);
  const status=releasing?'NEEDS_CLEANING':'MAINTENANCE';
  const result=await tx.room.updateMany({where:{id:input.id,hotelId,status:input.previous,
    ...(cleaner?{assignedTo:userId}:{})},data:{status,notes:input.note}});
  if(!result.count) throw new Problem('Kiểm tra lại phân công và trạng thái phòng.',409);
  const staff=await tx.staff.findUnique({where:{userId}});
  await tx.housekeepingReport.create({data:{roomId:input.id,staffId:staff?.id,cleaningStatus:status,damageNotes:input.note}});
}
