import express, {Request,Response,NextFunction} from 'express';
import { Prisma } from '../generated/prisma';
import { createHash,randomBytes,randomInt } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import helmet from 'helmet';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import QRCode from 'qrcode';
import { z } from 'zod';
import {roomChange,relocate,charge,addCharge,service,maintenance,today,db,hotelId,dateText,day,write,transition,order,reserve,clock,Problem,DEFAULT_BANK,buildVietQrPayload,logActivity,bankWebhookPayload,recordBankWebhookPayment,SHIFT_DEFINITIONS,assignShift,saveShift,generateMemberCardNumber} from './hotel';

function localInterfaces(port:number) {
  const list=Object.entries(os.networkInterfaces()).flatMap(([iface,addrs])=>
    (addrs||[]).filter(a=>a.family==='IPv4'&&!a.internal).map(a=>({name:iface,address:a.address,url:`http://${a.address}:${port}`}))
  );
  const score=(item:{name:string;address:string})=>{
    const n=item.name.toLowerCase();
    let s=0;
    if(/wi-?fi|wlan|wireless/.test(n)) s+=100;
    if(/vpn|virtual|vethernet|vmware|vbox|docker|tailscale|radmin|hamachi|loopback/.test(n)) s-=80;
    if(item.address.startsWith('192.168.56.')) s-=60;
    if(/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(item.address)) s+=30;
    return s;
  };
  return list.sort((a,b)=>score(b)-score(a));
}

const digest = (s:string)=>createHash('sha256').update(s).digest('hex');
const email=z.string().trim().email().max(254).toLowerCase();
const password=z.string().min(8).refine(s=>Buffer.byteLength(s)<=72);
const name=z.string().trim().min(1).max(80);
const staffRoles=['manager','receptionist','housekeeping'] as const;
const operators=['owner','manager','receptionist'];
const managers=['owner','manager'];
const cookieName='stellarys_sid';
const cookieOptions={httpOnly:true,sameSite:'lax' as const,secure:process.env.COOKIE_SECURE==='1',path:'/'};
const sessionId=(req:Request)=>digest(req.headers.cookie?.match(/(?:^|;\s*)stellarys_sid=([a-f0-9]{64})/)?.[1]||'');
const fields={id:true,name:true,email:true,role:true,isActive:true,points:true,memberCardNumber:true,physicalCardUid:true} as const;
async function identity(req:Request) {
  const session=await db.webSession.findUnique({where:{digest:sessionId(req)},include:{user:{select:fields}}});
  if(!session || session.expiresAt<=new Date() || !session.user.isActive) return null;
  return session.user;
}
type Identity=Awaited<ReturnType<typeof identity>>;
type Handler=(req:Request,res:Response,user:Identity)=>Promise<unknown>;
function route(fn:Handler,roles?:string[]) {
  return (req:Request,res:Response,next:NextFunction)=>{
    (async()=>{
      const user=await identity(req);
      if(roles&&!user) throw new Problem('Hãy đăng nhập để tiếp tục.',401);
      if(roles?.length&&!roles.includes(user!.role)) throw new Problem('Tài khoản không có quyền này.',403);
      const result=await fn(req,res,user);
      res.json(result??{ok:true});
    })().catch(next);
  };
}
async function signIn(req:Request,res:Response,userId:string,remember=false) {
  const token=randomBytes(32).toString('hex');
  const maxAge=remember?30*day:12*3600000;
  await db.webSession.deleteMany({where:{OR:[{digest:sessionId(req)},{expiresAt:{lte:new Date()}}]}});
  await db.webSession.create({data:{userId,digest:digest(token),expiresAt:new Date(Date.now()+maxAge)}});
  res.cookie(cookieName,token,{...cookieOptions,...(remember?{maxAge}:{})});
}

