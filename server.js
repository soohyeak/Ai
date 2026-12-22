'use strict';
const controlModule=(()=>{const module={exports:{}};
'use strict';
const levels=Object.freeze({INSTANT:['qwen',512],STANDARD:['gemma',512],HIGH:['gemma',1024],DEEP:['gemma',2048]});
function prepare(d){
 const spec=d&&Object.hasOwn(levels,d.level)?levels[d.level]:null;
 if(!spec||d.model!==spec[0]||!Array.isArray(d.messages)||!d.messages.length||d.messages.length>13||d.messages.length%2!==1)throw Error('INVALID_REQUEST');
 const messages=d.messages.map((m,i)=>{if(!m||m.role!==(i%2?'assistant':'user')||typeof m.content!=='string'||!m.content.trim()||m.content.length>8000)throw Error('INVALID_REQUEST');return {role:m.role,content:m.content};});
 const budget=24000;let size=messages.reduce((s,m)=>s+m.content.length,0), dropped=0;
 while(size>budget&&messages.length>1){size-=messages[0].content.length+messages[1].content.length;messages.splice(0,2);dropped+=2;}
 return {model:spec[0],max_tokens:spec[1],messages,dropped};
}
module.exports={levels,prepare};

return module.exports;})();
const authModule=(()=>{const module={exports:{}};
'use strict';
function createAuth(env=process.env, request=fetch){
 const base=env.SUPABASE_URL,key=env.SUPABASE_ANON_KEY;
 let enabled=false;try{const u=new URL(base);enabled=u.protocol==='https:'&&!u.username&&!u.password&&!!key&&!!env.AXIOM_ORIGIN;}catch{}
 const attempts=new Map();
 async function handle(req,res,json){
 if(!enabled)return json(res,503,{error:'AUTH_NOT_CONFIGURED'});
 if(req.method!=='POST')return json(res,405,{error:'METHOD_NOT_ALLOWED'});
 if(req.headers.origin!==env.AXIOM_ORIGIN)return json(res,403,{error:'ORIGIN_DENIED'});
 const ip=req.socket.remoteAddress;const now=Date.now();for(const [k,v] of attempts)if(now-v.start>60000)attempts.delete(k);
 const a=attempts.get(ip)||{start:now,count:0};if(++a.count>10)return json(res,429,{error:'RATE_LIMIT'});attempts.set(ip,a);
 try{let raw='';for await(const c of req){raw+=c;if(Buffer.byteLength(raw)>8192)return json(res,413,{error:'TOO_LARGE'});}
 let d;try{d=JSON.parse(raw)}catch{return json(res,400,{error:'INVALID_JSON'});}
 const logout=req.url==='/api/axiom/auth/logout';
 if(logout){if(!d||typeof d.token!=='string'||!d.token||/\s/.test(d.token))return json(res,400,{error:'INVALID_TOKEN'});}
 else if(!d||typeof d.email!=='string'||!/^\S+@\S+\.\S+$/.test(d.email)||d.email.length>254||typeof d.password!=='string'||!d.password||d.password.length>1024)return json(res,400,{error:'INVALID_CREDENTIALS'});
 const r=await request(base.replace(/\/$/,'')+(logout?'/auth/v1/logout?scope=local':'/auth/v1/token?grant_type=password'),{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{apikey:key,'Content-Type':'application/json',...(logout?{Authorization:'Bearer '+d.token}:{})},body:JSON.stringify(logout?{}:{email:d.email,password:d.password})});
 if(!r.ok)return json(res,r.status===429?429:r.status>=500?502:401,{error:'AUTH_FAILED'});
 if(logout)return json(res,200,{ok:true});
 const s=await r.json();if(typeof s.access_token!=='string'||typeof s.user?.id!=='string'||!Number.isFinite(s.expires_in)||s.expires_in<=0)return json(res,502,{error:'INVALID_AUTH_RESPONSE'});
 return json(res,200,{token:s.access_token,user:{id:s.user.id,email:s.user.email},expires_in:s.expires_in});
 }catch{return json(res,502,{error:'AUTH_UNAVAILABLE'});}
 }
 return {handle,enabled};
}
module.exports={createAuth};

return module.exports;})();
const cloudModule=(()=>{const module={exports:{}};
'use strict';
function createCloud(env=process.env,request=fetch){
 const base=env.SUPABASE_URL, key=env.SUPABASE_ANON_KEY;
 let enabled=false;try{const u=new URL(base);enabled=u.protocol==='https:'&&!u.username&&!u.password&&!!key;}catch{}
 const call=(path,token,options={})=>request(base.replace(/\/$/,'')+path,{...options,redirect:'error',signal:AbortSignal.timeout(10000),headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json',...options.headers}});
 async function authenticate(req){const token=/^Bearer ([^\s]+)$/.exec(req.headers.authorization||'')?.[1];if(!token)return null;const r=await call('/auth/v1/user',token);if(!r.ok)return null;const user=await r.json();return typeof user.id==='string'?{id:user.id,token}:null;}
 async function handle(req,res,json){
 if(!enabled)return json(res,503,{error:'CLOUD_NOT_CONFIGURED'});
 if(req.headers.origin&&req.headers.origin!==env.AXIOM_ORIGIN)return json(res,403,{error:'ORIGIN_DENIED'});
 try{const user=await authenticate(req);if(!user)return json(res,401,{error:'AUTH_REQUIRED'});
 const url=new URL(req.url,'http://localhost');const id=url.searchParams.get('id');const table='/rest/v1/axiom_conversations';
 if(req.method==='GET'){const r=await call(table+'?select=id,title,messages,updated_at&order=updated_at.desc&limit=100',user.token);if(!r.ok)throw Error();return json(res,200,{chats:await r.json()});}
 if(!id||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return json(res,400,{error:'INVALID_ID'});
 if(req.method==='DELETE'){const r=await call(table+'?id=eq.'+id,user.token,{method:'DELETE'});if(!r.ok)throw Error();return json(res,200,{ok:true});}
 if(req.method!=='PUT')return json(res,405,{error:'METHOD_NOT_ALLOWED'});
 let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>250000)return json(res,413,{error:'TOO_LARGE'});}
 let d;try{d=JSON.parse(raw)}catch{return json(res,400,{error:'INVALID_JSON'});}
 if(!d||typeof d.title!=='string'||d.title.length>100||!Array.isArray(d.messages)||d.messages.length>200||d.messages.length%2||!d.messages.every((m,i)=>m&&m.role===(i%2?'assistant':'user')&&typeof m.content==='string'&&m.content.length<=100000))return json(res,400,{error:'INVALID_CHAT'});
 const r=await call(table+'?on_conflict=id',user.token,{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id,user_id:user.id,title:d.title,messages:d.messages.map(({role,content})=>({role,content})),updated_at:new Date().toISOString()})});if(!r.ok)throw Error();return json(res,200,{ok:true});
 }catch{return json(res,502,{error:'CLOUD_REQUEST_FAILED'});}
 }
 return {enabled,authenticate,handle};
}
module.exports={createCloud};

return module.exports;})();
const securityModule=(()=>{const module={exports:{}};
'use strict';
const {createHash}=require('node:crypto');
function createSecurity(html,env=process.env,clock=Date.now){
 const hashes=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].filter(m=>m[1].trim()).map(m=>"'sha256-"+createHash('sha256').update(m[1]).digest('base64')+"'");
 const policy="default-src 'none'; script-src 'self' "+hashes.join(' ')+"; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
 const buckets=new Map();
 function check(req,res){
  res.setHeader('Content-Security-Policy',policy);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  const route=req.url.split('?')[0];if(!route.startsWith('/api/'))return null;
  if(req.headers.origin&&req.headers.origin!==env.AXIOM_ORIGIN)return [403,'ORIGIN_DENIED'];
  if(req.headers['sec-fetch-site']==='cross-site')return [403,'CROSS_SITE_DENIED'];
  const mut=['POST','PUT'].includes(req.method);
  if(mut&&!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return [415,'JSON_REQUIRED'];
  const max=route.includes('/auth/')?8192:route.endsWith('/conversations')?250000:100000;
  if(Number(req.headers['content-length']||0)>max)return [413,'TOO_LARGE'];
  const now=clock();for(const [k,v] of buckets)if(now>=v.until)buckets.delete(k);
  const group=route.endsWith('/chat')?'chat':route.endsWith('/health')?'health':'other';
  const limit={chat:12,health:60,other:60}[group];const key=req.socket.remoteAddress+'|'+group;
  if(!buckets.has(key)&&buckets.size>=4096)return [503,'RATE_CAPACITY'];
  const b=buckets.get(key)||{count:0,until:now+60000};buckets.set(key,b);
  if(++b.count>limit){res.setHeader('Retry-After',String(Math.ceil((b.until-now)/1000)));return [429,'RATE_LIMIT'];}
  return null;
 }
 return {check};
}
module.exports={createSecurity};

return module.exports;})();

