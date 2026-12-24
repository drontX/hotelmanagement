import { Prisma, PrismaClient } from '../generated/prisma';
import { randomInt, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';

export const hotelId = 'stellarys';
export const db = new PrismaClient();
export type Tx = Prisma.TransactionClient;

export class Problem extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = 'Problem';
  }
}

export interface VoucherRule {
  code: string;
  type: string;
  value: number;
}

export interface VietQrOptions {
  bankId: string;
  accountNo: string;
  amount: number;
  info: string;
}

export interface PricingInput {
  baseRate: number;
  weekendRate?: number;
  holidayRate?: number;
  checkIn?: string;
  nights: number;
  lead: number;
  work?: boolean;
  pet?: boolean;
  petTier?: 'none' | 'small' | 'medium';
  voucher?: VoucherRule | null;
  redeemPoints?: number;
}

export interface PricingBreakdown {
  baseSubtotal: number;
  weekendNights: number;
  holidayNights: number;
  autoRate: number;
  autoDiscount: number;
  voucherDiscount: number;
  pointsDiscount: number;
  redeemedPoints: number;
  petSurcharge: number;
  discountAmount: number;
  totalAmount: number;
  depositAmount: number;
  voucherCode: string;
}

export const POINT_VALUE_VND = 1_000;
export const VIETNAM_HOLIDAYS = new Set(['01-01', '04-30', '05-01', '09-02']);

export function calculateNightlySubtotal(
  checkIn: string | undefined,
  nights: number,
  baseRate: number,
  weekendRate?: number,
  holidayRate?: number
): { baseSubtotal: number; weekendNights: number; holidayNights: number } {
  const wk = weekendRate && weekendRate > 0 ? weekendRate : baseRate;
  const hol = holidayRate && holidayRate > 0 ? holidayRate : baseRate;
  if (!checkIn || (wk === baseRate && hol === baseRate)) {
    return { baseSubtotal: nights * baseRate, weekendNights: 0, holidayNights: 0 };
  }
  const startMs = Date.parse(`${checkIn}T00:00:00Z`);
  let baseSubtotal = 0;
  let weekendNights = 0;
  let holidayNights = 0;
  for (let i = 0; i < nights; i++) {
    const d = new Date(startMs + i * day);
    const md = d.toISOString().slice(5, 10);
    const dow = d.getUTCDay(); // 5 = Friday, 6 = Saturday
    if (VIETNAM_HOLIDAYS.has(md)) {
      baseSubtotal += hol;
      holidayNights++;
    } else if (dow === 5 || dow === 6) {
      baseSubtotal += wk;
      weekendNights++;
    } else {
      baseSubtotal += baseRate;
    }
  }
  return { baseSubtotal, weekendNights, holidayNights };
}

interface SeedRoom {
  id: string;
  roomNumber: string;
  floor: number;
  typeId: string;
}

interface SeedRoomType {
  price: number;
  area: number;
  capacity: number;
  bedLabel: string;
  description: string;
}

export const day = 86_400_000;
export const dateText = (value: Date): string => value.toISOString().slice(0, 10);
export const today = (): string => dateText(new Date(Date.now() + 7 * 3_600_000));
export const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const DEFAULT_VOUCHERS = [
  { code: 'STELLARYS10', type: 'percent', value: 10, label: 'STELLARYS10 (-10%)', minNights: 1 },
  { code: 'WELCOME200', type: 'flat', value: 200_000, label: 'WELCOME200 (-200.000đ/phòng)', minNights: 1 },
  { code: 'VIP15', type: 'percent', value: 15, label: 'VIP15 (-15%, từ 2 đêm)', minNights: 2 }
] as const;

export const DEFAULT_BANK = {
  bankId: '970436',
  bankName: 'Vietcombank',
  bankAccount: '1028394756',
  bankOwner: 'STELLARYS HOTEL SAIGON'
} as const;

export async function logActivity(
  tx: Tx | PrismaClient,
  userId: string | null | undefined,
  action: string,
  target = '',
  detail = ''
): Promise<void> {
  let actorName: string | null = null;
  if (userId) {
    const actor = await tx.user.findUnique({ where: { id: userId }, select: { name: true } });
    actorName = actor?.name ?? null;
  }
  await tx.activityLog.create({
    data: {
      hotelId,
      userId: userId || null,
      actorName,
      action,
      target: target || null,
      detail: detail ? detail.slice(0, 300) : null
    }
  });
}

