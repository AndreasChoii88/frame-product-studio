import { setDefaultResultOrder } from 'node:dns';
setDefaultResultOrder('ipv4first');
import { getApiKey } from './secret.mjs';
export const BASE = 'https://api.dify.ai/v1';
export function safeError(value) {
  const message=String(value||'生成失败，请重试');
  if(/429|RESOURCE_EXHAUSTED|Resource exhausted|rate.limit|upstream_rate_limited/i.test(message))return '生成模型暂时繁忙或配额受限（429），请稍后重试。已完成的图片会保留。';
  if(/terminated|fetch failed|ConnectTimeoutError/i.test(message))return '连接生成服务中断，请稍后重试或恢复已有任务。';
  if(/PluginInvokeError|Traceback/i.test(message))return 'Dify 的模型或图片工具执行失败，请稍后重试，或在 Dify 运行日志中查看原因。';
  return message.replaceAll(getApiKey(), '[redacted]').replace(/app-[A-Za-z0-9_-]{12,}/g, '[redacted]').slice(0,500);
}
export async function dify(path, options = {}) {
  let response;
  for(let attempt=0;attempt<3;attempt++){
    try{response=await fetch(`${BASE}${path}`, { ...options, headers: { ...options.headers, Authorization: `Bearer ${getApiKey()}` }, signal: options.signal || AbortSignal.timeout(60000) });break;}
    catch(error){
      const safeToRetry=!options.method||options.method==='GET'||path==='/files/upload'||error.cause?.code==='UND_ERR_CONNECT_TIMEOUT';
      if(!safeToRetry||attempt===2)throw error;
      await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)));
    }
  }
  if (!response.ok) {
    let body; try { body = await response.json(); } catch { body = {}; }
    const message = response.status === 401 ? 'Dify 密钥无效，请更新服务端密钥。' : response.status === 429 ? 'Dify 请求过于频繁或额度不足，请稍后再试。' : body.message || `Dify 请求失败（${response.status}）`;
    throw new Error(safeError(message));
  }
  return response;
}
export {sseEvents,findImages} from '../shared/dify-protocol.mjs';
