// Read-only current-year archive for the public dashboard.
// Existing 2026 endpoints/models remain pinned to their original historical evidence.
const RAW='https://raw.githubusercontent.com/sfu78074-arch/shuangfu/main/data/';
const HEADERS={'cache-control':'no-store'};
const localYear=()=>Number(new Date(Date.now()+8*3600000).toISOString().slice(0,4));
const issue=(year,period)=>String(year*1000+period);
const dateLocal=at=>new Date(at+8*3600000).toISOString().slice(0,10);
const totalDays=year=>(Date.UTC(year+1,0,1)-Date.UTC(year,0,1))/86400000;
async function get(name){
 const r=await fetch(RAW+name,{headers:{Accept:'application/json','Cache-Control':'no-cache'},cf:{cacheTtl:0,cacheEverything:false}});
 if(!r.ok) throw new Error('archive HTTP '+r.status);
 return r.json();
}
function verifiedDraws(archive,year){
 if(archive?.schema!==1||archive.year!==year||!Array.isArray(archive.draws)||!archive.draws.length||archive.count!==archive.draws.length)throw new Error('档案格式异常');
 const draws=archive.draws.map((d,i)=>{
   if(d.year!==year||d.period!==i+1||d.expect!==issue(year,i+1)||d.period>totalDays(year)||!Array.isArray(d.regular)||d.regular.length!==6)throw new Error('档案期号不连续');
   const nums=[...d.regular,d.special],at=Date.parse(d.openTime);
   if(nums.some(n=>!Number.isInteger(n)||n<1||n>49)||new Set(nums).size!==7||!Number.isFinite(at)||dateLocal(at)!==new Date(Date.UTC(year,0,d.period)).toISOString().slice(0,10))throw new Error('档案号码或日期异常');
   return {expect:d.expect,openTime:d.openTime,regular:d.regular,special:d.special,specialZodiac:d.specialZodiac||null};
 });
 if(archive.latestExpect!==draws.at(-1).expect||!Number.isFinite(Date.parse(archive.checkedAt)))throw new Error('档案最新期号或核对时间异常');
 return draws;
}
export async function onRequestGet(){
 const year=localYear();
 try{
   const file='draw-archive-'+year+'.json';
   const archive=await get(file),draws=verifiedDraws(archive,year);
   const latest=draws.at(-1),count=draws.length;
   let ledgerStatus='unavailable',ledgerLatest=null;
   try{
     const ledger=await get(year===2026?'server-ledger.json':'server-ledger-'+year+'.json');
     if(ledger?.schema!==1||ledger.year!==year||!Array.isArray(ledger.entries)||!Array.isArray(ledger.draws)||ledger.latest!==ledger.draws.length)throw new Error('ledger mismatch');
     ledgerStatus=ledger.status||'unavailable';ledgerLatest=issue(year,ledger.latest);
   }catch(_){}
   return Response.json({year,source:'github-draw-archive',checkedAt:archive.checkedAt,latest,latestExpect:latest.expect,count,
    nextExpect:count<totalDays(year)?issue(year,count+1):null,ledgerStatus,ledgerLatest,draws:draws.slice(-30).reverse()},{headers:HEADERS});
 }catch(_){return Response.json({year,error:'本年度已验证档案暂不可读取，请稍后重试。旧年度数据没有被覆盖。'},{status:503,headers:HEADERS});}
}