export async function findVoucher(
  tx: Tx | PrismaClient,
  rawCode: string | undefined,
  nights: number
) {
  const code = (rawCode || '').trim().toUpperCase();
  if (!code) return null;
  const voucher = await tx.voucher.findUnique({ where: { hotelId_code: { hotelId, code } } });
  const now = new Date();
  if (!voucher || !voucher.isActive) {
    throw new Problem('Mã khuyến mãi không hợp lệ.');
  }
  if ((voucher.startsAt && voucher.startsAt > now) || (voucher.expiresAt && voucher.expiresAt < now)) {
    throw new Problem('Mã khuyến mãi đã hết hạn hoặc chưa bắt đầu.');
  }
  if (voucher.maxUses !== null && voucher.usedCount >= voucher.maxUses) {
    throw new Problem('Mã khuyến mãi đã hết lượt sử dụng.');
  }
  if (nights < voucher.minNights) {
    throw new Problem(`Mã ${code} chỉ áp dụng từ ${voucher.minNights} đêm.`);
  }
  return voucher;
}

export function crc16Ccitt(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function buildVietQrPayload(opts: VietQrOptions): string {
  const tlv = (id: string, val: string): string => `${id}${String(val.length).padStart(2, '0')}${val}`;
  const cleanInfo = opts.info
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 -]/g, '')
    .slice(0, 50);
  const accInfo =
    tlv('00', opts.bankId.replace(/\D/g, '').slice(0, 6) || '970436') +
    tlv('01', opts.accountNo.replace(/\s+/g, '').slice(0, 19));
  const merchantAcc = tlv('00', 'A000000727') + tlv('01', accInfo) + tlv('02', 'QRIBFTTA');
  const body =
    tlv('00', '01') +
    tlv('01', opts.amount > 0 ? '12' : '11') +
    tlv('38', merchantAcc) +
    tlv('53', '704') +
    (opts.amount > 0 ? tlv('54', String(Math.round(opts.amount))) : '') +
    tlv('58', 'VN') +
    (cleanInfo ? tlv('62', tlv('08', cleanInfo)) : '') +
    '6304';
  return body + crc16Ccitt(body);
}

export function calculateRoomPricing(params: PricingInput): PricingBreakdown {
  const { baseSubtotal, weekendNights, holidayNights } = calculateNightlySubtotal(
    params.checkIn,
    params.nights,
    params.baseRate,
    params.weekendRate,
    params.holidayRate
  );
  const stayRate = params.nights >= 30 ? 0.25 : params.nights >= 7 ? 0.15 : 0;
  const workRate = params.work ? 0.1 : 0;
  const autoRate = Math.max(stayRate, workRate);
  const autoDiscount = Math.round(baseSubtotal * autoRate);
  const afterAuto = baseSubtotal - autoDiscount;

  let voucherDiscount = 0;
  const voucher = params.voucher ?? null;
  if (voucher) {
    voucherDiscount =
      voucher.type === 'percent'
        ? Math.round((afterAuto * voucher.value) / 100)
        : Math.min(voucher.value, Math.round(afterAuto * 0.5));
  }

  const afterVoucher = Math.max(0, afterAuto - voucherDiscount);
  const requestedPoints = Math.max(0, Math.floor(params.redeemPoints || 0));
  const maxPointsAllowed = Math.floor((afterVoucher * 0.3) / POINT_VALUE_VND);
  const redeemedPoints = Math.min(requestedPoints, maxPointsAllowed);
  const pointsDiscount = redeemedPoints * POINT_VALUE_VND;

  const petRate = params.pet
    ? params.petTier === 'medium'
      ? 300_000
      : params.petTier === 'small'
        ? 150_000
        : 0
    : 0;
  const petSurcharge = petRate * params.nights;
  const discountAmount = autoDiscount + voucherDiscount + pointsDiscount;
  const totalAmount = Math.max(0, baseSubtotal - discountAmount + petSurcharge);
  const depositAmount = params.lead >= 7 * day ? Math.round(totalAmount * 0.2) : 0;

  return {
    baseSubtotal,
    weekendNights,
    holidayNights,
    autoRate,
    autoDiscount,
    voucherDiscount,
    pointsDiscount,
    redeemedPoints,
    petSurcharge,
    discountAmount,
    totalAmount,
    depositAmount,
    voucherCode: voucher?.code || ''
  };
}

const demoAccounts = [
  { name: 'Chủ khách sạn', email: 'chu@stellarys.test', role: 'owner' },
  { name: 'Quản lý', email: 'quanly@stellarys.test', role: 'manager', staffRole: 'manager' },
  { name: 'Lễ tân', email: 'letan@stellarys.test', role: 'receptionist', staffRole: 'receptionist' },
  { name: 'Buồng phòng', email: 'buongphong@stellarys.test', role: 'housekeeping', staffRole: 'housekeeping' },
  { name: 'Khách lưu trú', email: 'khach@stellarys.test', role: 'guest' }
] as const;
const demoPassword = 'Demo12345!';

export async function initialize(): Promise<void> {
  if (!(await db.hotel.findUnique({ where: { id: hotelId } }))) {
    await createHotel();
  }
  await seedExtras();
}

