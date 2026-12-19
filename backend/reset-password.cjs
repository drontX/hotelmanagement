// Local operator tool. Never accept this command through an HTTP endpoint.
const { PrismaClient } = require('@prisma/client');
const { randomBytes } = require('node:crypto');
const bcrypt = require('bcryptjs');
const path = require('node:path');
const db = new PrismaClient({datasourceUrl:'file:'+path.join(__dirname,'prisma','hotel.db').replaceAll('\\','/')});
async function reset(){
  const email=process.argv[2]?.trim().toLowerCase();
  if(!email) throw Error('Cần email của tài khoản.');
  const account=await db.user.findUnique({where:{email}});
  if(!account?.isActive) throw Error('Không tìm thấy tài khoản hoạt động.');
  const temporary=randomBytes(18).toString('base64url');
  const password=await bcrypt.hash(temporary,12);
  await db.$transaction([
    db.user.update({where:{id:account.id},data:{password}}),
    db.webSession.deleteMany({where:{userId:account.id}})
  ]);
  console.log('Mật khẩu mới của '+email+': '+temporary);
}
reset().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>db.$disconnect());
