import {test,expect} from 'bun:test';
import {createOpaqueExecuteModule,parseOpaqueExecution,type OpaqueExecuteSession} from '../opaque.ts';
import type {MessageFallbackContext} from '../../../lib/commands.ts';
function context(text:string,actor='opaque'){return{normalizedMessage:text,message_type:'group',isMaster:false,isBotMaster:()=>false,protocolMessage:{scope:{adapter:'qqbot',instance:'x',account:'app'},actor,conversation:{kind:'group',id:'g'},messageId:'m',parts:[{type:'text',text}]},reply:async()=>true} as MessageFallbackContext;}
test('native opaque execution parses typed mentions only and keeps opaque actor IDs',()=>{
 const text='#代 间隔=0 -- #树脂',ctx=context(text);const source=ctx.protocolMessage!;
 const result=parseOpaqueExecution(text,{...ctx,protocolMessage:{...source,parts:[{type:'text',text:'#代 间隔=0 '},{type:'mention',id:'opaque-user'},{type:'text',text:'-- #树脂'}]}});
 expect(result.users).toEqual(['opaque-user']);expect(result.command).toBe('#树脂');expect(result.gap).toBe(0);
 expect(()=>parseOpaqueExecution('#代 123456 -- #树脂',context('#代 123456 -- #树脂'))).toThrow();
 expect(()=>parseOpaqueExecution('#执行 本人 -- #代 本人 -- #树脂',context('#执行 本人 -- #代 本人 -- #树脂'))).toThrow();
 expect(parseOpaqueExecution('#execute as:@s in:here gap:0 run:#树脂',context('#execute as:@s in:here gap:0 run:#树脂')).users).toBe('self');
});
test('native batch stops immediately on unconfirmed delivery, never repeats or dispatches next target',async()=>{
 const stop=new AbortController(),session:OpaqueExecuteSession={actor:'a',key:'scope-a',signal:stop.signal};let dispatched=0;
 const module=createOpaqueExecuteModule({signal:stop.signal,execute:{session:()=>session,control:async()=> 'stopped',resolveTargets:async()=>({targets:[{actor:'b',token:{}},{actor:'c',token:{}}],skipped:0}),dispatch:async()=>{dispatched++;return'stopped';}}});
 try{const reply=await module.fallback!('#执行 全员 间隔=0 -- #树脂',context('#执行 全员 间隔=0 -- #树脂'));expect(dispatched).toBe(1);expect(reply).toContain('批次已停止');}finally{module.dispose();}
});
test('native target label delivery failure stops before any private query',async()=>{
 const stop=new AbortController(),session:OpaqueExecuteSession={actor:'a',key:'scope-a',signal:stop.signal};let dispatched=0;
 const module=createOpaqueExecuteModule({signal:stop.signal,execute:{session:()=>session,control:async()=> 'stopped',resolveTargets:async()=>({targets:[{actor:'b',token:{}}],skipped:0}),dispatch:async()=>{dispatched++;return'handled';}}});
 try{const reply=await module.fallback!('#执行 全员 间隔=0 -- #树脂',{...context('#执行 全员 间隔=0 -- #树脂'),reply:async()=>false});expect(dispatched).toBe(0);expect(reply).toContain('批次已停止');}finally{module.dispose();}
});