async function seedExtras(): Promise<void> {
  if (!(await db.voucher.count({ where: { hotelId } }))) {
    await db.voucher.createMany({ data: DEFAULT_VOUCHERS.map((v) => ({ hotelId, ...v })) });
  }
  if (!(await db.amenity.count({ where: { hotelId } }))) {
    await db.amenity.createMany({
      data: [
        {
          hotelId,
          icon: 'pool',
          sortOrder: 1,
          titleVi: 'Hồ bơi vô cực',
          titleEn: 'Infinity Pool',
          descVi: 'Hồ bơi nước ấm ngoài trời nhìn ra trung tâm Sài Gòn, mở cửa 06:00–22:00.',
          descEn: 'Heated outdoor pool overlooking the Saigon skyline, open 06:00–22:00.'
        },
        {
          hotelId,
          icon: 'spa',
          sortOrder: 2,
          titleVi: 'Stellarys Spa & Xông hơi',
          titleEn: 'Stellarys Spa & Sauna',
          descVi: 'Liệu trình thảo mộc Đông Dương, phòng xông hơi khô và bể sục thư giãn.',
          descEn: 'Indochine botanical treatments, dry sauna and hydrotherapy jacuzzi.'
        },
        {
          hotelId,
          icon: 'dining',
          sortOrder: 3,
          titleVi: 'Nhà hàng & Bữa sáng',
          titleEn: 'Dining & Breakfast',
          descVi: 'Buffet sáng Á – Âu miễn phí cho mọi hạng phòng cùng quầy cà phê đặc sản.',
          descEn: 'Complimentary Asian & Western breakfast buffet plus a specialty coffee bar.'
        },
        {
          hotelId,
          icon: 'shuttle',
          sortOrder: 4,
          titleVi: 'Đưa đón sân bay 24/7',
          titleEn: '24/7 Airport Shuttle',
          descVi: 'Xe riêng đón tiễn sân bay Tân Sơn Nhất chỉ 20 phút di chuyển.',
          descEn: 'Private transfers to Tan Son Nhat airport in just 20 minutes.'
        }
      ]
    });
  }
  if (!(await db.review.count({ where: { hotelId } }))) {
    await db.review.createMany({
      data: [
        {
          hotelId,
          roomTypeId: 'family',
          guestName: 'Minh Anh N.',
          rating: 5,
          status: 'APPROVED',
          comment: 'Phòng rộng, ban công nhìn thẳng xuống hồ bơi rất thư giãn. Lễ tân hỗ trợ nhận phòng nhanh gọn.'
        },
        {
          hotelId,
          roomTypeId: 'double',
          guestName: 'David L.',
          rating: 5,
          status: 'APPROVED',
          comment: 'Right in District 1 yet remarkably peaceful inside. Delicious breakfast and spotless rooms.'
        },
        {
          hotelId,
          roomTypeId: 'single',
          guestName: 'Hoàng Phúc T.',
          rating: 4,
          status: 'APPROVED',
          comment: 'Đặt phòng trực tuyến rõ ràng, quét QR kiểm tra đơn tiện lợi. Sẽ quay lại trong chuyến công tác tới.'
        }
      ]
    });
  }
}

async function createHotel(): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const seed = require('../../ui/rooms.js') as {
    hotelRooms: SeedRoom[];
    hotelRoomTypes: Record<string, SeedRoomType>;
  };
  const names: Record<string, string> = {
    single: 'Deluxe Garden',
    double: 'Premier Pool View',
    family: 'Stellarys Suite'
  };
  const defaultImages: Record<string, string[]> = {
    single: ['ui/images/garden.png', 'ui/images/resort.png', 'ui/images/pool.png'],
    double: ['ui/images/pool.png', 'ui/images/resort.png', 'ui/images/garden.png'],
    family: ['ui/images/suite.png', 'ui/images/pool.png', 'ui/images/resort.png', 'ui/images/garden.png']
  };

  await db.$transaction(async (tx) => {
    await tx.hotel.create({
      data: {
        id: hotelId,
        slug: hotelId,
        name: 'Stellarys Hotel',
        address: '188 Đồng Khởi, Quận 1, TP. Hồ Chí Minh',
        phone: '028 3822 8899',
        email: 'concierge@stellarys.vn',
        settings: DEFAULT_BANK
      }
    });
    for (const [id, name] of Object.entries(names)) {
      const type = seed.hotelRoomTypes[id];
      await tx.roomType.create({
        data: {
          hotelId,
          id,
          code: id,
          name,
          baseRateDaily: type.price,
          weekendRate: type.price,
          holidayRate: type.price,
          baseRateHourly: 0,
          area: type.area,
          maxGuests: type.capacity,
          bedType: type.bedLabel,
          description: type.description,
          images: defaultImages[id] || []
        }
      });
    }
    await tx.room.createMany({
      data: seed.hotelRooms.map((r) => ({
        hotelId,
        id: r.id,
        roomNumber: r.roomNumber,
        floor: r.floor,
        roomTypeId: r.typeId
      }))
    });
  });
}

