import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './api';
import { db,initialize } from './hotel';

async function main(){
  await initialize();
  const port=Number(process.env.BACKEND_PORT || 4000);
  const host=process.env.HOTEL_HOST||'127.0.0.1';
  const url='http://127.0.0.1:'+port;
  const key=await db.user.count({where:{role:'owner'}})?'':randomBytes(32).toString('hex');
  const server=createApp(key).listen(port,host,()=>{
    console.log('Stellarys '+url);
    if(key){
      const setup=path.resolve(__dirname,'../.owner-setup.html');
      fs.writeFileSync(setup,`<!doctype html><meta charset="utf-8"><title>Stellarys</title><a href="${url}/#thiet-lap/${key}">Tạo tài khoản chủ khách sạn Stellarys</a>`,{mode:0o600});
      console.log('Mở tệp riêng để tạo tài khoản chủ khách sạn: '+setup);
    }
  });
  server.once('error',(error:NodeJS.ErrnoException)=>{
    console.error(error.code==='EADDRINUSE'
      ? 'Cổng '+port+' đang được sử dụng. Kiểm tra '+url+' trước khi khởi động lại.'
      : error.message);
    process.exitCode=1;
    void db.$disconnect();
  });
  for(const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>server.close(()=>void db.$disconnect()));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
