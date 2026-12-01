import test from 'node:test';
import assert from 'node:assert/strict';

const encoder=new TextEncoder(),decoder=new TextDecoder();
const toB64=bytes=>Buffer.from(bytes).toString('base64');
const fromB64=text=>Uint8Array.from(Buffer.from(text,'base64'));
async function sealServer(key,value){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode('server-v1')},key,encoder.encode(JSON.stringify({value,time:Date.now(),nonce:crypto.randomUUID()})));
  return {iv:toB64(iv),data:toB64(new Uint8Array(data))};
}

test('HTTP 通道轮换后旧 socket 消息触发重新握手，篡改消息仍断开',async()=>{
  const channels=new Map(),alerts=[];
  let rotateNext=true,ioOptions=null;
  const handlers=new Map();
  const socket={
    id:'socket-1',connected:false,flags:{},emitCalls:[],disconnectCalls:0,connectCalls:0,
    on(event,fn){handlers.set(event,fn);return socket;},
    emit(){socket.emitCalls.push([...arguments]);return socket;},
    disconnect(){socket.disconnectCalls++;socket.connected=false;return socket;},
    connect(){socket.connectCalls++;socket.connected=true;socket.id='socket-'+(socket.connectCalls+1);return socket;},
    emitEvent(payload){socket.emitCalls.push(payload);}
  };
  const nativeFetch=async(url,options={})=>{
    const path=new URL(url,'https://example.test/').pathname;
    if(path==='/api/crypto'){
      const jwk=JSON.parse(options.body).publicKey;
      const publicKey=await crypto.subtle.importKey('jwk',jwk,{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);
      const raw=crypto.getRandomValues(new Uint8Array(32));
      const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
      const id=crypto.randomUUID();channels.set(id,key);
      const wrapped=await crypto.subtle.encrypt({name:'RSA-OAEP'},publicKey,raw);
      return new Response(JSON.stringify({id,key:toB64(new Uint8Array(wrapped))}),{status:200,headers:{'Content-Type':'application/json'}});
    }
    if(path==='/api/secure'){
      const packet=JSON.parse(options.body),key=channels.get(packet.id);
      if(!key)throw Error('未知通道');
      await crypto.subtle.decrypt({name:'AES-GCM',iv:fromB64(packet.iv),additionalData:encoder.encode('client-v1')},key,fromB64(packet.data));
      if(rotateNext){rotateNext=false;return new Response(JSON.stringify({error:'加密连接失效，请刷新页面'}),{status:400,headers:{'Content-Type':'application/json'}});}
      return new Response(JSON.stringify(await sealServer(key,{ok:true})),{status:200,headers:{'Content-Type':'application/json'}});
    }
    throw Error('意外的请求 '+path);
  };
  globalThis.window={fetch:nativeFetch,alert:message=>alerts.push(message)};
  globalThis.location={href:'https://example.test/',origin:'https://example.test'};
  globalThis.alert=message=>alerts.push(message);
  globalThis.io=options=>{ioOptions=options;return socket;};
  const secure=await import('../public/secure.js?rotation='+Date.now());

  const response=await secure.secureFetch('/api/me',{headers:{Authorization:'Bearer token'}});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{ok:true});
  assert.equal(channels.size,2,'400 无 iv 后应换通道重试');

  secure.secureSocket();
  await ioOptions.auth(()=>{}); // 模拟 socket 握手使用当前（轮换后的）通道
  await new Promise(resolve=>setTimeout(resolve,100));
  const firstChannel=[...channels.values()][0],currentChannel=[...channels.values()][1];

  const rotated=await sealServer(firstChannel,{event:'room-state',args:[{code:'ABC123'}]});
  handlers.get('sealed')(rotated);
  await new Promise(resolve=>setTimeout(resolve,100));
  assert.ok(socket.connectCalls>1,'旧通道封包应触发重新握手而不是永久断开');
  assert.equal(socket.emitCalls.length,0,'轮换包不应作为业务事件分发');
  assert.deepEqual(alerts,[]);

  const tampered=await sealServer(currentChannel,{event:'room-state',args:[{}]});
  tampered.data='AAAA'+tampered.data.slice(4);
  const connectsBefore=socket.connectCalls;
  handlers.get('sealed')(tampered);
  await new Promise(resolve=>setTimeout(resolve,100));
  assert.ok(socket.disconnectCalls>0,'无法解密的包按篡改处理并断开');
  assert.equal(socket.connectCalls,connectsBefore,'篡改包不重握手');
});