export async function seedDemoAccounts() {
  if (await db.user.count()) return;
  for (const account of demoAccounts) {
    if (await db.user.findUnique({where:{email:account.email},select:{id:true}})) continue;
    const data = {
      name:account.name,
      email:account.email,
      role:account.role,
      password:await bcrypt.hash(demoPassword,12)
    };
    if ('staffRole' in account) {
      await db.user.create({data:{...data,staff:{create:{hotelId,staffRole:account.staffRole}}}});
    } else {
      await db.user.create({data});
    }
  }
}

// Take the SQLite writer lock before reading availability or status.
export function write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`UPDATE Hotel SET name=name WHERE id=${hotelId}`;
      return fn(tx);
    },
    { maxWait: 10_000, timeout: 10_000 }
  );
}

const dateField = z.string().date();
const noteField = z.string().trim().max(250).optional();

export const order = z.object({
  type: z.string().min(1).max(40),
  checkIn: dateField,
  checkOut: dateField,
  adult: z.number().int().min(1).max(24),
  baby: z.number().int().min(0).max(24),
  child: z.number().int().min(0).max(24),
  quantity: z.number().int().min(1).max(6),
  name: z.string().trim().min(1).max(100),
  visitor: z.string().trim().min(1).max(100).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ]{8,18}$/)
    .refine((s) => s.replace(/\D/g, '').length >= 8),
  email: z.string().trim().email().max(254).optional(),
  arrival: clock,
  note: noteField,
  company: noteField,
  pets: noteField,
  work: z.boolean().optional(),
  pet: z.boolean().optional(),
  petTier: z.enum(['none', 'small', 'medium']).optional(),
  voucher: z.string().trim().max(32).optional(),
  redeemPoints: z.number().int().min(0).max(1_000_000).optional(),
  roomId: z.string().max(80).optional(),
  payment: z.enum(['Thanh toán tại khách sạn', 'Chuyển khoản ngân hàng', 'Thẻ thanh toán']),
  quotedTotal: z.number().int().positive(),
  quotedDeposit: z.number().int().nonnegative()
});