async function snapshot(user:Identity) {
  const role=user?.role||'';
  const operator=operators.includes(role), manager=managers.includes(role), cleaner=role==='housekeeping';
  const isStaff=operator||cleaner;
  if(user && role==='guest' && !user.memberCardNumber) {
    let generated='';
    for(let attempt=0;attempt<5;attempt++) {
      const candidate=generateMemberCardNumber();
      const exists=await db.user.count({where:{memberCardNumber:candidate}});
      if(!exists) { generated=candidate; break; }
    }
    if(generated) {
      await db.user.update({where:{id:user.id},data:{memberCardNumber:generated}});
      user={...user,memberCardNumber:generated};
    }
  }
  return db.$transaction(async tx=>{
    const hotel=await tx.hotel.findUniqueOrThrow({where:{id:hotelId}});
    const inventory=await tx.room.findMany({where:{hotelId},orderBy:{roomNumber:'asc'}});
    const types=await tx.roomType.findMany({where:{hotelId}});
    const staff=manager?await tx.user.findMany({where:{role:{in:role==='owner'?[...staffRoles]:['housekeeping']}},select:fields}):[];
    const shiftFrom=dateText(new Date(Date.parse(today()+'T00:00:00Z')-7*day));
    const shiftTo=dateText(new Date(Date.parse(today()+'T00:00:00Z')+30*day));
    const shiftRoster=isStaff?(await tx.staff.findMany({
      where:{hotelId,isActive:true,staffRole:{in:[...staffRoles]}},
      include:{user:{select:{id:true,name:true,email:true,isActive:true}}},
      orderBy:{createdAt:'asc'}
    })).filter(s=>s.user.isActive).map(s=>({
      staffId:s.id,userId:s.user.id,name:s.user.name,email:s.user.email,role:s.staffRole,department:s.department||''
    })):[];
    const shifts=isStaff?(await tx.shiftAssignment.findMany({
      where:{hotelId,workDate:{gte:shiftFrom,lte:shiftTo}},
      include:{staff:{include:{user:{select:{id:true,name:true}}}}},
      orderBy:[{workDate:'asc'},{shiftType:'asc'}]
    })).map(sh=>({
      id:sh.id,staffId:sh.staffId,userId:sh.staff.userId,staffName:sh.staff.user.name,
      staffRole:sh.staff.staffRole,workDate:sh.workDate,shiftType:sh.shiftType,
      position:sh.position||'',notes:sh.notes||''
    })):[];
    const bookings=user&&!cleaner?await tx.booking.findMany({
      where:{hotelId,...(operator?{}:{userId:user.id})},orderBy:{createdAt:'asc'},
      include:{review:{select:{id:true}},invoice:{select:{invoiceNumber:true,subtotal:true,vatAmount:true}}}
    }):[];
    const blocks=await tx.booking.findMany({where:{hotelId,status:{in:['PENDING','CHECKED_IN','CONFIRMED']}},
      select:{roomId:true,checkIn:true,checkOut:true}});
    const assigned=inventory.filter(r=>manager||(cleaner&&r.assignedTo===user?.id));
    const workHistory=manager||cleaner?await tx.housekeepingReport.findMany({
      where:{room:{hotelId},...(cleaner?{staff:{userId:user!.id}}:{})},
      select:{roomId:true,cleaningStatus:true,damageNotes:true,createdAt:true,staff:{select:{user:{select:{name:true}}}}},
      orderBy:{createdAt:'desc'},take:40
    }):[];
    const receipts=operator?await tx.payment.findMany({
      where:{booking:{hotelId},status:'COMPLETED',paidAt:manager?{not:null}:{gte:new Date(today()+'T00:00:00+07:00')}},
      select:{paymentType:true,amount:true,paidAt:true,booking:{select:{bookingCode:true}},metadata:true},
      orderBy:{paidAt:'desc'}
    }):[];
    const bankCfg = (hotel.settings && typeof hotel.settings === 'object' && !Array.isArray(hotel.settings))
      ? hotel.settings as Record<string,unknown> : {};
    const now=new Date();
    const allVouchers=await tx.voucher.findMany({where:{hotelId},orderBy:{createdAt:'asc'}});
    const publicVouchers=allVouchers.filter(v=>v.isActive&&(!v.startsAt||v.startsAt<=now)&&(!v.expiresAt||v.expiresAt>=now)&&(v.maxUses===null||v.usedCount<v.maxUses));
    const allAmenities=await tx.amenity.findMany({where:{hotelId},orderBy:[{sortOrder:'asc'},{createdAt:'asc'}]});
    const amenities=allAmenities.filter(a=>a.isActive);
    const pointHistory=user&&role==='guest'
      ? await tx.pointHistory.findMany({where:{userId:user.id},orderBy:{createdAt:'desc'},take:20})
      : [];
    const approved=await tx.review.findMany({where:{hotelId,status:'APPROVED'},orderBy:{createdAt:'desc'}});
    const reviewStats={count:approved.length,average:approved.length?Math.round(approved.reduce((s,r)=>s+r.rating,0)/approved.length*10)/10:0};
    const reviewView=(r:typeof approved[number])=>({id:r.id,guestName:r.guestName,rating:r.rating,comment:r.comment,reply:r.reply,
      roomTypeId:r.roomTypeId,status:r.status,createdAt:r.createdAt});
    const manage=manager?{
      vouchers:allVouchers.map(v=>({id:v.id,code:v.code,type:v.type,value:v.value,label:v.label,minNights:v.minNights,
        maxUses:v.maxUses,usedCount:v.usedCount,expiresAt:v.expiresAt?dateText(v.expiresAt):null,isActive:v.isActive})),
      amenities:allAmenities.map(a=>({id:a.id,icon:a.icon,titleVi:a.titleVi,titleEn:a.titleEn,descVi:a.descVi,descEn:a.descEn,sortOrder:a.sortOrder,isActive:a.isActive})),
      reviews:(await tx.review.findMany({where:{hotelId},orderBy:{createdAt:'desc'},take:60})).map(reviewView),
      messages:await tx.contactMessage.findMany({where:{hotelId},orderBy:{createdAt:'desc'},take:50}),
      activity:await tx.activityLog.findMany({where:{hotelId},orderBy:{createdAt:'desc'},take:40})
    }:null;
    const membersRaw=operator?await tx.user.findMany({
      where:{role:'guest',isActive:true},
      select:{id:true,name:true,email:true,phone:true,points:true,memberCardNumber:true,physicalCardUid:true,createdAt:true},
      orderBy:{createdAt:'desc'}
    }):[];
    const members=[];
    for(const m of membersRaw) {
      let cardNo=m.memberCardNumber;
      if(!cardNo) {
        for(let attempt=0;attempt<5;attempt++) {
          const candidate=generateMemberCardNumber();
          if(!await tx.user.count({where:{memberCardNumber:candidate}})) { cardNo=candidate; break; }
        }
        if(cardNo) await tx.user.update({where:{id:m.id},data:{memberCardNumber:cardNo}});
      }
      members.push({...m,memberCardNumber:cardNo});
    }
    return {user,staff,workHistory,manage,reviewStats,pointHistory,
      ...(operator?{members}:{}),
      ...(isStaff?{shiftDefinitions:Object.values(SHIFT_DEFINITIONS),shiftRoster,shifts}:{}),
      vouchers:publicVouchers.map(v=>({code:v.code,type:v.type,value:v.value,label:v.label,minNights:v.minNights})),
      amenities:amenities.map(a=>({icon:a.icon,titleVi:a.titleVi,titleEn:a.titleEn,descVi:a.descVi,descEn:a.descEn})),
      reviews:approved.slice(0,6).map(reviewView),
      receipts:receipts.map(p=>({amount:p.amount,paidAt:p.paidAt,code:p.booking.bookingCode,
      kind:p.paymentType,method:(p.metadata as Prisma.JsonObject|null)?.method})),
      settings:{
        name:hotel.name,checkIn:hotel.checkInTime,checkOut:hotel.checkOutTime,
        address:hotel.address||'188 Đồng Khởi, Quận 1, TP. Hồ Chí Minh',
        phone:hotel.phone||'028 3822 8899',
        email:hotel.email||'concierge@stellarys.vn',
        bankId:String(bankCfg.bankId||DEFAULT_BANK.bankId),
        bankName:String(bankCfg.bankName||DEFAULT_BANK.bankName),
        bankAccount:String(bankCfg.bankAccount||DEFAULT_BANK.bankAccount),
        bankOwner:String(bankCfg.bankOwner||DEFAULT_BANK.bankOwner)
      },
      rooms:inventory.map(r=>({id:r.id,roomNumber:r.roomNumber,floor:r.floor,typeId:r.roomTypeId,status:r.status})),
      types:types.map(t=>({id:t.id,name:t.name,price:t.baseRateDaily,weekendRate:t.weekendRate,holidayRate:t.holidayRate,
        capacity:t.maxGuests,area:t.area,bedLabel:t.bedType,description:t.description||'',
        images:Array.isArray(t.images)?t.images.filter((x):x is string=>typeof x==='string'):[]})),
      roomStatus:Object.fromEntries(inventory.map(r=>[r.id,operator||assigned.includes(r)?r.status:r.status==='MAINTENANCE'?'MAINTENANCE':'EMPTY'])),
      assignments:Object.fromEntries(assigned.map(r=>[r.id,r.assignedTo])),
      cleaningNotes:Object.fromEntries(assigned.map(r=>[r.id,r.notes])),
      blocks:blocks.filter(b=>!cleaner||assigned.some(r=>r.id===b.roomId)).map(b=>({roomId:b.roomId,checkIn:dateText(b.checkIn),checkOut:dateText(b.checkOut)})),
      bookings:bookings.map(b=>({code:b.bookingCode,group:b.groupId,roomId:b.roomId,
        checkIn:dateText(b.checkIn),checkOut:dateText(b.checkOut),guests:b.guests,status:b.status,
        guestName:b.guestName,discount:b.discountAmount||0,redeemedPoints:b.redeemedPoints||0,total:b.totalAmount,depositAmount:b.depositAmount,paid:b.paidAmount,
        charges:Array.isArray(b.extraCharges)?b.extraCharges.map(x=>({label:(x as Prisma.JsonObject).label,amount:(x as Prisma.JsonObject).amount})):[],
        payment:b.method,preferences:b.preferences,note:b.notes,arrival:b.arrival,isGuest:b.userId===user?.id,
        voucherCode:b.voucherCode,reviewed:!!b.review,
        invoiceNumber:b.invoice?.invoiceNumber||null,vatAmount:b.invoice?.vatAmount||0,subtotal:b.invoice?.subtotal||0,
        ...(operator?{phone:b.guestPhone,email:b.guestEmail,source:b.source,created:b.createdAt,entered:b.actualCheckIn,departed:b.actualCheckOut}:{}),
        closed:b.actualCheckOut?dateText(new Date(+b.actualCheckOut+7*3600000)):null}))};
  });
}