const http=require('node:http'), fs=require('node:fs'), path=require('node:path');
const {prepare}=controlModule;
const auth=authModule.createAuth();
const cloud=cloudModule.createCloud();
function config(key){const p=key.toUpperCase();return {url:process.env[p+'_URL'],model:process.env[p+'_MODEL'],token:process.env[p+'_TOKEN']};}
function configured(c){try{const u=new URL(c.url);return !!c.model&&(u.protocol==='https:'|| (u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))&&!u.username&&!u.password;}catch{return false;}}
function json(res,status,data){if(!res.destroyed&&!res.writableEnded){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}}
async function probe(key){
 const c=config(key); if(!configured(c))return {ready:false,reason:'NOT_CONFIGURED'};
 try{const r=await fetch(new URL(process.env.AXIOM_MANAGED==='true'?'/'+key+'/health':'/health',c.url),{redirect:'error',signal:AbortSignal.timeout(2500),headers:c.token?{Authorization:'Bearer '+c.token}:{}});
 if(!r.ok)return {ready:false,reason:'HEALTH_FAILED'};
 const d=await r.json(); const expected=process.env.GEMMA_ADAPTER_SHA256;
 const ready=d.ready===true&&d.model===c.model&&(key!=='gemma'||(/^[a-f0-9]{64}$/.test(expected||'')&&d.adapter_sha256===expected));
 return {ready,managed:process.env.AXIOM_MANAGED==='true'&&d.managed===true&&d.model===c.model&&(key!=='gemma'||(/^[a-f0-9]{64}$/.test(expected||'')&&d.adapter_sha256===expected)),reason:ready?'READY':(d.state||'MODEL_OR_HASH_MISMATCH')};
 }catch{return {ready:false,reason:'UNREACHABLE'};}
}
const security=securityModule.createSecurity(fs.readFileSync(path.join(__dirname,'index.html'),'utf8'));
let busy=false;
const server=http.createServer(async(req,res)=>{
 const denied=security.check(req,res);if(denied)return json(res,denied[0],{error:denied[1]});
 const route=req.url;
 if(['/api/axiom/auth/login','/api/axiom/auth/logout'].includes(route))return auth.handle(req,res,json);
 if(route.split('?')[0]==='/api/axiom/conversations')return cloud.handle(req,res,json);
 if(req.method==='GET'&&route.split('?')[0]==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff'});return res.end(fs.readFileSync(path.join(__dirname,'index.html')));}
 if(req.method==='GET'&&route==='/api/axiom/health'){
 const states=await Promise.all(['qwen','gemma'].map(probe));
 return json(res,200,{ready:states.some(x=>x.ready),models:{qwen:states[0],gemma:states[1]},status:'runtime_probe',research:process.env.AXIOM_RESEARCH_ENABLED==='true',cloud_configured:cloud.enabled});}

 if(req.method!=='POST'||route!=='/api/axiom/chat')return json(res,404,{error:'NOT_FOUND'});
 if(process.env.AXIOM_RESEARCH_ENABLED!=='true')return json(res,503,{error:'RESEARCH_DISABLED'});
 if(req.headers.origin&&req.headers.origin!==process.env.AXIOM_ORIGIN)return json(res,403,{error:'ORIGIN_DENIED'});
 if(busy)return json(res,429,{error:'BUSY'});
 busy=true;const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),900000);res.on('close',()=>{if(!res.writableEnded)controller.abort();});
 try{
 let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>100000){json(res,413,{error:'TOO_LARGE'});return;}}
 let d;try{d=JSON.parse(raw);}catch{return json(res,400,{error:'INVALID_JSON'});}
 let plan;try{plan=prepare(d);}catch{return json(res,400,{error:'INVALID_REQUEST'});}
 const c=config(plan.model);if(!configured(c))return json(res,503,{error:'MODEL_NOT_CONFIGURED'});
 const state=await probe(plan.model);if(!state.ready&&!state.managed)return json(res,503,{error:'MODEL_NOT_READY'});
 const version=process.env[plan.model.toUpperCase()+'_VERSION'];if(!version)return json(res,503,{error:'VERSION_NOT_CONFIGURED'});
 const endpoint=process.env.AXIOM_MANAGED==='true'?new URL('/'+plan.model+'/v1/chat/completions',c.url):c.url;
 const upstream=await fetch(endpoint,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',...(c.token?{Authorization:'Bearer '+c.token}:{})},body:JSON.stringify({model:c.model,messages:plan.messages,max_tokens:plan.max_tokens,stream:true}),signal:controller.signal});
 if(!upstream.ok)return json(res,502,{error:'UPSTREAM_FAILED'});
 if(!upstream.body||!upstream.headers.get('content-type')?.includes('text/event-stream'))throw Error('STREAM_REQUIRED');
 res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Accel-Buffering':'no'});
 const send=async data=>{if(res.destroyed||controller.signal.aborted)throw Error('CLOSED');if(!res.write(JSON.stringify(data)+'\n'))await new Promise((resolve,reject)=>{const clean=()=>{res.off('drain',ok);controller.signal.removeEventListener('abort',bad)};const ok=()=>{clean();resolve()};const bad=()=>{clean();reject(Error('CLOSED'))};res.once('drain',ok);controller.signal.addEventListener('abort',bad,{once:true});if(controller.signal.aborted)bad();});};
 let buffer='',done=false,finish=null,total=0;const decoder=new TextDecoder();
 for await(const chunk of upstream.body){
 buffer+=decoder.decode(chunk,{stream:true});if(buffer.length>262144)throw Error('FRAME_TOO_LARGE');
 let pos;while((pos=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,pos).trim();buffer=buffer.slice(pos+1);if(!line.startsWith('data:'))continue;const payload=line.slice(5).trim();if(payload==='[DONE]'){done=true;break;}
 const frame=JSON.parse(payload);if(frame.model!==c.model)throw Error('MODEL_RESPONSE_MISMATCH');const choice=frame.choices?.[0];if(!choice)continue;const text=choice.delta?.content;if(typeof text==='string'&&text){total+=text.length;if(total>100000)throw Error('OUTPUT_TOO_LARGE');await send({type:'delta',text});}if(choice.finish_reason)finish=choice.finish_reason;
 }if(done)break;
 }
 if(!done||!finish||!total)throw Error('INCOMPLETE_STREAM');
 await send({type:'done',model:plan.model,configured_version:version,context_dropped:plan.dropped,finish_reason:finish});res.end();
 }catch(e){if(res.headersSent){if(!res.destroyed&&!res.writableEnded)res.end(JSON.stringify({type:'error',error:'INFERENCE_FAILED'})+'\n');}else json(res,controller.signal.aborted?504:502,{error:'INFERENCE_FAILED'});}finally{clearTimeout(timer);busy=false;}
});
server.requestTimeout=30000;server.headersTimeout=10000;
server.listen(
  Number(process.env.PORT || 10000),
  '0.0.0.0',
  () => {
    console.log('AXIOM SERVER STARTED');
    console.log('HOST: 0.0.0.0');
    console.log('PORT:', process.env.PORT || 10000);
  }
);