export async function reserve(
  tx: Tx,
  userId: string,
  staff: boolean,
  input: z.infer<typeof order>
): Promise<{ groupId: string }> {
  if (!staff && !input.email) {
    throw new Problem('Vui lòng nhập email đặt phòng.');
  }
  const hotel = await tx.hotel.findUniqueOrThrow({ where: { id: hotelId } });
  const type = await tx.roomType.findFirst({ where: { id: input.type, hotelId } });
  if (!type) {
    throw new Problem('Hạng phòng không tồn tại.', 404);
  }

  const checkIn = new Date(input.checkIn);
  const checkOut = new Date(input.checkOut);
  const lead = Date.parse(`${input.checkIn}T${hotel.checkInTime}+07:00`) - Date.now();
  const nights = (+checkOut - +checkIn) / day;
  const people = input.adult + input.child + input.baby;
  const { quantity } = input;

  if (nights < 1 || nights > 30 || lead > 31 * day || (staff ? input.checkIn < today() : lead < day)) {
    throw new Problem('Ngày lưu trú không hợp lệ. Vui lòng kiểm tra lại thời gian đặt phòng.');
  }
  if (input.adult < quantity || people > quantity * type.maxGuests) {
    throw new Problem('Số khách không phù hợp với sức chứa.');
  }

  const voucher = await findVoucher(tx, input.voucher, nights);
  const requestedPerRoom = !staff && input.redeemPoints ? Math.floor(input.redeemPoints / quantity) : 0;
  const pricing = calculateRoomPricing({
    baseRate: type.baseRateDaily,
    weekendRate: type.weekendRate,
    holidayRate: type.holidayRate,
    checkIn: input.checkIn,
    nights,
    lead,
    work: input.work,
    pet: input.pet,
    petTier: input.petTier,
    voucher,
    redeemPoints: requestedPerRoom
  });
  const totalRedeemedPoints = pricing.redeemedPoints * quantity;
  if (totalRedeemedPoints > 0) {
    const guest = await tx.user.findUnique({ where: { id: userId }, select: { points: true } });
    if (!guest || guest.points < totalRedeemedPoints) {
      throw new Problem('Số điểm thành viên hiện tại không đủ để quy đổi.', 409);
    }
  }
  const { totalAmount, depositAmount, discountAmount } = pricing;

  if (totalAmount * quantity !== input.quotedTotal || depositAmount * quantity !== input.quotedDeposit) {
    throw new Problem('Giá phòng đã thay đổi. Hãy tải lại trang trước khi đặt.', 409);
  }
  if (input.roomId && (!staff || quantity !== 1)) {
    throw new Problem('Không thể chọn phòng cụ thể.', 403);
  }

  const available = await tx.room.findMany({
    where: {
      hotelId,
      id: input.roomId,
      roomTypeId: input.type,
      status: input.checkIn === today() ? 'EMPTY' : { not: 'MAINTENANCE' },
      bookings: {
        none: {
          status: { in: ['PENDING', 'CHECKED_IN', 'CONFIRMED'] },
          checkIn: { lt: checkOut },
          checkOut: { gt: checkIn }
        }
      }
    },
    orderBy: { roomNumber: 'asc' },
    take: quantity
  });

  if (available.length < quantity) {
    throw new Problem('Không còn đủ phòng trống. Hãy chọn lại ngày hoặc hạng phòng.', 409);
  }

  const groupId = randomUUID();
  const discountNote = [
    pricing.autoRate ? `Ưu đãi ${Math.round(pricing.autoRate * 100)}%` : '',
    pricing.voucherCode ? `Voucher ${pricing.voucherCode}` : '',
    pricing.redeemedPoints ? `Đổi ${pricing.redeemedPoints} điểm (-${pricing.pointsDiscount.toLocaleString('vi-VN')}đ)` : '',
    pricing.petSurcharge ? `Phụ phí thú cưng +${pricing.petSurcharge.toLocaleString('vi-VN')}đ` : ''
  ]
    .filter(Boolean)
    .join(' · ');
  const preferences = [
    input.company,
    input.pets,
    discountNote,
    `${input.adult} người lớn · ${input.baby} trẻ dưới 6 tuổi · ${input.child} trẻ 6–11 tuổi · ${quantity} phòng`
  ]
    .filter(Boolean)
    .join(' · ');

  for (let i = 0; i < available.length; i++) {
    const room = available[i];
    await tx.booking.create({
      data: {
        hotelId,
        roomId: room.id,
        groupId,
        userId,
        bookingCode: 'ST-' + randomUUID().slice(0, 8).toUpperCase(),
        checkIn,
        checkOut,
        guestName: input.visitor || input.name,
        guestPhone: input.phone,
        guestEmail: input.email,
        guests: Math.floor(people / quantity) + Number(i < people % quantity),
        childrenCount: input.child + input.baby,
        discountAmount,
        redeemedPoints: pricing.redeemedPoints,
        totalAmount,
        depositAmount,
        roomRate: type.baseRateDaily,
        notes: input.note,
        preferences,
        voucherId: voucher?.id,
        voucherCode: voucher?.code,
        arrival: input.arrival,
        method: input.payment,
        source: staff ? 'WALK_IN' : 'WEBSITE'
      }
    });
  }

  if (voucher) {
    await tx.voucher.update({ where: { id: voucher.id }, data: { usedCount: { increment: 1 } } });
  }
  if (totalRedeemedPoints > 0) {
    await tx.user.update({ where: { id: userId }, data: { points: { decrement: totalRedeemedPoints } } });
    await tx.pointHistory.create({
      data: {
        userId,
        points: -totalRedeemedPoints,
        type: 'REDEEM',
        description: `Đổi ${totalRedeemedPoints} điểm cho đơn nhóm ${groupId.slice(0, 8)}`
      }
    });
  }
  await logActivity(
    tx,
    userId,
    'BOOKING_CREATED',
    groupId.slice(0, 8),
    `${input.visitor || input.name} · ${type.name} × ${quantity} · ${input.checkIn} → ${input.checkOut}${voucher ? ' · ' + voucher.code : ''}`
  );
  return { groupId };
}

