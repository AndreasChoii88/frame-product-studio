import {sseEvents,findImages} from '../shared/dify-protocol.mjs';
const randomUUID=()=>crypto.randomUUID();
const clean=text=>String(text||'').replace(/<think>[\s\S]*?(?:<\/think>|$)/gi,'').trim();
const networkError=error=>/terminated|fetch failed|network|socket|abort|timeout|中断/i.test(error.message);
export function buildRuns(job){
  return Array.from({length:job.count},(_,index)=>({id:randomUUID(),index,scene:job.scene==='两种都要'?(index%2===0?'纯商品展示场景':'人机交互场景'):job.scene,status:'pending',answer:''}));
}
// The published Chatflow generates one final image reliably per run. Fan out count=1
// requests (at most two at a time) instead of treating echoed input files as results.
export async function generateBatch(job,{publish,step,readSource,saveFile,hash,dify,downloadImage,safeError,nodeTitle=data=>safeError(data.title||'处理生成任务')},mode='generate') {
  job.status='running';job.attemptStartedAt=Date.now();delete job.error;delete job.warning;delete job.completedAt;
  let buffer;
  const update=()=>{
    job.answer=(job.runs||[]).filter(r=>r.answer).map(r=>`第 ${r.index+1} 张 · ${r.scene}\n${clean(r.answer)}`).join('\n\n');
    return publish(job);
  };
  const mark=(run,title,state='running',id=title)=>step(job,`第 ${run.index+1} 张 · ${title}`,state,`${run.id}:${id}`);
  try {
    buffer=await readSource(job.sourceFile);
    job.sourceHash=await hash(buffer);
    if(!job.runs?.length)job.runs=buildRuns(job);
    if(!job.uploadFileId&&mode!=='resume') {
      step(job,'正在上传商品图','running','upload');
      const ext=job.sourceFile.split('.').at(-1);
      const form=new FormData();form.append('file',new Blob([buffer],{type:ext==='jpg'?'image/jpeg':`image/${ext}`}),`product.${ext}`);form.append('user',job.owner);
      job.uploadFileId=(await(await dify('/files/upload',{method:'POST',body:form})).json()).id;
      step(job,'商品图已上传','done','upload');
    }
    const remaining=job.runs.filter(r=>!job.images.some(i=>i.runId===r.id));
    let next=0;
    async function worker(){
      while(next<remaining.length){const run=remaining[next++];run.status='running';delete run.error;update();
        try{
          let urls;
          if(mode==='resume'||run.query)urls=await recover(run);
          else urls=await execute(run);
          await saveImage(run,urls);run.status='done';mark(run,'画面已生成并保存','done','saved');
        }catch(error){run.status='error';run.error=safeError(networkError(error)?'连接暂时中断，可尝试恢复云端结果。':error.message);mark(run,run.error,'error','failure');}
        update();
      }
    }
    await Promise.all(Array.from({length:Math.min(2,remaining.length)},worker));
    job.images.sort((a,b)=>a.index-b.index);
    if(!job.images.length){job.status='error';job.error=job.runs.find(r=>r.error)?.error||'没有生成可用图片，请重试。';job.stage='生成未完成';}
    else{job.status='done';job.stage=job.images.length===job.count?'创作完成':`已完成 ${job.images.length}/${job.count} 张`;if(job.images.length!==job.count)job.warning=`已生成 ${job.images.length}/${job.count} 张。其他画面暂未完成，已有图片可先下载，也可以继续补齐。`;}
  }catch(error){job.status='error';job.error=safeError(networkError(error)?'暂时无法连接生成服务，请稍后重试。':error.message);job.stage='生成未完成';}
  job.completedAt=Date.now();update();

  async function execute(run){
    const urls=new Set();let complete=false;let started=false;
    mark(run,'正在理解商品与创作要求','running','connect');
    const file={type:'image',transfer_method:'local_file',upload_file_id:job.uploadFileId};
    run.query=makeQuery(run)+`\n请求标识：${run.id}（仅用于追踪，无需输出）。`;run.startedAt=Date.now();await update();
    try{const res=await dify('/chat-messages',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({inputs:{product_image:file,ratio:job.ratio,scene:run.scene,count:1},query:run.query,user:job.owner,response_mode:'streaming',conversation_id:'',auto_generate_name:false}),signal:AbortSignal.timeout(600000)});
    for await(const event of sseEvents(res.body)){
      if(event.conversation_id)run.conversationId=event.conversation_id;
      if(event.message_id)run.messageId=event.message_id;
      if(event.workflow_run_id)run.workflowRunId=event.workflow_run_id;
      if(event.event==='workflow_started'){started=true;mark(run,'已开始创作','done','connect');}
      if(event.event==='node_started')mark(run,nodeTitle(event.data),'running',event.data.id||event.data.node_id);
      if(event.event==='node_finished'){
        mark(run,nodeTitle(event.data),event.data.status==='failed'?'error':'done',event.data.id||event.data.node_id);
        // Never consume Start outputs: these are the user's uploaded product image.
        if(event.data.status!=='failed'&&event.data.node_type!=='start')findImages(event.data.outputs,urls);
        if(event.data.status==='failed')run.nodeError=safeError(event.data.error||'图片生成步骤失败');
      }
      if(['message','agent_message'].includes(event.event)){run.answer+=event.answer||'';update();}
      if(event.event==='message_replace'){run.answer=event.answer||'';update();}
      if(event.event==='message_file'&&event.type==='image'&&event.belongs_to!=='user')findImages(event,urls);
      if(event.event==='message_end'){findImages(event.files,urls);if(!started)complete=true;}
      if(event.event==='workflow_finished'){
        if(!['succeeded','partial-succeeded'].includes(event.data?.status))throw Error(event.data?.error||'生成工作流未成功完成');
        findImages(event.data.outputs,urls);complete=true;
      }
      if(event.event==='error')throw Error(event.message||'Dify 生成失败');
      if(['human_input_required','workflow_paused'].includes(event.event))throw Error('工作流正在等待人工确认，请先在 Dify 完成确认。');
    }}catch(error){if(!networkError(error))throw error;run.interrupted=true;}
    if(!complete)return recover(run);
    // Prefer the final answer over intermediate tool artifacts.
    return new Set([...findImages(run.answer),...urls]);
  }
  async function recover(run){
    mark(run,'连接中断，正在同步云端进度','running','recover');
    if(!run.workflowRunId)return recoverConversation(run);
    const deadline=Date.now()+8*60*1000;
    while(Date.now()<deadline){
      const state=await(await dify(`/workflows/run/${run.workflowRunId}`)).json();
      if(['succeeded','partial-succeeded'].includes(state.status)){
        run.answer=state.outputs?.answer||run.answer;
        const urls=findImages(state.outputs);
        if(run.conversationId){
          const history=await(await dify(`/messages?conversation_id=${run.conversationId}&user=${job.owner}&limit=10`)).json();
          const msg=history.data?.find(m=>m.id===run.messageId)||history.data?.[0];
          if(msg){run.answer=msg.answer||run.answer;findImages(msg.answer,urls);findImages((msg.message_files||[]).filter(f=>f.belongs_to!=='user'),urls);}
        }
        for(const s of job.steps)if(s.id.startsWith(`${run.id}:`)&&s.state==='running')s.state='interrupted';
        mark(run,'云端结果已同步','done','recover');return new Set([...findImages(run.answer),...urls]);
      }
      if(['failed','stopped','paused'].includes(state.status))throw Error(state.error||`生成任务状态：${state.status}`);
      job.stage=`第 ${run.index+1} 张仍在云端生成，正在同步结果`;update();await new Promise(resolve=>setTimeout(resolve,5000));
    }
    throw Error('等待超过 8 分钟，请稍后恢复云端结果。');
  }
  function makeQuery(run){return `本次只生成 1 张 ${job.ratio} 的${run.scene}图片，保持商品外形、品牌标识和细节一致。这是整组 ${job.count} 张中的第 ${run.index+1} 张，当前这一张只使用${run.scene}。${job.previousPrompt?`之前的创作要求供参考（本轮优先）：${job.previousPrompt}。`:''}用户对整组的要求：${job.prompt||'请设计符合商品气质的商业摄影场景。'}。请执行当前单张场景，直接完成图片生成。`;}
  async function recoverConversation(run){
    const expected=run.query||makeQuery(run);
    const list=await(await dify(`/conversations?user=${job.owner}&limit=20`)).json();
    for(const conversation of list.data||[]){
      const history=await(await dify(`/messages?conversation_id=${conversation.id}&user=${job.owner}&limit=20`)).json();
      const message=history.data?.find(m=>m.query===expected);
      if(!message)continue;
      run.conversationId=conversation.id;run.messageId=message.id;run.answer=message.answer||'';
      const urls=findImages(run.answer);findImages((message.message_files||[]).filter(f=>f.belongs_to!=='user'),urls);
      if(urls.size){mark(run,'已从会话记录取回生成结果','done','recover');return urls;}
      if(message.error)throw Error(message.error);
      throw Error('云端已收到请求但尚无图片，请稍后恢复结果；不必重复生成。');
    }
    throw Error('暂未找到已提交的云端结果，可以稍后恢复或重新生成。');
  }
  async function saveImage(run,urls){
    mark(run,'正在保存生成图片','running','save');
    let failure;
    for(const url of [...urls].slice(0,12)){
      try{
        const result=await downloadImage(url);const imageHash=await hash(result.buffer);
        if(imageHash===job.sourceHash||job.images.some(i=>i.hash===imageHash))continue;
        const id=randomUUID();const file=`${id}.${result.extension}`;
        await saveFile(file,result.buffer);
        let width,height;if(result.extension==='png'){const view=new DataView(result.buffer.buffer,result.buffer.byteOffset,result.buffer.byteLength);width=view.getUint32(16);height=view.getUint32(20);}
        job.images.push({id,file,extension:result.extension,index:run.index,runId:run.id,scene:run.scene,url:`/api/jobs/${job.id}/images/${id}`,bytes:result.buffer.length,hash:imageHash,width,height});
        mark(run,'图片已保存','done','save');return;
      }catch(error){failure=error;}
    }
    throw Error(failure?.message||run.nodeError||'没有收到新的生成图片（原图已自动排除）。');
  }
}
