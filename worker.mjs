import {generateBatch,buildRuns} from '../server/generation.mjs';
import {accessConfigured,browserOwner,unlockBrowser} from './access.mjs';
import {assets} from './assets.generated.mjs';
const BASE='https://api.dify.ai/v1';
const uuid=()=>crypto.randomUUID();
const encoder=new TextEncoder();
const hash=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
const ratios=['1:1','3:4','4:3','2:3','3:2','16:9','9:16'];
const scenes=['两种都要','纯商品展示场景','人机交互场景'];
const security={'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Cache-Control':'no-store'};
const json=(value,status=200)=>Response.json(value,{status,headers:security});
const fail=(status,message)=>{throw Object.assign(new Error(message),{status,public:true});};
function safeError(value){
 const s=String(value||'');
 if(/429|RESOURCE_EXHAUSTED|配额|额度|过于频繁/i.test(s))return '生成模型暂时繁忙或额度受限，请稍后再试。';
 if(/中断|timeout|terminated|fetch failed|network|socket|abort/i.test(s))return '连接暂时中断，请点击恢复生成结果，不必重复提交。';
 if(/没有收到新的|没有生成可用/.test(s))return '未收到新的生成图片，请恢复结果或重试。';
 if(/暂未找到|尚无图片|等待超过/.test(s))return '云端结果尚未就绪，请稍后恢复结果。';
 return '生成服务暂时未完成任务，请稍后恢复结果或重试。';
}
const nodeTitles = new Map([
 ['start','正在读取商品和生成参数'],['llm','正在构思场景与生成提示'],
 ['tool','正在调用图片生成工具'],['http-request','正在等待外部生成服务'],
 ['answer','正在整理图片结果'],['end','正在汇总创作结果'],['code','正在处理生成参数'],
 ['template-transform','正在组织场景描述'],['if-else','正在选择生成分支'],
 ['iteration','正在处理这一组画面'],['loop','正在处理这一组画面']
]);
const nodeTitle=data=>nodeTitles.get(data.node_type)||'正在处理创作步骤';
function imageType(b){if(b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71)return 'png';if(b[0]===255&&b[1]===216&&b[2]===255)return 'jpg';if(b[0]===82&&b[1]===73&&b[2]===70&&b[3]===70&&b[8]===87&&b[9]===69&&b[10]===66&&b[11]===80)return 'webp';return null;}
const mime=ext=>ext==='jpg'?'image/jpeg':`image/${ext}`;
const publicJob=j=>({id:j.id,threadId:j.threadId,prompt:j.prompt,ratio:j.ratio,scene:j.scene,count:j.count,status:j.status,stage:j.stage,steps:j.steps,createdAt:j.createdAt,attemptStartedAt:j.attemptStartedAt,completedAt:j.completedAt,sourceUrl:j.sourceUrl,uploadBytes:j.uploadBytes,error:j.error,warning:j.warning,answer:'',runs:j.runs?.map(r=>({id:r.id,index:r.index,status:r.status,scene:r.scene})),images:j.images.map(({file,hash,runId,...i})=>i)});
async function dify(env,path,options={}){
 const r=await fetch(BASE+path,{...options,redirect:'error',headers:{...options.headers,Authorization:`Bearer ${env.DIFY_API_KEY}`},signal:options.signal||AbortSignal.timeout(60000)});
 if(!r.ok)throw Error(r.status===429?'429':`Dify 请求失败 ${r.status}`);
 return r;
}
async function downloadImage(raw){
 let url=new URL(raw);let response;
 for(let redirects=0;redirects<4;redirects++){
  // This Chatflow returns signed image URLs on Dify's upload host only.
  if(url.protocol!=='https:'||url.hostname!=='upload.dify.ai'||url.username||url.password||(url.port&&url.port!=='443'))throw Error('不支持的图片来源');
  response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(60000)});
  if(response.status>=300&&response.status<400){url=new URL(response.headers.get('location'),url);continue;}
  break;
 }
 if(!response?.ok||Number(response.headers.get('content-length')||0)>25000000)throw Error('图片下载失败');
 const reader=response.body.getReader(),chunks=[];let size=0;
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>25000000){await reader.cancel();throw Error('图片过大');}chunks.push(value);}
 const buffer=new Uint8Array(size);let offset=0;for(const c of chunks){buffer.set(c,offset);offset+=c.length;}
 const extension=imageType(buffer);if(!extension)throw Error('不是有效图片');return {buffer,extension};
}
async function owned(env,id,owner){const row=await env.DB.prepare('SELECT * FROM jobs WHERE id=? AND owner=?').bind(id,owner).first();if(!row)fail(404,'找不到任务');return row;}
function limits(env){const n=(v,f)=>Number.isInteger(Number(v))&&Number(v)>0?Math.min(Number(v),1000):f;return {user:n(env.USER_DAILY_LIMIT,8),global:n(env.GLOBAL_DAILY_LIMIT,40)};}
async function streamJob(env,id,owner,ctx){
 const {readable,writable}=new TransformStream();const writer=writable.getWriter();let disconnected=false;
 const send=async job=>{if(disconnected)return;try{await writer.write(encoder.encode(`data: ${JSON.stringify(publicJob(job))}\n\n`));}catch{disconnected=true;}};
 const task=(async()=>{
  const lease=uuid();let row=await owned(env,id,owner);await send(JSON.parse(row.document));
  while(row.status==='running'&&!disconnected){
   const now=Date.now();const claimed=await env.DB.prepare('UPDATE jobs SET lease=?,lease_until=? WHERE id=? AND owner=? AND status=? AND lease_until<? RETURNING id').bind(lease,now+45000,id,owner,'running',now).first();
   if(claimed){
    row=await owned(env,id,owner);const job=JSON.parse(row.document);let chain=Promise.resolve();let lastSave=0;
    const persist=()=>{const document=JSON.stringify(job),status=job.status;chain=chain.then(()=>env.DB.prepare('UPDATE jobs SET document=?,status=?,updated=?,lease_until=? WHERE id=? AND lease=?').bind(document,status,Date.now(),Date.now()+45000,id,lease).run());return chain;};
    const publish=()=>{void send(job);if(Date.now()-lastSave>500||job.status!=='running'||job.runs?.some(r=>r.query&&!r.workflowRunId)){lastSave=Date.now();return persist();}return chain;};
    const step=(job,title,state='running',stepId=title)=>{const prev=job.steps.find(s=>s.id===stepId);if(prev)Object.assign(prev,{title,state});else job.steps.push({id:stepId,title,state,time:Date.now()});if(state==='running')job.stage=title;return publish();};
    const timer=setInterval(()=>{void persist();if(!disconnected)void writer.write(encoder.encode(': heartbeat\n\n')).catch(()=>{disconnected=true;});},10000);
    try{await generateBatch(job,{publish,step,hash,dify:(p,o)=>dify(env,p,o),downloadImage,safeError,nodeTitle,
     readSource:async file=>new Uint8Array(await(await env.BUCKET.get(`images/${file}`)).arrayBuffer()),
     saveFile:(file,bytes)=>env.BUCKET.put(`images/${file}`,bytes,{httpMetadata:{contentType:mime(file.split('.').at(-1))}})
    },job.mode||'generate');await persist();await send(job);}
    catch{job.status='error';job.error='连接暂时中断，请恢复生成结果。';await persist();await send(job);}
    finally{clearInterval(timer);await chain;await env.DB.prepare('UPDATE jobs SET lease_until=0 WHERE id=? AND lease=?').bind(id,lease).run();}
    break;
   }
   await new Promise(r=>setTimeout(r,3000));row=await owned(env,id,owner);await send(JSON.parse(row.document));
  }
 })().catch(()=>{}).finally(()=>writer.close().catch(()=>{}));
 // The open SSE response keeps execution alive; waitUntil provides only a short disconnect grace period.
 ctx.waitUntil(task);
 return new Response(readable,{headers:{...security,'Content-Type':'text/event-stream','Cache-Control':'no-cache','X-Accel-Buffering':'no'}});
}
async function route(request,env,ctx){
 const url=new URL(request.url),p=url.pathname;
 if(!p.startsWith('/api/')){
  if(__FRAME_PAGES__)return env.ASSETS.fetch(request);
  const file=assets[p==='/'?'/index.html':p];if(!file)return new Response('Not found',{status:404});
  return new Response(Uint8Array.from(atob(file.body),c=>c.charCodeAt(0)),{headers:{...security,'Content-Type':file.type,'Cache-Control':p.startsWith('/assets/')?'public,max-age=31536000,immutable':'public,max-age=300','Content-Security-Policy':"default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"}});
 }
 const origin=request.headers.get('origin');
 if((origin&&origin!==url.origin)||request.headers.get('sec-fetch-site')==='cross-site')fail(403,'不允许跨站请求');
 if(!['GET','HEAD'].includes(request.method)&&request.headers.get('X-Studio-Request')!=='1')fail(403,'请求来源无效');
 const quota=limits(env);
 if(__FRAME_PAGES__&&p==='/api/access'&&request.method==='POST'){
  if(origin!==url.origin)fail(403,'请求来源无效');
  const result=await unlockBrowser(request,env);
  if(!result.cookie)fail(result.status,result.error);
  return Response.json({authenticated:true},{headers:{...security,'Set-Cookie':result.cookie}});
 }
 let owner;
 if(__FRAME_PAGES__)owner=await browserOwner(request,env);
 else {
  // Sites dispatch validates its identity header before forwarding the request.
  const identity=request.headers.get('oai-authenticated-user-id');
  owner=identity?await hash(encoder.encode(identity)):null;
 }
 const configured=!!(env.DIFY_API_KEY&&env.DB&&env.BUCKET&&(!__FRAME_PAGES__||accessConfigured(env)));
 if(p==='/api/health')return json({ready:configured,hosted:true,authenticated:!!owner,dailyLimit:quota.user,authMode:__FRAME_PAGES__?'access-code':'chatgpt'});
 if(p==='/api/jobs'&&request.method==='GET'){
  if(!owner||!env.DB)return json([]);
  const result=await env.DB.prepare('SELECT document FROM jobs WHERE owner=? ORDER BY created DESC LIMIT 100').bind(owner).all();
  return json(result.results.reverse().map(r=>publicJob(JSON.parse(r.document))));
 }
 if(!owner)fail(401,__FRAME_PAGES__?'请先输入访问码，再开始生成。':'请先使用 ChatGPT 登录，再开始生成。');
 if(!configured)fail(503,'工作室尚未配置生成服务，请稍后再试。');
 if(p==='/api/generate'&&request.method==='POST'){
  if(Number(request.headers.get('content-length')||0)>3100000)fail(413,'上传图片不能超过 3 MB');
  if(!request.body)fail(400,'请上传商品图');
  let received=0;
  const body=request.body.pipeThrough(new TransformStream({transform(chunk,controller){
   received+=chunk.byteLength;
   if(received>3100000)throw Error('upload limit');
   controller.enqueue(chunk);
  }}));
  let form;
  try{form=await new Response(body,{headers:{'Content-Type':request.headers.get('Content-Type')||''}}).formData();}
  catch{fail(received>3100000?413:400,received>3100000?'上传图片不能超过 3 MB':'无法读取上传的商品图');}
  const file=form.get('image');
  if(!(file instanceof File)||file.size>3000000||file.size===0)fail(400,'请上传 3 MB 以内的商品图');
  const bytes=new Uint8Array(await file.arrayBuffer()),extension=imageType(bytes);if(!extension)fail(400,'请选择 JPG、PNG 或 WebP 图片');
  const ratio=form.get('ratio'),scene=form.get('scene'),count=Number(form.get('count')),prompt=String(form.get('prompt')||''),threadId=form.get('threadId');
  if(!ratios.includes(ratio)||!scenes.includes(scene)||!Number.isInteger(count)||count<1||count>4||prompt.length>2000||!/^[-a-f0-9]{36}$/.test(threadId||''))fail(400,'生成参数无效');
  const id=uuid(),now=Date.now(),day=new Date().toISOString().slice(0,10),sourceFile=`${id}-source.${extension}`;
  const prev=await env.DB.prepare('SELECT document FROM jobs WHERE owner=? AND status=? ORDER BY created DESC LIMIT 100').bind(owner,'done').all();
  const previous=prev.results.map(r=>JSON.parse(r.document)).find(j=>j.threadId===threadId);
  const job={id,owner,threadId,sourceFile,sourceHash:await hash(bytes),previousPrompt:previous?.prompt||'',sourceUrl:`/api/jobs/${id}/source`,ratio,scene,count,prompt,status:'running',stage:'正在准备创作',steps:[],images:[],answer:'',createdAt:now,uploadBytes:file.size,mode:'generate'};
  await env.BUCKET.put(`images/${sourceFile}`,bytes,{httpMetadata:{contentType:mime(extension)}});
  const inserted=await env.DB.prepare(`INSERT INTO jobs(id,owner,status,day,units,created,updated,document) SELECT ?,?,?,?,?,?,?,? WHERE
   NOT EXISTS(SELECT 1 FROM jobs WHERE owner=? AND status='running' AND updated>?) AND
   (SELECT COALESCE(SUM(units),0) FROM jobs WHERE owner=? AND day=?)+?<=? AND
   (SELECT COALESCE(SUM(units),0) FROM jobs WHERE day=?)+?<=? RETURNING id`)
   .bind(id,owner,'running',day,count,now,now,JSON.stringify(job),owner,now-1200000,owner,day,count,quota.user,day,count,quota.global).first();
  if(!inserted){await env.BUCKET.delete(`images/${sourceFile}`);fail(429,'已有创作正在进行，或今日生成额度已用完。请完成当前任务或明天再来。');}
  return json(publicJob(job),202);
 }
 const match=p.match(/^\/api\/jobs\/([-a-f0-9]{36})\/(events|source|images\/([-a-f0-9]{36})|resume|retry-missing)$/);
 if(!match)fail(404,'接口不存在');
 const [,id,action,imageId]=match,row=await owned(env,id,owner),job=JSON.parse(row.document);
 if(action==='events'&&request.method==='GET')return streamJob(env,id,owner,ctx);
 if((action==='source'||imageId)&&request.method==='GET'){
  const image=imageId?job.images.find(i=>i.id===imageId):null;if(imageId&&!image)fail(404,'找不到图片');
  const object=await env.BUCKET.get(`images/${image?.file||job.sourceFile}`);if(!object)fail(404,'找不到图片');
  const headers={...security,'Content-Type':object.httpMetadata.contentType};if(image&&url.searchParams.get('download')==='1')headers['Content-Disposition']=`attachment; filename="FRAME-${job.ratio.replace(':','x')}-${image.index+1}.${image.extension}"`;
  return new Response(object.body,{headers});
 }
 if(['resume','retry-missing'].includes(action)&&request.method==='POST'){
  if((job.status==='running'&&row.lease_until>Date.now())||job.images.length>=job.count)fail(409,'此任务正在生成或已经完成');
  const missing=job.count-job.images.length;
  if(action==='retry-missing'){
   const existing=new Set(job.images.map(i=>i.index));job.runs=(job.runs?.length?job.runs:buildRuns(job)).map(r=>existing.has(r.index)?{...r,status:'done'}:{id:uuid(),index:r.index,scene:r.scene,status:'pending',answer:''});
   for(const image of job.images)image.runId=job.runs.find(r=>r.index===image.index)?.id;
  }
  job.mode=action==='resume'?'resume':'generate';job.status='running';delete job.error;delete job.completedAt;
  const now=Date.now(),day=new Date().toISOString().slice(0,10);
  // Retry reservations are counted on their original UTC day. Cross-day retries use a new job instead.
  if(action==='retry-missing'&&row.day!==day)fail(409,'这次创作来自之前的日期，请沿用参数开始一组新创作。');
  const extra=action==='retry-missing'?missing:0;
  const changed=await env.DB.prepare(`UPDATE jobs SET document=?,status='running',updated=?,lease_until=0,units=units+? WHERE id=? AND lease_until<=? AND
   NOT EXISTS(SELECT 1 FROM jobs WHERE owner=? AND id<>? AND status='running' AND updated>?) AND
   (SELECT COALESCE(SUM(units),0) FROM jobs WHERE owner=? AND day=?)+?<=? AND
   (SELECT COALESCE(SUM(units),0) FROM jobs WHERE day=?)+?<=? RETURNING id`)
   .bind(JSON.stringify(job),now,extra,id,now,owner,id,now-1200000,owner,day,extra,quota.user,day,extra,quota.global).first();
  if(!changed)fail(429,'任务正在运行或今日额度已用完，请稍后再试。');return json(publicJob(job));
 }
 fail(405,'请求方法不支持');
}
export default {async fetch(request,env,ctx){try{return await route(request,env,ctx);}catch(e){return json({error:e.public?e.message:'工作室暂时无法处理请求，请稍后重试。'},e.status||500);}}};