export async function transition(
  tx: Tx,
  code: string,
  action: 'cancel' | 'checkin' | 'checkout' | 'deposit',
  userId: string,
  operator: boolean,
  expected?: { roomId: string; total: number; paid: number }
): Promise<void> {
  const b = await tx.booking.findUnique({ where: { bookingCode: code }, include: { room: true } });
  if (!b || b.hotelId !== hotelId || (!operator && b.userId !== userId)) {
    throw new Problem('Không tìm thấy đơn.', 404);
  }
  if (expected && (expected.roomId !== b.roomId || expected.total !== b.totalAmount || expected.paid !== b.paidAmount)) {
    throw new Problem('Thông tin phòng hoặc số tiền đã thay đổi. Tải lại trước khi thu tiền.', 409);
  }

  if (action === 'cancel') {
    if (b.status !== 'PENDING' || b.paidAmount > 0) {
      throw new Problem('Không thể hủy đơn này. Vui lòng liên hệ lễ tân.', 409);
    }
    await tx.booking.update({ where: { id: b.id }, data: { status: 'CANCELED' } });
    if (b.voucherId) {
      const remainingGroup = b.groupId
        ? await tx.booking.count({ where: { groupId: b.groupId, status: { not: 'CANCELED' } } })
        : 0;
      if (remainingGroup === 0) {
        await tx.voucher.updateMany({
          where: { id: b.voucherId, usedCount: { gt: 0 } },
          data: { usedCount: { decrement: 1 } }
        });
      }
    }
    if (b.redeemedPoints > 0 && b.userId) {
      await tx.user.update({ where: { id: b.userId }, data: { points: { increment: b.redeemedPoints } } });
      await tx.pointHistory.create({
        data: {
          userId: b.userId,
          points: b.redeemedPoints,
          type: 'REFUND',
          description: `Hoàn ${b.redeemedPoints} điểm do hủy đơn ${code}`,
          bookingId: b.id
        }
      });
    }
    await logActivity(tx, userId, 'BOOKING_CANCELED', code, b.guestName || '');
    return;
  }

  if (!operator) {
    throw new Problem('Bạn không có quyền thực hiện thao tác này.', 403);
  }

  const out = action === 'checkout';
  const deposit = action === 'deposit';
  if (b.status !== (out ? 'CHECKED_IN' : 'PENDING')) {
    throw new Problem('Trạng thái đơn đã thay đổi.', 409);
  }
  if (!out && !deposit && (b.room.status !== 'EMPTY' || today() < dateText(b.checkIn) || today() >= dateText(b.checkOut))) {
    throw new Problem('Phòng chưa sẵn sàng hoặc chưa đúng ngày nhận phòng.', 409);
  }
  if (out && b.room.status !== 'OCCUPIED') {
    throw new Problem('Phòng đã thay đổi trạng thái.', 409);
  }
  if (deposit && (!b.depositAmount || b.paidAmount > 0)) {
    throw new Problem('Không có khoản cọc cần thu.', 409);
  }

  const amount = (deposit ? b.depositAmount : b.totalAmount) - b.paidAmount;
  if (amount > 0) {
    await tx.payment.create({
      data: {
        bookingId: b.id,
        amount,
        provider: 'FRONT_DESK',
        paymentType: deposit ? 'DEPOSIT' : 'FULL',
        paidAt: new Date(),
        status: 'COMPLETED',
        metadata: { operator: userId, method: b.method }
      }
    });
  }

  await tx.booking.update({
    where: { id: b.id },
    data: {
      paidAmount: { increment: amount },
      ...(deposit
        ? {}
        : out
          ? { status: 'CHECKED_OUT', actualCheckOut: new Date() }
          : { status: 'CHECKED_IN', actualCheckIn: new Date() })
    }
  });

  if (!deposit) {
    await tx.room.update({
      where: { id: b.roomId },
      data: { status: out ? 'NEEDS_CLEANING' : 'OCCUPIED', notes: null }
    });
  }

  if (out) {
    const vatRate = 0.08;
    const subtotal = Math.round(b.totalAmount / (1 + vatRate));
    const vatAmount = b.totalAmount - subtotal;
    const invoiceNumber = `INV-${today().replace(/-/g, '')}-${b.bookingCode.replace(/^ST-/, '')}`;
    await tx.invoice.upsert({
      where: { bookingId: b.id },
      update: { subtotal, vatRate, vatAmount, discountAmount: b.discountAmount, totalAmount: b.totalAmount },
      create: {
        invoiceNumber,
        bookingId: b.id,
        customerName: b.guestName,
        customerEmail: b.guestEmail,
        subtotal,
        vatRate,
        vatAmount,
        discountAmount: b.discountAmount,
        totalAmount: b.totalAmount
      }
    });

    if (b.userId) {
      const guest = await tx.user.findUnique({ where: { id: b.userId }, select: { id: true, role: true } });
      const earned = Math.floor(b.totalAmount / 10_000);
      if (guest?.role === 'guest' && earned > 0) {
        await tx.user.update({ where: { id: guest.id }, data: { points: { increment: earned } } });
        await tx.pointHistory.create({
          data: {
            userId: guest.id,
            points: earned,
            type: 'EARN',
            description: `Tích điểm trả phòng ${b.bookingCode}`,
            bookingId: b.id
          }
        });
      }
    }
  }

  await logActivity(
    tx,
    userId,
    deposit ? 'DEPOSIT_RECEIVED' : out ? 'CHECKED_OUT' : 'CHECKED_IN',
    code,
    `${b.guestName || ''} · Phòng ${b.room.roomNumber}${amount > 0 ? ' · thu ' + amount.toLocaleString('vi-VN') + 'đ' : ''}`
  );
}

