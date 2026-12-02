import express from 'express';
import multer from 'multer';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, writeFile, readFile, readdir, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { dify, safeError } from './dify.mjs';
import { downloadImage,imageType } from './images.mjs';
import { getApiKey } from './secret.mjs';
import {generateBatch,buildRuns} from './generation.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const data = path.join(root, '.data');
await mkdir(path.join(data, 'jobs'), {recursive:true});
await mkdir(path.join(data, 'images'), {recursive:true});
getApiKey();
const jobs = new Map(); const clients = new Map();
for (const file of await readdir(path.join(data, 'jobs'))) {
  if (!file.endsWith('.json')) continue;
  try { const job = JSON.parse(await readFile(path.join(data, 'jobs', file), 'utf8')); if (job.status === 'running') { job.status = 'error'; job.error = '服务重启中断了连接，可恢复云端结果或重试。'; } jobs.set(job.id, job); } catch {}
}
const app = express(); app.disable('x-powered-by');
const port = Number(process.env.PORT || 3000);
app.use((req,res,next) => {
  const host = req.headers.host || '';
  if (![ `localhost:${port}`, `127.0.0.1:${port}` ].includes(host)) return res.status(403).json({error:'仅允许本机访问'});
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  let pathname; try { pathname = decodeURIComponent(req.path); } catch { return res.sendStatus(400); }
  if (/(?:^|\/)(?:\.secrets|\.data|\.git|server|scripts)(?:\/|$)|\.env|\.(?:key|enc)(?:$|\?)/i.test(pathname)) return res.sendStatus(404);
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    const origin = req.headers.origin;
    if ((origin && origin !== `http://${host}`) || req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).json({error:'不允许跨站请求'});
    if (req.method !== 'GET' && req.headers['x-studio-request'] !== '1') return res.status(403).json({error:'请求来源无效'});
    const cookie = req.headers.cookie?.match(/(?:^|; )frame_session=([a-f0-9-]{36})(?:;|$)/)?.[1];
    req.owner = cookie || randomUUID();
    if (!cookie) res.setHeader('Set-Cookie', `frame_session=${req.owner}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`);
  }
  next();
});
const cleanAnswer = text => safeErrorText(text).replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
const safeErrorText = text => String(text || '').replaceAll(getApiKey(), '[redacted]').replace(/app-[A-Za-z0-9_-]{12,}/g, '[redacted]');
const publicJob = j => { const { owner, sourceFile, sourceHash, previousPrompt, ...value } = j; return {...value, error:j.error?safeError(j.error):undefined, answer:cleanAnswer(j.answer),steps:j.steps.map(s=>({...s,title:safeError(s.title)})),runs:j.runs?.map(({answer,nodeError,query,...r})=>({...r,error:r.error?safeError(r.error):undefined}))}; };
const pendingSaves=new Map();
let persistence=Promise.resolve();
function persist(job){
  const value=JSON.stringify(job);
  persistence=persistence.then(async()=>{const file=path.join(data,'jobs',`${job.id}.json`);await writeFile(`${file}.tmp`,value,{mode:0o600});await rename(`${file}.tmp`,file);}).catch(()=>console.error('Could not persist job'));
}
function publish(job) {
  if(job.status!=='running'){clearTimeout(pendingSaves.get(job.id));pendingSaves.delete(job.id);persist(job);}
  else if(!pendingSaves.has(job.id))pendingSaves.set(job.id,setTimeout(()=>{pendingSaves.delete(job.id);persist(job);},250));
  for(const response of clients.get(job.id)||[])response.write(`data: ${JSON.stringify(publicJob(job))}\n\n`);
}
function step(job, title, state = 'running', id = title) {
  const previous = job.steps.find(s => s.id === id);
  if (previous) Object.assign(previous, { title, state });
  else job.steps.push({id,title,state,time:Date.now()});
  if (state === 'running') job.stage = title;
  publish(job);
}
app.get('/api/health', (_req,res) => res.json({ready:true,hosted:false,authenticated:true}));
app.get('/api/jobs', (req,res) => res.json([...jobs.values()].filter(j=>j.owner===req.owner).sort((a,b)=>a.createdAt-b.createdAt).map(publicJob)));
function owned(req,res,next) { const job=jobs.get(req.params.id); if (!job || job.owner!==req.owner) return res.status(404).json({error:'找不到任务'}); req.job=job; next(); }
app.get('/api/jobs/:id/events', owned, (req,res)=>{
  res.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});res.flushHeaders();
  if (!clients.has(req.job.id)) clients.set(req.job.id, new Set()); clients.get(req.job.id).add(res);
  res.write(`data: ${JSON.stringify(publicJob(req.job))}\n\n`);
  const heartbeat=setInterval(()=>res.write(': keep-alive\n\n'),15000);
  req.on('close',()=>{clearInterval(heartbeat);clients.get(req.job.id)?.delete(res);});
});
app.get('/api/jobs/:id/source', owned, (req,res)=>res.sendFile(path.join(data,'images',req.job.sourceFile),{dotfiles:'allow'}));
app.get('/api/jobs/:id/images/:image', owned, (req,res)=>{
  const image=req.job.images.find(i=>i.id===req.params.image);
  if(!image) return res.sendStatus(404);
  const file=path.join(data,'images',image.file);
  if(req.query.download==='1') res.download(file,`FRAME-${req.job.ratio.replace(':','x')}-${image.index+1}.${image.extension}`,{dotfiles:'allow'});
  else res.sendFile(file,{dotfiles:'allow'});
});
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:3_000_000,files:1,fields:8,fieldSize:5000}});
const ratios=['1:1','3:4','4:3','2:3','3:2','16:9','9:16'];
const scenes=['两种都要','纯商品展示场景','人机交互场景'];
app.post('/api/generate', upload.single('image'), async(req,res)=>{
  const {ratio,scene,prompt='',threadId}=req.body; const count=Number(req.body.count);
  if(!req.file || !imageType(req.file.buffer)) return res.status(400).json({error:'请上传有效的 JPG、PNG 或 WebP 商品图'});
  if(!ratios.includes(ratio)||!scenes.includes(scene)||!Number.isInteger(count)||count<1||count>4||prompt.length>2000||!/^[a-f0-9-]{36}$/.test(threadId||'')) return res.status(400).json({error:'生成参数无效，请重新选择'});
  if([...jobs.values()].some(j=>j.owner===req.owner&&j.status==='running')) return res.status(409).json({error:'已有任务正在生成，请等它完成'});
  if([...jobs.values()].filter(j=>j.status==='running').length>=2) return res.status(429).json({error:'工作台繁忙，请稍后再试'});
  const id=randomUUID();const extension=imageType(req.file.buffer);const sourceFile=`${id}-source.${extension}`;
  const sourceHash=createHash('sha256').update(req.file.buffer).digest('hex');
  const previous=[...jobs.values()].filter(j=>j.owner===req.owner&&j.threadId===threadId&&j.status==='done').at(-1);
  const job={id,owner:req.owner,threadId,sourceFile,sourceHash,previousPrompt:previous?.prompt||'',sourceUrl:`/api/jobs/${id}/source`,ratio,scene,count,prompt,status:'running',stage:'正在上传商品图',steps:[],images:[],answer:'',createdAt:Date.now(),conversationId:'',uploadBytes:req.file.size};
  await writeFile(path.join(data,'images',sourceFile),req.file.buffer,{mode:0o600});
  jobs.set(id,job);publish(job);res.status(202).json(publicJob(job));
  void generateBatch(job,{publish,step,readSource:file=>readFile(path.join(data,'images',file)),saveFile:(file,buffer)=>writeFile(path.join(data,'images',file),buffer,{mode:0o600}),hash:buffer=>createHash('sha256').update(buffer).digest('hex'),dify,downloadImage,safeError});
});
app.post('/api/jobs/:id/resume',owned,(req,res)=>{
  const job=req.job;
  if(job.status==='running'||job.images.length>=job.count)return res.status(409).json({error:'此任务不需要恢复'});
  if([...jobs.values()].some(j=>j.owner===req.owner&&j.status==='running'))return res.status(409).json({error:'请等待当前生成任务完成'});
  if(!job.runs?.length&&job.workflowRunId)job.runs=[{id:randomUUID(),index:job.images.length,scene:job.scene,workflowRunId:job.workflowRunId,conversationId:job.conversationId,messageId:job.messageId,answer:job.answer,status:'error'}];
  job.status='running';delete job.error;delete job.completedAt;publish(job);res.json(publicJob(job));
  void generateBatch(job,{publish,step,readSource:file=>readFile(path.join(data,'images',file)),saveFile:(file,buffer)=>writeFile(path.join(data,'images',file),buffer,{mode:0o600}),hash:buffer=>createHash('sha256').update(buffer).digest('hex'),dify,downloadImage,safeError},'resume');
});
app.post('/api/jobs/:id/retry-missing',owned,(req,res)=>{
  const job=req.job;
  if(job.status==='running'||job.images.length>=job.count)return res.status(409).json({error:'此任务不需要补齐'});
  if([...jobs.values()].some(j=>j.owner===req.owner&&j.status==='running'))return res.status(409).json({error:'请等待当前生成任务完成'});
  if(!job.runs?.length)job.runs=buildRuns(job);
  const existing=new Set(job.images.map(i=>i.index));
  job.runs=job.runs.map(r=>existing.has(r.index)?{...r,status:'done'}:{id:randomUUID(),index:r.index,scene:r.scene,status:'pending',answer:''});
  for(const image of job.images)image.runId=job.runs.find(r=>r.index===image.index)?.id;
  job.status='running';delete job.error;delete job.completedAt;publish(job);res.json(publicJob(job));
  void generateBatch(job,{publish,step,readSource:file=>readFile(path.join(data,'images',file)),saveFile:(file,buffer)=>writeFile(path.join(data,'images',file),buffer,{mode:0o600}),hash:buffer=>createHash('sha256').update(buffer).digest('hex'),dify,downloadImage,safeError},'generate');
});
app.use('/api',(_req,res)=>res.status(404).json({error:'接口不存在'}));
if(process.env.NODE_ENV==='production') {app.use(express.static(path.join(root,'dist')));app.get('/{*path}',(_req,res)=>res.sendFile(path.join(root,'dist/index.html')));}
else {const {createServer}=await import('vite');const vite=await createServer({server:{middlewareMode:true,fs:{deny:['**/.env*','**/.secrets/**','**/.data/**','**/.git/**','**/server/**','**/scripts/**','**/*.key','**/*.enc']}},appType:'spa'});app.use(vite.middlewares);}
app.use((error,_req,res,_next)=>{res.status(error.code==='LIMIT_FILE_SIZE'?413:400).json({error:error.code==='LIMIT_FILE_SIZE'?'图片必须小于 3 MB，请重新上传以压缩。':safeError(error.message)});});
app.listen(port,'127.0.0.1',()=>console.log(`FRAME studio ready at http://localhost:${port}`));
