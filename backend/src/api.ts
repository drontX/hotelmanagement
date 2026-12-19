import express, {Request,Response,NextFunction} from 'express';
import { Prisma } from '@prisma/client';
import { createHash,randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import QRCode from 'qrcode';
import { z } from 'zod';
import {roomChange,relocate,charge,addCharge,service,maintenance,today,db,hotelId,dateText,day,write,transition,order,reserve,clock,Problem,DEFAULT_BANK,buildVietQrPayload,VOUCHERS} from './hotel';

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
const fields={id:true,name:true,email:true,role:true,isActive:true} as const;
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
  return db.$transaction(async tx=>{
    const hotel=await tx.hotel.findUniqueOrThrow({where:{id:hotelId}});
    const inventory=await tx.room.findMany({where:{hotelId},orderBy:{roomNumber:'asc'}});
    const types=await tx.roomType.findMany({where:{hotelId}});
    const staff=manager?await tx.user.findMany({where:{role:{in:role==='owner'?[...staffRoles]:['housekeeping']}},select:fields}):[];
    const bookings=user&&!cleaner?await tx.booking.findMany({
      where:{hotelId,...(operator?{}:{userId:user.id})},orderBy:{createdAt:'asc'}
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
    return {user,staff,workHistory,vouchers:Object.entries(VOUCHERS).map(([code,v])=>({code,...v})),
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
      types:types.map(t=>({id:t.id,name:t.name,price:t.baseRateDaily,capacity:t.maxGuests,area:t.area,
        bedLabel:t.bedType,description:t.description||'',images:Array.isArray(t.images)?t.images.filter((x):x is string=>typeof x==='string'):[]})),
      roomStatus:Object.fromEntries(inventory.map(r=>[r.id,operator||assigned.includes(r)?r.status:r.status==='MAINTENANCE'?'MAINTENANCE':'EMPTY'])),
      assignments:Object.fromEntries(assigned.map(r=>[r.id,r.assignedTo])),
      cleaningNotes:Object.fromEntries(assigned.map(r=>[r.id,r.notes])),
      blocks:blocks.filter(b=>!cleaner||assigned.some(r=>r.id===b.roomId)).map(b=>({roomId:b.roomId,checkIn:dateText(b.checkIn),checkOut:dateText(b.checkOut)})),
      bookings:bookings.map(b=>({code:b.bookingCode,group:b.groupId,roomId:b.roomId,
        checkIn:dateText(b.checkIn),checkOut:dateText(b.checkOut),guests:b.guests,status:b.status,
        guestName:b.guestName,discount:b.discountAmount||0,total:b.totalAmount,depositAmount:b.depositAmount,paid:b.paidAmount,
        charges:Array.isArray(b.extraCharges)?b.extraCharges.map(x=>({label:(x as Prisma.JsonObject).label,amount:(x as Prisma.JsonObject).amount})):[],
        payment:b.method,preferences:b.preferences,note:b.notes,arrival:b.arrival,isGuest:b.userId===user?.id,
        ...(operator?{phone:b.guestPhone,email:b.guestEmail,source:b.source,created:b.createdAt,entered:b.actualCheckIn,departed:b.actualCheckOut}:{}),
        closed:b.actualCheckOut?dateText(new Date(+b.actualCheckOut+7*3600000)):null}))};
  });
}

export function createApp(ownerKey:string) {
  const app=express();
  app.disable('x-powered-by');
  app.use(helmet({strictTransportSecurity:false,contentSecurityPolicy:{directives:{'upgrade-insecure-requests':null}}}));
  app.use('/api',(req,res,next)=>{
    res.set('Cache-Control','no-store');
    if(req.method!=='GET' && (!req.is('application/json') || req.get('X-Stellarys')!=='1' ||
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
  app.post('/api/relocate',route(async req=>{
    const input=roomChange.parse(req.body);
    await write(tx=>relocate(tx,input));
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
  app.post('/api/settings',route(async req=>{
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
  },['owner']));
  app.post('/api/rates',route(async req=>{
    const input=z.object({type:z.string().min(1).max(40),price:z.number().int().min(1000).max(100000000)}).parse(req.body);
    await db.roomType.update({where:{id:input.type},data:{baseRateDaily:input.price}});
  },managers));
  app.post('/api/room-types',route(async req=>{
    const input=z.object({
      id:z.string().min(1).max(40),
      name:z.string().trim().min(2).max(80),
      price:z.number().int().min(1000).max(100000000),
      capacity:z.number().int().min(1).max(12),
      area:z.number().int().min(10).max(500),
      bedLabel:z.string().trim().min(1).max(60),
      description:z.string().trim().max(400),
      images:z.array(z.string().trim().min(1).max(200)).max(8).optional()
    }).parse(req.body);
    const safeImages=(input.images||[]).filter(img=>/^ui\/images\/[A-Za-z0-9._-]+$/.test(img));
    await db.roomType.update({where:{id:input.id},data:{
      name:input.name,baseRateDaily:input.price,maxGuests:input.capacity,area:input.area,
      bedType:input.bedLabel,description:input.description,
      ...(safeImages.length?{images:safeImages}:{})
    }});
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
  const root=path.resolve(__dirname,'../..');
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