export const roomChange = z.object({ code: z.string(), previous: z.string(), roomId: z.string() });
export async function relocate(tx: Tx, input: z.infer<typeof roomChange>, actorId?: string): Promise<void> {
  const booking = await tx.booking.findFirst({
    where: { hotelId, bookingCode: input.code, status: 'PENDING', roomId: input.previous },
    include: { room: true }
  });
  if (!booking || input.previous === input.roomId) {
    throw new Problem('Đơn đã thay đổi hoặc không thể đổi phòng.', 409);
  }
  const room = await tx.room.findFirst({
    where: {
      hotelId,
      id: input.roomId,
      roomTypeId: booking.room.roomTypeId,
      status: dateText(booking.checkIn) <= today() ? 'EMPTY' : { not: 'MAINTENANCE' },
      bookings: {
        none: {
          status: { in: ['PENDING', 'CHECKED_IN', 'CONFIRMED'] },
          checkIn: { lt: booking.checkOut },
          checkOut: { gt: booking.checkIn }
        }
      }
    }
  });
  if (!room) {
    throw new Problem('Phòng mới không cùng hạng, chưa sẵn sàng hoặc đã có người đặt.', 409);
  }
  await tx.booking.update({ where: { id: booking.id }, data: { roomId: room.id } });
  await logActivity(tx, actorId, 'ROOM_RELOCATED', input.code, `${booking.room.roomNumber} → ${room.roomNumber}`);
}

export const charge = z.object({
  code: z.string(),
  label: z.string().trim().min(1).max(90),
  amount: z.number().int().positive().max(100_000_000),
  previous: z.number().int().positive()
});
export async function addCharge(tx: Tx, userId: string, input: z.infer<typeof charge>): Promise<void> {
  const b = await tx.booking.findFirst({
    where: { hotelId, bookingCode: input.code, status: 'CHECKED_IN', totalAmount: input.previous }
  });
  if (!b) {
    throw new Problem('Tổng tiền hoặc trạng thái lưu trú đã thay đổi.', 409);
  }
  const existing = Array.isArray(b.extraCharges) ? b.extraCharges : [];
  const item = { label: input.label, amount: input.amount, by: userId, at: new Date().toISOString() };
  await tx.booking.update({
    where: { id: b.id },
    data: { extraCharges: [...existing, item], totalAmount: { increment: input.amount } }
  });
  await logActivity(tx, userId, 'CHARGE_ADDED', input.code, `${input.label} (+${input.amount.toLocaleString('vi-VN')}đ)`);
}

export const service = z.object({
  id: z.string(),
  previous: z.enum(['EMPTY', 'NEEDS_CLEANING', 'CLEANING', 'MAINTENANCE']),
  note: z.string().trim().min(2).max(240)
});
export async function maintenance(
  tx: Tx,
  userId: string,
  cleaner: boolean,
  input: z.infer<typeof service>
): Promise<void> {
  const releasing = input.previous === 'MAINTENANCE';
  if (cleaner && releasing) {
    throw new Problem('Chỉ quản lý được mở lại phòng.', 403);
  }
  const status = releasing ? 'NEEDS_CLEANING' : 'MAINTENANCE';
  const result = await tx.room.updateMany({
    where: { id: input.id, hotelId, status: input.previous, ...(cleaner ? { assignedTo: userId } : {}) },
    data: { status, notes: input.note }
  });
  if (!result.count) {
    throw new Problem('Kiểm tra lại phân công và trạng thái phòng.', 409);
  }
  const staff = await tx.staff.findUnique({ where: { userId } });
  await tx.housekeepingReport.create({
    data: { roomId: input.id, staffId: staff?.id, cleaningStatus: status, damageNotes: input.note }
  });
  await logActivity(tx, userId, releasing ? 'MAINTENANCE_RELEASED' : 'MAINTENANCE_REPORTED', input.id, input.note);
}

export const bankWebhookPayload = z.object({
  content: z.string().trim().min(4).max(240),
  amount: z.number().positive().max(1_000_000_000),
  transactionId: z.string().trim().min(2).max(120).optional()
});