export function createApp(ownerKey:string) {
  const app=express();
  app.disable('x-powered-by');
  app.use(helmet({strictTransportSecurity:false,contentSecurityPolicy:{directives:{
    'upgrade-insecure-requests':null,
    'frame-src':["'self'",'https://maps.google.com','https://www.google.com']
  }}}));
  const root=path.resolve(__dirname,'../..');
  const uploadDir=path.join(root,'ui','images','uploads');
  const imageUpload=multer({
    storage:multer.memoryStorage(),
    limits:{fileSize:5*1024*1024},
    fileFilter:(_req,file,cb)=>{
      if(['image/jpeg','image/png','image/webp'].includes(file.mimetype)) cb(null,true);
      else cb(new Problem('Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP tối đa 5MB.',400));
    }
  });
  app.post('/api/webhooks/bank-transfer',express.json({limit:'32kb'}),(req,res,next)=>{
    (async()=>{
      const secret=process.env.BANK_WEBHOOK_SECRET;
      if(secret) {
        const token=req.get('X-Webhook-Secret')||req.get('Authorization')?.replace(/^Bearer\s+/i,'')||'';
        if(token!==secret) { res.status(401).json({error:'Webhook secret không hợp lệ.'}); return; }
      } else if(req.get('X-Stellarys')!=='1') {
        res.status(403).json({error:'Thiếu xác thực webhook.'}); return;
      }
      const raw=req.body as Record<string,unknown>;
      const input=bankWebhookPayload.parse({
        content:String(raw.content||raw.description||''),
        amount:Number(raw.amount||raw.transferAmount||0),
        transactionId:raw.transactionId||raw.referenceCode?String(raw.transactionId||raw.referenceCode):undefined
      });
      const result=await write(tx=>recordBankWebhookPayment(tx,input));
      res.json({ok:true,...result});
    })().catch(next);
  });
  app.use('/api',(req,res,next)=>{
    res.set('Cache-Control','no-store');
    const isUpload=req.path==='/upload/room-image' && req.is('multipart/form-data');
    if(req.method!=='GET' && ((!req.is('application/json') && !isUpload) || req.get('X-Stellarys')!=='1' ||
      (req.get('origin') && req.get('origin')!==req.protocol+'://'+req.get('host')))) {
      res.status(403).json({error:'Yêu cầu không hợp lệ.'}); return;
    }
    next();
  },express.json({limit:'32kb'}));
  const limit=rateLimit({windowMs:15*60000,limit:25,skipSuccessfulRequests:true,message:{error:'Thử lại sau 15 phút.'}});
  app.get('/api/state',route(async (_req,_res,user)=>snapshot(user)));
  app.get('/api/local-network',route(async req=>{
    const port=Number(process.env.BACKEND_PORT || 4000);
    const localUrl=`http://127.0.0.1:${port}`;
    const interfaces=localInterfaces(port);
    const requested=typeof req.query.url==='string'?req.query.url:'';
    const allowed=new Set([localUrl,...interfaces.map(i=>i.url)]);
    const activeUrl=allowed.has(requested)?requested:(interfaces[0]?.url||localUrl);
    const qrSvg=await QRCode.toString(activeUrl,{type:'svg',margin:1,width:240,color:{dark:'#163f37',light:'#ffffff'}});
    return {port,localUrl,activeUrl,interfaces,dbPath:'backend/prisma/hotel.db',qrSvg};
  }));
  app.get('/api/qr',route(async req=>{
    const kind=String(req.query.kind||'checkin');
    if(kind==='vietqr') {
      const hotel=await db.hotel.findUniqueOrThrow({where:{id:hotelId}});
      const cfg=(hotel.settings&&typeof hotel.settings==='object'&&!Array.isArray(hotel.settings))?hotel.settings as Record<string,unknown>:{};
      const amount=Math.max(0,Math.round(Number(req.query.amount||0)));
      const info=String(req.query.info||'STELLARYS').slice(0,50);
      const bankId=String(cfg.bankId||DEFAULT_BANK.bankId);
      const bankName=String(cfg.bankName||DEFAULT_BANK.bankName);
      const bankAccount=String(cfg.bankAccount||DEFAULT_BANK.bankAccount);
      const bankOwner=String(cfg.bankOwner||DEFAULT_BANK.bankOwner);
      const payload=buildVietQrPayload({bankId,accountNo:bankAccount,amount,info});
      const svg=await QRCode.toString(payload,{type:'svg',margin:1,width:220,color:{dark:'#163f37',light:'#ffffff'}});
      return {svg,bankId,bankName,bankAccount,bankOwner,amount,info};
    }
    const text=String(req.query.code||'STELLARYS').replace(/[^A-Za-z0-9\-_:/?#=. ]/g,'').slice(0,120);
    const svg=await QRCode.toString(text,{type:'svg',margin:1,width:180,color:{dark:'#163f37',light:'#ffffff'}});
    return {svg,text};
  }));
  app.post('/api/lookup',limit,route(async req=>{
    const input=z.object({code:z.string().trim().min(4).max(32),phone:z.string().trim().min(4).max(20)}).parse(req.body);
    const normPhone=(v:string)=>v.replace(/\D/g,'');
    const target=normPhone(input.phone);
    if(target.length<4) throw new Problem('Nhập ít nhất 4 số cuối của số điện thoại.');
    const b=await db.booking.findUnique({where:{bookingCode:input.code.toUpperCase()},include:{room:{include:{roomType:true}}}});
    if(!b||b.hotelId!==hotelId||!normPhone(b.guestPhone||'').endsWith(target))
      throw new Problem('Không tìm thấy đơn đặt phòng khớp với mã đơn và số điện thoại.',404);
    const checkinQr=await QRCode.toString(`STELLARYS:${b.bookingCode}`,{type:'svg',margin:1,width:170,color:{dark:'#163f37',light:'#ffffff'}});
    return {
      code:b.bookingCode,status:b.status,guestName:b.guestName,roomNumber:b.room.roomNumber,
      roomType:b.room.roomType.name,checkIn:dateText(b.checkIn),checkOut:dateText(b.checkOut),
      guests:b.guests,discount:b.discountAmount||0,total:b.totalAmount,depositAmount:b.depositAmount,
      paid:b.paidAmount,payment:b.method,arrival:b.arrival,preferences:b.preferences,note:b.notes,
      charges:Array.isArray(b.extraCharges)?b.extraCharges:[],checkinQr
    };
  }));
  app.post('/api/register',limit,route(async (req,res)=>{
    const input=z.object({name,email,password,setup:z.string().optional()}).parse(req.body);
    const owner=!!input.setup;
    if(owner && (!ownerKey||input.setup!==ownerKey)) throw new Problem('Liên kết thiết lập không hợp lệ.',403);
    const hash=await bcrypt.hash(input.password,12);
    const user=await write(async tx=>{
      if(owner && await tx.user.count({where:{role:'owner'}})) throw new Problem('Đã có chủ khách sạn.',409);
      return tx.user.create({data:{email:input.email,name:input.name,role:owner?'owner':'guest',password:hash}});
    });
    await signIn(req,res,user.id);
  }));
  app.post('/api/login',limit,route(async (req,res)=>{
    const input=z.object({email,password,remember:z.boolean().optional()}).parse(req.body);
    const user=await db.user.findUnique({where:{email:input.email}});
    if(!user?.isActive||!user.password||!await bcrypt.compare(input.password,user.password))
      throw new Problem('Email hoặc mật khẩu không đúng.',401);
    await signIn(req,res,user.id,input.remember);
  }));
  app.post('/api/logout',route(async (req,res)=>{
    await db.webSession.deleteMany({where:{digest:sessionId(req)}});
    res.clearCookie(cookieName,cookieOptions);
  }));
  app.post('/api/password',limit,route(async (req,res,user)=>{
    const input=z.object({current:password,password}).parse(req.body);
    const record=await db.user.findUniqueOrThrow({where:{id:user!.id}});
    if(!record.password||!await bcrypt.compare(input.current,record.password)) throw new Problem('Mật khẩu hiện tại không đúng.');
    const hash=await bcrypt.hash(input.password,12);
    await db.$transaction([db.user.update({where:{id:record.id},data:{password:hash}}),db.webSession.deleteMany({where:{userId:record.id}})]);
    await signIn(req,res,record.id);
  },[]));
  app.post('/api/staff',route(async req=>{
    const input=z.object({name,email,password,role:z.enum(staffRoles)}).parse(req.body);
    await db.user.create({data:{...input,password:await bcrypt.hash(input.password,12),
      staff:{create:{hotelId,staffRole:input.role}}}});
  },['owner']));
  app.post('/api/staff/status',route(async req=>{
    const {id,active}=z.object({id:z.string(),active:z.boolean()}).parse(req.body);
    await write(async tx=>{
      const employee=await tx.user.findFirst({where:{id,role:{in:[...staffRoles]}}});
      if(!employee) throw new Problem('Không tìm thấy nhân viên.',404);
      await tx.user.update({where:{id},data:{isActive:active,staff:{update:{isActive:active}}}});
      if(!active) {
        await tx.webSession.deleteMany({where:{userId:id}});
        await tx.room.updateMany({where:{assignedTo:id},data:{assignedTo:null}});
      }
    });
  },['owner']));
  app.post('/api/bookings',route(async (req,_res,user)=>{
    const input=order.parse(req.body);
    return write(tx=>reserve(tx,user!.id,user!.role!=='guest',input));
  },['guest',...operators]));
  app.post('/api/bookings/:code/:action',route(async (req,_res,user)=>{
    const action=z.enum(['cancel','checkin','checkout','deposit']).parse(req.params.action);
    const expected=z.object({roomId:z.string(),total:z.number(),paid:z.number()}).optional().parse(req.body?.expected);
    await write(tx=>transition(tx,String(req.params.code),action,user!.id,operators.includes(user!.role),expected));
  },['guest',...operators]));
  app.post('/api/relocate',route(async (req,_res,user)=>{
    const input=roomChange.parse(req.body);
    await write(tx=>relocate(tx,input,user!.id));
  },operators));
  app.post('/api/charges',route(async (req,_res,user)=>{
    const input=charge.parse(req.body);
    await write(tx=>addCharge(tx,user!.id,input));
  },operators));
  app.post('/api/maintenance',route(async (req,_res,user)=>{
    const input=service.parse(req.body);
    await write(tx=>maintenance(tx,user!.id,user!.role==='housekeeping',input));
  },[...managers,'housekeeping']));
  app.post('/api/assignments',route(async req=>{
    const changes=z.array(z.object({id:z.string(),worker:z.string(),previous:z.string()})).max(30).parse(req.body.changes);
    await write(async tx=>{
      for(const c of changes){
        if(c.worker && !await tx.user.count({where:{id:c.worker,isActive:true,role:'housekeeping'}}))
          throw new Problem('Nhân viên không khả dụng.');
        const result=await tx.room.updateMany({where:{id:c.id,hotelId,assignedTo:c.previous||null},data:{assignedTo:c.worker||null}});
        if(!result.count) throw new Problem('Phân công đã thay đổi. Vui lòng tải lại.',409);
      }
    });
  },managers));
  app.post('/api/cleaning',route(async (req,_res,user)=>{
    const {id,status,note,previous}=z.object({id:z.string(),status:z.enum(['NEEDS_CLEANING','CLEANING','EMPTY']),
      previous:z.enum(['NEEDS_CLEANING','CLEANING']),note:z.string().trim().max(240)}).parse(req.body);
    await write(async tx=>{
      const updated=await tx.room.updateMany({where:{id,hotelId,status:previous,
        ...(user!.role==='housekeeping'?{assignedTo:user!.id}:{})},data:{status,notes:note}});
      if(!updated.count) throw new Problem('Phòng không thuộc phân công hoặc đã đổi trạng thái.',409);
      const staff=await tx.staff.findUnique({where:{userId:user!.id}});
      await tx.housekeepingReport.create({data:{roomId:id,staffId:staff?.id,cleaningStatus:status,
        damageNotes:note,completedAt:status==='EMPTY'?new Date():null}});
    });
  },[...managers,'housekeeping']));
  const contactLimit=rateLimit({windowMs:15*60000,limit:5,message:{error:'Bạn đã gửi quá nhiều tin nhắn. Thử lại sau 15 phút.'}});
  app.post('/api/reviews',limit,route(async (req,_res,user)=>{
    const input=z.object({code:z.string().trim().min(4).max(32),rating:z.number().int().min(1).max(5),
      comment:z.string().trim().min(10).max(600)}).parse(req.body);
    await write(async tx=>{
      const b=await tx.booking.findUnique({where:{bookingCode:input.code},include:{room:true,review:true}});
      if(!b||b.hotelId!==hotelId||b.userId!==user!.id) throw new Problem('Không tìm thấy đơn.',404);
      if(b.status!=='CHECKED_OUT') throw new Problem('Chỉ đánh giá được sau khi trả phòng.',409);
      if(b.review) throw new Problem('Đơn này đã được đánh giá.',409);
      await tx.review.create({data:{hotelId,bookingId:b.id,userId:user!.id,roomTypeId:b.room.roomTypeId,
        guestName:b.guestName||user!.name,rating:input.rating,comment:input.comment}});
      await logActivity(tx,user!.id,'REVIEW_SUBMITTED',input.code,`${input.rating}/5`);
    });
  },['guest']));
  app.post('/api/reviews/moderate',route(async (req,_res,user)=>{
    const input=z.object({id:z.string().min(1).max(80),status:z.enum(['APPROVED','HIDDEN','PENDING']),
      reply:z.string().trim().max(400).optional()}).parse(req.body);
    const r=await db.review.update({where:{id:input.id},data:{status:input.status,
      ...(input.reply!==undefined?{reply:input.reply||null}:{})}});
    await logActivity(db,user!.id,'REVIEW_'+input.status,r.guestName,input.reply||'');
  },managers));
  app.post('/api/vouchers',route(async (req,_res,user)=>{
    const input=z.object({
      code:z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/),
      type:z.enum(['percent','flat']),
      value:z.number().positive().max(100000000),
      label:z.string().trim().max(80).optional(),
      minNights:z.number().int().min(1).max(30).default(1),
      maxUses:z.number().int().min(1).max(100000).nullable().optional(),
      expiresAt:z.string().date().nullable().optional()
    }).parse(req.body);
    if(input.type==='percent'&&input.value>50) throw new Problem('Giảm theo phần trăm tối đa 50%.');
    const label=input.label||`${input.code} (${input.type==='percent'?'-'+input.value+'%':'-'+input.value.toLocaleString('vi-VN')+'đ/phòng'})`;
    await db.voucher.create({data:{hotelId,code:input.code,type:input.type,value:input.value,label,
      minNights:input.minNights,maxUses:input.maxUses??null,
      expiresAt:input.expiresAt?new Date(input.expiresAt+'T23:59:59+07:00'):null}});
    await logActivity(db,user!.id,'VOUCHER_CREATED',input.code,label);
  },managers));
  app.post('/api/vouchers/toggle',route(async (req,_res,user)=>{
    const {id,active}=z.object({id:z.string().min(1).max(80),active:z.boolean()}).parse(req.body);
    const v=await db.voucher.update({where:{id},data:{isActive:active}});
    await logActivity(db,user!.id,active?'VOUCHER_ENABLED':'VOUCHER_DISABLED',v.code);
  },managers));
  app.post('/api/contact',contactLimit,route(async req=>{
    const input=z.object({name:z.string().trim().min(2).max(80),email:z.string().trim().email().max(254),
      phone:z.string().trim().max(20).optional(),message:z.string().trim().min(10).max(1000)}).parse(req.body);
    await db.contactMessage.create({data:{hotelId,name:input.name,email:input.email,phone:input.phone||null,message:input.message}});
  }));
  app.post('/api/contact/status',route(async req=>{
    const {id,status}=z.object({id:z.string().min(1).max(80),status:z.enum(['NEW','READ','REPLIED'])}).parse(req.body);
    await db.contactMessage.update({where:{id},data:{status}});
  },managers));
  app.post('/api/settings',route(async (req,_res,user)=>{
    const input=z.object({
      name,checkIn:clock,checkOut:clock,
      address:z.string().trim().max(180).optional(),
      phone:z.string().trim().max(40).optional(),
      email:z.string().trim().max(120).optional(),
      bankId:z.string().trim().max(20).optional(),
      bankName:z.string().trim().max(60).optional(),
      bankAccount:z.string().trim().max(40).optional(),
      bankOwner:z.string().trim().max(80).optional()
    }).parse(req.body);
    if(input.checkIn<=input.checkOut) throw new Problem('Giờ nhận cần muộn hơn giờ trả phòng.');
    const current=await db.hotel.findUniqueOrThrow({where:{id:hotelId}});
    const prevSettings=(current.settings&&typeof current.settings==='object'&&!Array.isArray(current.settings))?current.settings as Record<string,unknown>:{};
    await db.hotel.update({where:{id:hotelId},data:{
      name:input.name,checkInTime:input.checkIn,checkOutTime:input.checkOut,
      ...(input.address!==undefined?{address:input.address}:{}),
      ...(input.phone!==undefined?{phone:input.phone}:{}),
      ...(input.email!==undefined?{email:input.email}:{}),
      settings:{
        ...prevSettings,
        ...(input.bankId!==undefined?{bankId:input.bankId}:{}),
        ...(input.bankName!==undefined?{bankName:input.bankName}:{}),
        ...(input.bankAccount!==undefined?{bankAccount:input.bankAccount}:{}),
        ...(input.bankOwner!==undefined?{bankOwner:input.bankOwner}:{})
      }
    }});
    await logActivity(db,user!.id,'SETTINGS_UPDATED',input.name);
  },['owner']));
  app.post('/api/forgot-password',limit,route(async req=>{
    const input=z.object({email}).parse(req.body);
    const user=await db.user.findUnique({where:{email:input.email},select:{id:true,name:true,isActive:true}});
    if(!user||!user.isActive) return {ok:true,sent:true};
    const code=String(randomInt(100000,1000000));
    const expiresAt=new Date(Date.now()+10*60_000);
    await db.otpCode.deleteMany({where:{phone:input.email}});
    await db.otpCode.create({data:{phone:input.email,code,expiresAt}});
    const localPreview=!process.env.SMTP_HOST;
    if(localPreview) {
      const previewFile=path.resolve(__dirname,'../.mail-preview.html');
      fs.writeFileSync(previewFile,
        `<!doctype html><meta charset="utf-8"><title>Stellarys OTP</title><h2>Mã khôi phục mật khẩu Stellarys</h2><p>Email: <b>${input.email}</b></p><p>Mã OTP (hiệu lực 10 phút): <strong style="font-size:24px">${code}</strong></p>`,
        {mode:0o600});
    }
    return {ok:true,sent:true,...(localPreview&&process.env.NODE_ENV!=='production'?{devCode:code}:{})};
  }));
  app.post('/api/reset-password',limit,route(async req=>{
    const input=z.object({email,code:z.string().trim().regex(/^\d{6}$/),password}).parse(req.body);
    const otp=await db.otpCode.findFirst({where:{phone:input.email,verified:false},orderBy:{createdAt:'desc'}});
    if(!otp||otp.expiresAt<=new Date()||otp.attempts>=5) throw new Problem('Mã xác nhận không hợp lệ hoặc đã hết hạn.');
    if(otp.code!==input.code) {
      await db.otpCode.update({where:{id:otp.id},data:{attempts:{increment:1}}});
      throw new Problem('Mã xác nhận không đúng.');
    }
    const user=await db.user.findUnique({where:{email:input.email}});
    if(!user||!user.isActive) throw new Problem('Tài khoản không khả dụng.',404);
    const hash=await bcrypt.hash(input.password,12);
    await db.$transaction([
      db.otpCode.update({where:{id:otp.id},data:{verified:true}}),
      db.user.update({where:{id:user.id},data:{password:hash}}),
      db.webSession.deleteMany({where:{userId:user.id}})
    ]);
    await logActivity(db,user.id,'PASSWORD_RESET',input.email);
  }));
  app.post('/api/upload/room-image',(req,res,next)=>{
    (async()=>{
      const user=await identity(req);
      if(!user) throw new Problem('Hãy đăng nhập để tiếp tục.',401);
      if(!managers.includes(user.role)) throw new Problem('Tài khoản không có quyền tải ảnh.',403);
      await new Promise<void>((resolve,reject)=>imageUpload.single('file')(req,res,err=>err?reject(err):resolve()));
      if(!req.file) throw new Problem('Vui lòng chọn tệp ảnh hợp lệ.',400);
      const extMap:Record<string,string>={'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp'};
      const ext=extMap[req.file.mimetype]||'.png';
      fs.mkdirSync(uploadDir,{recursive:true});
      const filename=`room-${Date.now()}-${randomBytes(4).toString('hex')}${ext}`;
      fs.writeFileSync(path.join(uploadDir,filename),req.file.buffer);
      await logActivity(db,user.id,'IMAGE_UPLOADED',filename);
      res.json({path:`ui/images/uploads/${filename}`});
    })().catch(next);
  });
  app.post('/api/amenities',route(async (req,_res,user)=>{
    const input=z.object({
      id:z.string().min(1).max(80).optional(),
      icon:z.enum(['pool','spa','dining','shuttle','pin','phone','mail']).default('pool'),
      titleVi:z.string().trim().min(2).max(80),
      titleEn:z.string().trim().min(2).max(80),
      descVi:z.string().trim().min(5).max(240),
      descEn:z.string().trim().min(5).max(240),
      sortOrder:z.number().int().min(0).max(99).default(10)
    }).parse(req.body);
    if(input.id) {
      await db.amenity.update({where:{id:input.id},data:{icon:input.icon,titleVi:input.titleVi,titleEn:input.titleEn,
        descVi:input.descVi,descEn:input.descEn,sortOrder:input.sortOrder}});
      await logActivity(db,user!.id,'AMENITY_UPDATED',input.titleVi);
    } else {
      await db.amenity.create({data:{hotelId,icon:input.icon,titleVi:input.titleVi,titleEn:input.titleEn,
        descVi:input.descVi,descEn:input.descEn,sortOrder:input.sortOrder}});
      await logActivity(db,user!.id,'AMENITY_CREATED',input.titleVi);
    }
  },managers));
  app.post('/api/amenities/toggle',route(async (req,_res,user)=>{
    const {id,active}=z.object({id:z.string().min(1).max(80),active:z.boolean()}).parse(req.body);
    const a=await db.amenity.update({where:{id},data:{isActive:active}});
    await logActivity(db,user!.id,active?'AMENITY_ENABLED':'AMENITY_DISABLED',a.titleVi);
  },managers));
  app.post('/api/rates',route(async (req,_res,user)=>{
    const input=z.object({type:z.string().min(1).max(40),price:z.number().int().min(1000).max(100000000)}).parse(req.body);
    const cur=await db.roomType.findUniqueOrThrow({where:{id:input.type}});
    await db.roomType.update({where:{id:input.type},data:{
      baseRateDaily:input.price,
      ...(cur.weekendRate===cur.baseRateDaily?{weekendRate:input.price}:{}),
      ...(cur.holidayRate===cur.baseRateDaily?{holidayRate:input.price}:{})
    }});
    await logActivity(db,user!.id,'RATE_UPDATED',input.type,input.price.toLocaleString('vi-VN')+'đ');
  },managers));
  app.post('/api/room-types',route(async (req,_res,user)=>{
    const input=z.object({
      id:z.string().min(1).max(40),
      name:z.string().trim().min(2).max(80),
      price:z.number().int().min(1000).max(100000000),
      weekendRate:z.number().int().min(1000).max(100000000).optional(),
      holidayRate:z.number().int().min(1000).max(100000000).optional(),
      capacity:z.number().int().min(1).max(12),
      area:z.number().int().min(10).max(500),
      bedLabel:z.string().trim().min(1).max(60),
      description:z.string().trim().max(400),
      images:z.array(z.string().trim().min(1).max(200)).max(8).optional()
    }).parse(req.body);
    const safeImages=(input.images||[]).filter(img=>/^ui\/images\/(?:uploads\/)?[A-Za-z0-9._-]+$/.test(img));
    await db.roomType.update({where:{id:input.id},data:{
      name:input.name,baseRateDaily:input.price,
      ...(input.weekendRate!==undefined?{weekendRate:input.weekendRate}:{}),
      ...(input.holidayRate!==undefined?{holidayRate:input.holidayRate}:{}),
      maxGuests:input.capacity,area:input.area,
      bedType:input.bedLabel,description:input.description,
      ...(safeImages.length?{images:safeImages}:{})
    }});
    await logActivity(db,user!.id,'ROOM_TYPE_UPDATED',input.name);
  },managers));
  app.post('/api/rooms',route(async req=>{
    const input=z.object({
      roomNumber:z.string().trim().regex(/^[A-Za-z0-9\-]{2,12}$/),
      floor:z.number().int().min(1).max(50),
      typeId:z.string().min(1).max(40)
    }).parse(req.body);
    const id='room-'+input.roomNumber.toLowerCase();
    await db.room.create({data:{id,hotelId,roomNumber:input.roomNumber,floor:input.floor,roomTypeId:input.typeId,status:'EMPTY'}});
  },managers));
  app.post('/api/shifts',route(async (req,_res,user)=>{
    const input=assignShift.parse(req.body);
    return write(tx=>saveShift(tx,user!.id,input));
  },managers));
  app.post('/api/shifts/delete',route(async (req,_res,user)=>{
    const {id}=z.object({id:z.string().min(1).max(80)}).parse(req.body);
    await write(async tx=>{
      const existing=await tx.shiftAssignment.findFirst({
        where:{id,hotelId},
        include:{staff:{include:{user:{select:{name:true}}}}}
      });
      if(!existing) throw new Problem('Không tìm thấy ca trực.',404);
      await tx.shiftAssignment.delete({where:{id}});
      await logActivity(tx,user!.id,'SHIFT_REMOVED',`${existing.staff.user.name} · ${existing.workDate}`,existing.shiftType);
    });
  },managers));
  app.post('/api/member-card',route(async (req,_res,user)=>{
    const action=String((req.body as Record<string,unknown>)?.action||'');
    if(action==='order') {
      const input=z.object({
        action:z.literal('order'),
        material:z.enum(['PVC_BLACK','METAL_BLACK_GOLD']),
        delivery:z.enum(['RECEPTION','SHIPPING']),
        phone:z.string().trim().min(8).max(20),
        address:z.string().trim().max(240).optional()
      }).parse(req.body);
      if(input.delivery==='SHIPPING' && !input.address) {
        throw new Problem('Vui lòng nhập địa chỉ giao thẻ cứng.');
      }
      const matLabel=input.material==='METAL_BLACK_GOLD'?'Kim loại đen khắc vàng (450.000đ)':'PVC đen nhám chữ vàng (150.000đ)';
      const delLabel=input.delivery==='SHIPPING'?`Giao tận nơi: ${input.address}`:'Nhận trực tiếp tại quầy lễ tân';
      const cardNo=user!.memberCardNumber||'Chưa cấp';
      await db.contactMessage.create({
        data:{
          hotelId,
          name:user!.name,
          email:user!.email||'',
          phone:input.phone,
          message:`[Yêu cầu cấp thẻ cứng Stellarys] Số thẻ: ${cardNo} · Chất liệu: ${matLabel} · ${delLabel}`
        }
      });
      if(!user!.physicalCardUid || user!.physicalCardUid.startsWith('ORDERED:')) {
        await db.user.update({where:{id:user!.id},data:{physicalCardUid:`ORDERED:${input.material}`}});
      }
      await logActivity(db,user!.id,'MEMBER_CARD_ORDERED',cardNo,matLabel);
      return {ok:true};
    }
    throw new Problem('Chỉ Lễ tân mới được in, kích hoạt và liên kết thẻ cứng.',403);
  },['guest']));
  app.post('/api/staff/member-card',route(async (req,_res,user)=>{
    const action=String((req.body as Record<string,unknown>)?.action||'');
    if(action==='issue') {
      const input=z.object({
        action:z.literal('issue'),
        userId:z.string().min(1).max(80),
        serial:z.string().trim().regex(/^[A-Za-z0-9\-]{6,32}$/)
      }).parse(req.body);
      const guest=await db.user.findFirst({where:{id:input.userId,role:'guest',isActive:true}});
      if(!guest) throw new Problem('Không tìm thấy tài khoản khách hàng.',404);
      let cardNo=guest.memberCardNumber;
      if(!cardNo) {
        for(let attempt=0;attempt<5;attempt++) {
          const candidate=generateMemberCardNumber();
          if(!await db.user.count({where:{memberCardNumber:candidate}})) { cardNo=candidate; break; }
        }
      }
      const uid=input.serial.toUpperCase();
      await db.user.update({where:{id:guest.id},data:{memberCardNumber:cardNo,physicalCardUid:uid}});
      await logActivity(db,user!.id,'MEMBER_CARD_ISSUED',`${guest.name} (${cardNo||guest.id})`,uid);
      return {ok:true,memberCardNumber:cardNo,physicalCardUid:uid};
    }
    if(action==='revoke') {
      const input=z.object({action:z.literal('revoke'),userId:z.string().min(1).max(80)}).parse(req.body);
      const guest=await db.user.findFirst({where:{id:input.userId,role:'guest'}});
      if(!guest) throw new Problem('Không tìm thấy tài khoản khách hàng.',404);
      await db.user.update({where:{id:guest.id},data:{physicalCardUid:null}});
      await logActivity(db,user!.id,'MEMBER_CARD_REVOKED',`${guest.name} (${guest.memberCardNumber||guest.id})`,guest.physicalCardUid||'');
      return {ok:true};
    }
    throw new Problem('Thao tác thẻ thành viên không hợp lệ.');
  },operators));
  app.post('/api/rooms/delete',route(async req=>{
    const {id}=z.object({id:z.string().min(1).max(80)}).parse(req.body);
    const hasBookings=await db.booking.count({where:{roomId:id}});
    if(hasBookings) throw new Problem('Không thể xóa phòng đã có lịch sử đặt phòng. Hãy chuyển sang Bảo trì nếu ngừng khai thác.',409);
    await db.room.delete({where:{id}});
  },managers));
  app.get('/api/backup',(req,res,next)=>{
    (async()=>{
      const user=await identity(req);
      if(!user) { res.status(401).json({error:'Hãy đăng nhập để tiếp tục.'}); return; }
      if(user.role!=='owner') { res.status(403).json({error:'Chỉ chủ khách sạn mới được tải sao lưu.'}); return; }
      const dbFile=path.resolve(__dirname,'../prisma/hotel.db');
      if(!fs.existsSync(dbFile)) { res.status(404).json({error:'Không tìm thấy tệp cơ sở dữ liệu.'}); return; }
      res.download(dbFile,`stellarys-backup-${today()}.db`);
    })().catch(next);
  });
  app.use('/api',(_req,res)=>{res.status(404).json({error:'Không tìm thấy API.'});});
  app.use('/ui',express.static(path.join(root,'ui'),{index:false}));
  app.get('/',(_req,res)=>res.sendFile(path.join(root,'index.html')));
  app.use((err:unknown,_req:Request,res:Response,_next:NextFunction)=>{
    if(err instanceof Problem) return res.status(err.status).json({error:err.message});
    if(err instanceof z.ZodError || err instanceof SyntaxError) return res.status(400).json({error:'Thông tin không hợp lệ. Kiểm tra lại các trường đã nhập.'});
    if(err instanceof Prisma.PrismaClientKnownRequestError) {
      if(err.code==='P2002') return res.status(409).json({error:'Dữ liệu đã tồn tại. Vui lòng kiểm tra email.'});
      if(['P1008','P2034','P2028'].includes(err.code)) return res.status(409).json({error:'Dữ liệu vừa thay đổi. Vui lòng thử lại.'});
    }
    console.error(err instanceof Error?err.name:'Error');
    res.status(500).json({error:'Máy chủ chưa xử lý được yêu cầu.'});
  });
  return app;
}
