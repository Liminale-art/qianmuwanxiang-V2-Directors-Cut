import {readModelResponse} from '../model/qianmu-model-response.js?v=1.59.452';
import {resolveApiRoot,sendWithAuthFallback,stProxyBody,proxyPayloadError,stBlockedPrivateAddress,redactSecrets} from '../model/qianmu-model-compat.js?v=1.59.484';
import {assertPortableConnectionUrl} from '../../qianmu-portable-connection.js';
import {ownFetch} from '../model/qianmu-own-fetch.js';
import {providerMessage} from '../model/qianmu-retrieval-compat.js?v=1.59.744';

const failure=(code,message)=>Object.assign(new Error(message),{code});
const fail=message=>{throw failure('prose_assistant_connection',message);};
const field=(value,max)=>typeof value==='string'&&value.trim()&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value);
function connection(selection,profiles,profileStream=false){
  if(!selection||!['st-proxy','direct'].includes(selection.transport??'st-proxy'))fail('场外特助连接配置无效');
  let row;
  if(selection.mode==='profile'){
    if(!field(selection.profileId,512)||!Array.isArray(profiles))fail('请选择场外特助API预设');
    const matches=profiles.filter(item=>item?.id===selection.profileId);if(matches.length!==1)fail('场外特助预设已失效或编号重复，请重新选择');row=matches[0];
  }else if(selection.mode==='custom')row=selection.connection;else fail('请为场外特助选择API预设或自定义连接');
  if(!row||!field(row.apiUrl,4096)||!field(row.apiKey,8192)||!field(row.model,512))fail('请补全场外特助的地址、Key与模型');
  try{assertPortableConnectionUrl(row.apiUrl);if(new URL(row.apiUrl).search)fail('场外特助地址不支持查询参数，请使用独立Key输入框');}catch(_){fail('场外特助地址须为不含内嵌凭据、查询参数或片段的HTTP(S)地址');}
  const temperature=row.temperature??0.75,maxTokens=row.maxTokens??0,stream=selection.mode==='profile'?profileStream:row.stream??true;
  if(!Number.isFinite(temperature)||temperature<0||temperature>2||!Number.isSafeInteger(maxTokens)||maxTokens<0||maxTokens>1000000||typeof stream!=='boolean')fail('场外特助生成参数无效');
  // 地址规则与千幕其余模型请求同一份：剥一个已知后缀、裸域名补 /v1、其余路径保留、结尾 # 原样使用。
  let apiUrl;try{apiUrl=resolveApiRoot(row.apiUrl);}catch(_){fail('场外特助地址须为不含内嵌凭据、查询参数或片段的HTTP(S)地址');}
  return Object.freeze({apiUrl,apiKey:row.apiKey.trim(),model:row.model.trim(),temperature,maxTokens,stream});
}
// Explicit preference capture shares request validation but never sends a request.
export function normalizeProseAssistantSelection(selection,profiles){
  const cfg=connection(selection,profiles);
  return Object.freeze(selection.mode==='profile'
    ? {mode:'profile',profileId:selection.profileId,transport:selection.transport??'st-proxy'}
    : {mode:'custom',transport:selection.transport??'st-proxy',connection:cfg});
}
function messagesFrom(value){
  if(!Array.isArray(value)||!value.length||value.length>64)fail('场外特助消息编译未就绪');let size=0;
  return value.map(row=>{
    if(!row||!['system','user','assistant'].includes(row.role)||typeof row.content!=='string'||!row.content.trim()||row.content.includes('\0')||new TextDecoder().decode(new TextEncoder().encode(row.content))!==row.content||(size+=row.content.length)>300000)fail('场外特助消息无效或超过本次容量');
    return {role:row.role,content:row.content};
  });
}