export async function recordBankWebhookPayment(
  tx: Tx,
  input: z.infer<typeof bankWebhookPayload>
): Promise<{ bookingCode: string; applied: number; remaining: number; duplicate?: boolean }> {
  const match = input.content.toUpperCase().match(/ST-[A-Z0-9]{6,12}/);
  if (!match) {
    throw new Problem('Không tìm thấy mã đặt phòng (ST-...) trong nội dung chuyển khoản.', 400);
  }
  const code = match[0];
  if (input.transactionId) {
    const exists = await tx.payment.findUnique({ where: { transactionId: input.transactionId } });
    if (exists) {
      const booking = await tx.booking.findUniqueOrThrow({ where: { id: exists.bookingId } });
      return {
        bookingCode: booking.bookingCode,
        applied: 0,
        remaining: Math.max(0, booking.totalAmount - booking.paidAmount),
        duplicate: true
      };
    }
  }
  const booking = await tx.booking.findUnique({ where: { bookingCode: code } });
  if (!booking || booking.hotelId !== hotelId || booking.status === 'CANCELED') {
    throw new Problem('Không tìm thấy đơn đặt phòng hợp lệ cho giao dịch này.', 404);
  }
  const due = Math.max(0, booking.totalAmount - booking.paidAmount);
  const applied = Math.min(Math.round(input.amount), due);
  if (applied <= 0) {
    return { bookingCode: booking.bookingCode, applied: 0, remaining: 0 };
  }
  const paymentType = booking.paidAmount === 0 && booking.depositAmount > 0 && applied <= booking.depositAmount
    ? 'DEPOSIT'
    : 'FULL';
  await tx.payment.create({
    data: {
      bookingId: booking.id,
      amount: applied,
      provider: 'VIETQR_WEBHOOK',
      paymentType,
      transactionId: input.transactionId || null,
      paidAt: new Date(),
      status: 'COMPLETED',
      metadata: { method: 'Chuyển khoản ngân hàng', content: input.content }
    }
  });
  await tx.booking.update({
    where: { id: booking.id },
    data: { paidAmount: { increment: applied } }
  });
  await logActivity(
    tx,
    null,
    'WEBHOOK_PAYMENT_RECEIVED',
    booking.bookingCode,
    `Tự động ghi nhận +${applied.toLocaleString('vi-VN')}đ qua VietQR`
  );
  return {
    bookingCode: booking.bookingCode,
    applied,
    remaining: Math.max(0, due - applied)
  };
}

export type ShiftCode = 'MORNING' | 'AFTERNOON' | 'NIGHT' | 'OFFICE';

export interface ShiftDefinition {
  code: ShiftCode;
  label: string;
  time: string;
  departments: readonly string[];
  deptLabel: string;
}

export const SHIFT_DEFINITIONS: Record<ShiftCode, ShiftDefinition> = {
  MORNING: {
    code: 'MORNING',
    label: 'Ca sáng',
    time: '06:00–14:00',
    departments: ['receptionist', 'housekeeping', 'manager'],
    deptLabel: 'Lễ tân, Buồng phòng'
  },
  AFTERNOON: {
    code: 'AFTERNOON',
    label: 'Ca chiều',
    time: '14:00–22:00',
    departments: ['receptionist', 'housekeeping', 'manager'],
    deptLabel: 'Lễ tân, Buồng phòng'
  },
  NIGHT: {
    code: 'NIGHT',
    label: 'Ca đêm',
    time: '22:00–06:00',
    departments: ['receptionist', 'manager'],
    deptLabel: 'Lễ tân'
  },
  OFFICE: {
    code: 'OFFICE',
    label: 'Hành chính',
    time: '08:00–17:00',
    departments: ['manager'],
    deptLabel: 'Quản lý'
  }
};

export const DEFAULT_SHIFT_POSITION: Record<string, string> = {
  manager: 'Điều hành ca',
  receptionist: 'Quầy lễ tân',
  housekeeping: 'Tầng phòng'
};

export function generateMemberCardNumber(): string {
  let digits = '5892';
  for (let i = 0; i < 12; i++) {
    digits += String(randomInt(0, 10));
  }
  return digits;
}

export const assignShift = z.object({
  staffUserId: z.string().min(1).max(80),
  workDate: z.string().date(),
  shiftType: z.enum(['MORNING', 'AFTERNOON', 'NIGHT', 'OFFICE']),
  position: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(200).optional()
});

export async function saveShift(
  tx: Tx,
  actorId: string,
  input: z.infer<typeof assignShift>
) {
  const staff = await tx.staff.findFirst({
    where: { userId: input.staffUserId, hotelId, isActive: true },
    include: { user: { select: { name: true, role: true, isActive: true } } }
  });
  if (!staff || !staff.user.isActive) {
    throw new Problem('Nhân viên không tồn tại hoặc đã khóa. Chủ khách sạn không bắt buộc phân ca trực.', 404);
  }
  const def = SHIFT_DEFINITIONS[input.shiftType];
  if (!def.departments.includes(staff.staffRole)) {
    throw new Problem(`${def.label} (${def.time}) chỉ áp dụng cho bộ phận: ${def.deptLabel}.`, 400);
  }
  const position = input.position || DEFAULT_SHIFT_POSITION[staff.staffRole] || 'Trực ca';
  const saved = await tx.shiftAssignment.upsert({
    where: {
      staffId_workDate_shiftType: {
        staffId: staff.id,
        workDate: input.workDate,
        shiftType: input.shiftType
      }
    },
    update: { position, notes: input.notes || null, createdBy: actorId },
    create: {
      hotelId,
      staffId: staff.id,
      workDate: input.workDate,
      shiftType: input.shiftType,
      position,
      notes: input.notes || null,
      createdBy: actorId
    }
  });
  await logActivity(
    tx,
    actorId,
    'SHIFT_ASSIGNED',
    `${staff.user.name} · ${input.workDate}`,
    `${def.label} (${def.time}) · ${position}`
  );
  return saved;
}
