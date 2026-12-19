import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './api';
import { db,initialize,seedDemoAccounts } from './hotel';

function detectLanUrls(port:number){
  const list=Object.entries(os.networkInterfaces()).flatMap(([name,addrs])=>
    (addrs||[]).filter(a=>a.family==='IPv4'&&!a.internal).map(a=>({name,address:a.address,url:`http://${a.address}:${port}`}))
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

async function main(){
  await initialize();
  if(process.env.DATABASE_URL?.startsWith('file:')) await seedDemoAccounts();
  const port=Number(process.env.BACKEND_PORT || 4000);
  const host=process.env.HOTEL_HOST||'0.0.0.0';
  const url='http://127.0.0.1:'+port;
  const lan=detectLanUrls(port);
  const key=await db.user.count({where:{role:'owner'}})?'':randomBytes(32).toString('hex');
  const server=createApp(key).listen(port,host,()=>{
    console.log('Stellarys '+url);
    if(lan[0]) console.log('Wi-Fi LAN ('+lan[0].name+'): '+lan[0].url);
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