// Create on explicit send: credentials stay in this short-lived closure, never in
// a conversation, review object or error. The formal prompt compiler is injected.
export function createProseAssistantRequest({selection,profiles,profileStream=false,compileMessages,getRequestHeaders,fetchImpl=ownFetch,timeoutMs=120000}={}){
  const cfg=connection(selection,profiles,profileStream),transport=selection.transport??'st-proxy';
  if(typeof compileMessages!=='function'||typeof fetchImpl!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>600000||transport==='st-proxy'&&typeof getRequestHeaders!=='function')fail('场外特助请求环境尚未就绪');
  const review=Object.freeze({mode:selection.mode,profileId:selection.mode==='profile'?selection.profileId:null,transport,model:cfg.model,stream:cfg.stream});
  async function send({context,question,signal,guard,onText}={}){
    if(typeof guard!=='function'||typeof onText!=='function')fail('场外特助缺少来源校验或回复接收器');
    const controller=new AbortController();let timedOut=false,status=0,detail='';
    const abort=()=>controller.abort(),timer=setTimeout(()=>{timedOut=true;abort();},timeoutMs);
    const check=async()=>{if(controller.signal.aborted)throw failure('prose_assistant_cancelled','场外特助请求已停止');if(await guard()!==true)throw failure('prose_assistant_scope','场外特助来源已变化');if(controller.signal.aborted)throw failure('prose_assistant_cancelled','场外特助请求已停止');return true;};
    try{
      signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();await check();
      const messages=messagesFrom(await compileMessages({context,question}));await check();
      const body={model:cfg.model,messages,temperature:cfg.temperature,stream:cfg.stream};if(cfg.maxTokens>0)body.max_tokens=cfg.maxTokens;
      // 两条路同一个目标与解析器。ST 转发时 Key 写成 JSON 头（YAML 会误读 Key 里的特殊字符）；
      // 上游失败时 ST 常回 HTTP 200 + {error}，读出来当失败。鉴权被拒（401/403）只换裸 Key 再发一次，鉴权失败发生在生成之前、不计费。
      const attempt=async authorization=>{
        await check();
        const proxied=transport==='st-proxy';
        const response=await fetchImpl(proxied?'/api/backends/chat-completions/generate':`${cfg.apiUrl}/chat/completions`,{method:'POST',redirect:'error',cache:'no-store',credentials:proxied?'same-origin':'omit',signal:controller.signal,
          headers:proxied?{...getRequestHeaders(),'Content-Type':'application/json'}:{...(authorization?{Authorization:authorization}:{}),'Content-Type':'application/json'},
          body:JSON.stringify(proxied?stProxyBody(cfg.apiUrl,authorization,body):body)});
        status=response.status;
        if(!response.ok){const raw=await response.text().catch(()=>'');detail=(proxied&&stBlockedPrivateAddress(raw))||providerMessage(raw);throw Object.assign(new Error(detail),{status});}
        if(/json/i.test(response.headers?.get?.('content-type')||'')){
          const problem=proxyPayloadError(await response.clone().json().catch(()=>null));
          if(problem){detail=problem;try{await response.body?.cancel();}catch(_){}throw Object.assign(new Error(problem),{status:0});}
        }
        detail='';return response;
      };
      const response=await sendWithAuthFallback(cfg.apiKey,attempt);
      const result=await readModelResponse(response,{stream:cfg.stream,signal:controller.signal,guard:check,onDelta:onText});return result.text;
    }catch(cause){
      // 服务商给的原因带出来（去掉 Key、地址与链接，限长），连接资料不进错误对象。
      const reason=detail||(cause?.code==='MODEL_REMOTE_ERROR'?String(cause.message||'').replace(/^模型服务返回错误：/,''):'');
      const said=reason?`：${redactSecrets(reason,[cfg.apiKey,cfg.apiUrl]).replace(/https?:\/\/\S+/gi,'[链接]').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,200)}`:'';
      const code=timedOut?'timeout':controller.signal.aborted?'cancelled':status>=400||detail?'http':cause?.code==='MODEL_OUTPUT_INCOMPLETE'?'incomplete':cause?.code==='MODEL_REMOTE_ERROR'?'http':String(cause?.code||'').startsWith('prose_assistant_')?'scope':'request';
      const message={timeout:'场外特助请求超时，未自动重试',cancelled:'场外特助请求已停止',http:`场外特助请求失败${status>=400?`（HTTP ${status}）`:''}${said||'，未切换连接'}`,incomplete:'场外特助回复未完整结束，半截内容未纳入历史',scope:'场外特助来源或消息配置已变化，未继续请求',request:'场外特助连接或响应异常，未切换连接或重试'}[code];
      throw failure(`prose_assistant_${code}`,message);
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);controller.abort();}
  }
  return Object.freeze({review,send});
}
