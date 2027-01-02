'use strict';
// Cross-year archival only. The old locked model and its 2026 evidence are never modified.
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const L = require('../audit-ledger.js');
const HISTORY = 'https://history.macaumarksix.com/history/macaujc2/y/';
const LATEST = 'https://macaumarksix.com/api/macaujc2.com';
const ZODIAC = new Set([...('鼠牛虎兔龙龍蛇马馬羊猴鸡雞狗猪豬')]);
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const dateLocal = at => new Date(at + 8 * 3600000).toISOString().slice(0, 10);
const days = year => (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000;
const issue = (year, period) => String(year * 1000 + period);
const split = x => (Array.isArray(x) ? x : String(x ?? '').split(',')).map(s => String(s).trim()).filter(Boolean);
function list(payload) {
  const a = Array.isArray(payload) ? payload : payload?.data;
  if (!Array.isArray(a)) throw new Error('开奖接口格式异常');
  return a;
}
function core(row) {
  return [row.expect, row.openTime, row.regular, row.special, row.zodiac, row.wave];
}
function normalize(payload, year) {
  const map = new Map();
  for (const raw of list(payload)) {
    const expect = String(raw.expect ?? '');
    if (!/^20\d{5}$/.test(expect)) throw new Error('无效期号：' + expect);
    if (Number(expect.slice(0, 4)) !== year) continue;
    const period = Number(expect.slice(4));
    const nums = split(raw.openCode).map(Number);
    const zodiac = split(raw.zodiac), wave = split(raw.wave);
    const at = L.openTime(raw.openTime);
    const expectedDate = new Date(Date.UTC(year, 0, period)).toISOString().slice(0, 10);
    if (period < 1 || period > days(year) || nums.length !== 7 || new Set(nums).size !== 7 ||
        nums.some(n => !Number.isInteger(n) || n < 1 || n > 49) ||
        zodiac.length !== 7 || zodiac.some(z => !ZODIAC.has(z)) ||
        (wave.length !== 0 && wave.length !== 7) || !Number.isFinite(at) ||
        dateLocal(at) !== expectedDate) throw new Error('开奖数据或日期异常：' + expect);
    const row = {schema:1, year, expect, period, openTime:new Date(at).toISOString(),
      openTimeLocal:String(raw.openTime), regular:nums.slice(0,6), special:nums[6],
      regularZodiac:zodiac.slice(0,6), specialZodiac:zodiac[6], zodiac, wave:wave.length ? wave : null};
    if (map.has(expect) && JSON.stringify(core(map.get(expect))) !== JSON.stringify(core(row))) {
      throw new Error('同期开奖冲突：' + expect);
    }
    map.set(expect, row);
  }
  return [...map.values()].sort((a,b) => a.period-b.period);
}
function confirm(history, latest, year, now) {
  if (!history.length || !latest.length) throw new Error('历史或最新开奖为空：' + year);
  if (history.some((d,i) => d.year !== year || d.period !== i+1)) throw new Error('年度历史存在缺期');
  if (JSON.stringify(core(history.at(-1))) !== JSON.stringify(core(latest.at(-1)))) {
    throw new Error('历史与最新开奖未同步：' + history.at(-1).expect + ' / ' + latest.at(-1).expect);
  }
  if (history.some(d => Date.parse(d.openTime) > now)) throw new Error('接口时间晚于当前时间');
  // A delay of at most one local calendar day is possible before the evening draw.
  const today = dateLocal(now), yesterday = dateLocal(now - 86400000);
  if (![today,yesterday].includes(dateLocal(Date.parse(history.at(-1).openTime)))) throw new Error('最新开奖超过一天未更新');
  for (const d of latest) {
    if (!history[d.period-1] || JSON.stringify(core(history[d.period-1])) !== JSON.stringify(core(d))) {
      throw new Error('历史与最新接口的重叠数据冲突：' + d.expect);
    }
  }
}
function merge(old, incoming, year, nowISO) {
  if (!old || old.schema !== 1 || old.year !== year || !Array.isArray(old.draws)) throw new Error('存档年份或格式异常，拒绝覆盖');
  for (const [index,d] of old.draws.entries()) {
    const cur = incoming[index];
    if (!cur || d.period !== index+1 || JSON.stringify(core(d)) !== JSON.stringify(core(cur))) {
      throw new Error('历史开奖记录变化或缺失，拒绝覆盖：' + d.expect);
    }
  }
  return [...old.draws, ...incoming.slice(old.draws.length).map(d => ({...d, archivedAt:nowISO}))];
}
function writeJSON(file,value) {
  const content = JSON.stringify(value,null,2)+'\n';
  if (fs.existsSync(file) && fs.readFileSync(file,'utf8') === content) return false;
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp,content);
  fs.renameSync(tmp,file);
  return true;
}
function writeText(file,content) {
  if (fs.existsSync(file) && fs.readFileSync(file,'utf8') === content) return false;
  const tmp = file + '.tmp'; fs.writeFileSync(tmp,content); fs.renameSync(tmp,file); return true;
}
function read(file, fallback) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : fallback;
}
function persist(mode, history, year, now, root='data') {
  fs.mkdirSync(root,{recursive:true});
  const nowISO = new Date(now).toISOString();
  if (mode === 'draws') {
    const file=path.join(root,'draw-archive-'+year+'.json');
    const old=read(file,{schema:1,year,draws:[]});
    const draws=merge(old,history,year,nowISO), added=draws.length-old.draws.length;
    const output={schema:1,year,source:'macaujc.com',sourceHistory:HISTORY+year,sourceLatest:LATEST,
      createdAt:old.createdAt||nowISO,checkedAt:added?nowISO:old.checkedAt||nowISO,
      latestExpect:draws.at(-1).expect,count:draws.length,
      sha256:hash(draws.map(d=>[d.expect,...d.regular,d.special,d.specialZodiac])),draws};
    writeJSON(file,output);
    const lines=draws.map(d=>JSON.stringify({schema:1,year,expect:d.expect,period:d.period,
      openTime:d.openTime,regular:d.regular,special:d.special,regularZodiac:d.regularZodiac,
      specialZodiac:d.specialZodiac,zodiac:d.zodiac,wave:d.wave})).join('\n')+'\n';
    writeText(path.join(root,'zodiac-learning-'+year+'.jsonl'),lines);
    return {status:'draws-archived',year,latest:output.latestExpect,added,count:draws.length};
  }
  if (mode !== 'predictions') throw new Error('mode must be draws or predictions');
  const file=path.join(root,'server-ledger-'+year+'.json');
  const old=read(file,{schema:1,year,entries:[],draws:[]});
  if (!Array.isArray(old.entries) || old.entries.length) {
    throw new Error('新年度已有模型预测记录：请先完成模型专用迁移，拒绝覆盖');
  }
  // The legacy S4.5/S4.6 models use a 2026-specific period sequence and zodiac mapping.
  // Keep collecting verified draws, but never pass old-year or retrospectively generated
  // predictions off as an advance forecast. A separately validated model is required.
  if (old.schema!==1 || old.year!==year || !Array.isArray(old.draws)) throw new Error('预测账本格式或年度异常');
  const comparable=old.draws;
  const draws=history.map(d=>({period:d.period,regular:d.regular,special:d.special,openTime:d.openTime}));
  for (const [i,d] of comparable.entries()) {
    if (!draws[i] || JSON.stringify(d)!==JSON.stringify(draws[i])) throw new Error('历史开奖变化，拒绝覆盖预测账本');
  }
  const added=draws.length-comparable.length, latest=draws.at(-1).period;
  const output={schema:1,year,checkedAt:added?nowISO:old.checkedAt||nowISO,latest,
    status:latest===days(year)?'year-complete':'year-model-not-validated',
    modelStatus:'paused: legacy S4.5/S4.6 need cross-year validation; no advance predictions created',
    target:latest<days(year)?latest+1:null,startedAt:old.startedAt||null,entries:old.entries,draws};
  writeJSON(file,output);
  return {status:output.status,year,latest:issue(year,latest),added,entries:0};
}
async function json(url) {
  const r=await fetch(url,{headers:{Accept:'application/json','Cache-Control':'no-cache'},signal:AbortSignal.timeout(25000)});
  if(!r.ok) throw new Error('开奖接口读取失败 HTTP '+r.status+'：'+url);
  return r.json();
}
async function run(mode, now=Date.now(), fetchJSON=json, root='data') {
  const year=Number(dateLocal(now).slice(0,4));
  // 2026 ledger and research are frozen as archival evidence.
  if (year<=2026) throw new Error('此迁移工具只用于2027年及之后');
  const l=await fetchJSON(LATEST);
  const latest=normalize(l,year);
  if (!latest.length) {
    const previous=normalize(l,year-1);
    if (dateLocal(now)===year+'-01-01' && previous.at(-1)?.period===days(year-1)) {
      return {status:'awaiting-first-draw',year,latest:previous.at(-1).expect};
    }
    throw new Error('最新接口没有当前年度开奖：'+year);
  }
  const history=normalize(await fetchJSON(HISTORY+year),year);
  confirm(history,latest,year,now);
  return persist(mode,history,year,now,root);
}
async function main(){
  if(process.env.GITHUB_ACTIONS!=='true') throw new Error('正式存档仅允许 GitHub Actions');
  const mode=process.argv[2];
  if(!['draws','predictions'].includes(mode)) throw new Error('mode must be draws or predictions');
  let last;
  for(let attempt=1;attempt<=3;attempt++){
    try {const out=await run(mode);console.log(JSON.stringify(out));return;}
    catch(e){last=e;console.error('第'+attempt+'次读取失败：'+e.message);if(attempt<3)await new Promise(r=>setTimeout(r,8000));}
  }
  throw last;
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={normalize,confirm,merge,persist,run,days};
