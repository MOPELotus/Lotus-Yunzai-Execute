import {setTimeout as delay} from "node:timers/promises";
import {createTranslator} from "../../packages/i18n/index.ts";
import catalog from "./i18n/zh-CN.json";
import type {CommandModule,MessageFallbackContext} from "../../lib/commands.ts";
const t=createTranslator("execute",catalog.messages);
export interface OpaqueExecuteSession {readonly actor:string;readonly key:string;readonly signal:AbortSignal}
export interface OpaqueExecuteRequest {readonly users:readonly string[]|"all"|"self";readonly group:"here"|"private"|"all"|"unsupported";readonly command:string;readonly gap:number;readonly hold:boolean}
export interface OpaqueExecuteTarget {readonly actor:string;readonly label?:string;readonly token:object}
export type OpaqueExecuteNotice="permission"|"unsupported"|"unsafe"|"missing"|"changed"|"invalid"|"confirmed"|"revoked"|"stopped";
export interface OpaqueExecuteService {
 session(context:MessageFallbackContext):OpaqueExecuteSession|undefined;
 control(session:OpaqueExecuteSession,action:"confirm"|"deny"|"revoke"|"stop",code?:string):Promise<OpaqueExecuteNotice>;
 resolveTargets(session:OpaqueExecuteSession,request:OpaqueExecuteRequest,signal:AbortSignal):Promise<{readonly targets:readonly OpaqueExecuteTarget[];readonly skipped:number;readonly pending?:{readonly code:string;readonly target:string};readonly notice?:OpaqueExecuteNotice}>;
 dispatch(session:OpaqueExecuteSession,target:OpaqueExecuteTarget,request:OpaqueExecuteRequest,signal:AbortSignal):Promise<"handled"|"stopped">;
}
export function opaqueExecuteNotice(code:OpaqueExecuteNotice){switch(code){
 case"permission":return t("opaque.permission");case"unsupported":return t("opaque.unsupported");case"unsafe":return t("opaque.unsafe");case"missing":return t("opaque.missing");case"changed":return t("opaque.changed");case"invalid":return t("opaque.invalid");case"confirmed":return t("opaque.confirmed");case"revoked":return t("opaque.revoked");case"stopped":return t("opaque.stopped");
}}
export const opaqueExecuteControl=/^#(确认|拒绝|撤销|停止)代操作(?:\s+([a-f0-9]{32}))?$/u;
export const opaqueExecutePrefix=/^#?(?:代(?:操作)?|执行|execute)(?=$|\s|@|#)/iu;
export function matchesOpaqueExecution(input:string){return opaqueExecutePrefix.test(input.trim())||opaqueExecuteControl.test(input.trim());}
/** Opaque mentions remain strings and never pass through QQ-number parsing. */
export function parseOpaqueExecution(input:string,context:MessageFallbackContext):OpaqueExecuteRequest {
 const prefix=opaqueExecutePrefix.exec(input.trim());if(!prefix)throw Error(t("opaque.usage"));
 const raw=input.trim(),body=raw.slice(prefix[0].length),english=/execute/iu.test(prefix[0]);
 const delimiter=english?/\brun:\s*/u.exec(body):/--|#/u.exec(body);if(!delimiter)throw Error(t("opaque.usage"));
 const offset=prefix[0].length+delimiter.index+(english?delimiter[0].length:delimiter[0]==="--"?2:0);
 const command=raw.slice(offset).trim();if(!command||matchesOpaqueExecution(command))throw Error(t("opaque.unsafe"));
 let header=raw.slice(prefix[0].length,prefix[0].length+delimiter.index),group:OpaqueExecuteRequest["group"]="here";
 const route=english?/\bin:(\S+)/u.exec(header)?.[1]:/群=(\S+)/u.exec(header)?.[1];
 if(route){if(["here","本群"].includes(route))group="here";else if(["@s","私聊"].includes(route))group="private";else if(["@e","全部群"].includes(route))group="all";else group="unsupported";}
 const gap=Number((english?/\bgap:(\S+)/u.exec(header):/间隔=(\S+)/u.exec(header))?.[1]??5);if(!Number.isFinite(gap)||gap<0||gap>86400)throw Error(t("opaque.gap"));
 const hold=english?/\bhold:true\b/u.test(header):/静默=开/u.test(header);
 header=header.replace(/(?:群|间隔|静默)=\S+|\b(?:in|gap|hold):\S+|\bas:/gu,"").trim();
 const protocol=context.protocolMessage;if(!protocol)throw Error(t("opaque.permission"));
 const targets:string[]=[];let cursor=0;const text=protocol.parts.filter(p=>p.type==="text").map(p=>p.text).join("").trim();
 if(text!==raw)throw Error(t("opaque.changed"));
 for(const part of protocol.parts){if(part.type==="text")cursor+=part.text.length;else if(part.type==="mention"){
   if(cursor>offset)throw Error(t("opaque.unsafe"));targets.push(part.id);
 }else throw Error(t("opaque.unsafe"));}
 const all=/^(?:全员|@a)$/u.test(header),self=/^(?:本人|自己|@s)$/u.test(header);
 if(header&&!all&&!self)throw Error(t("opaque.usage"));
 if((all||self)&&targets.length)throw Error(t("opaque.usage"));
 if(!all&&!self&&!targets.length)throw Error(t("opaque.usage"));
 return{users:all?"all":self?"self":[...new Set(targets)],group,command,gap,hold};
}
export function createOpaqueExecuteModule({execute,signal}:{execute:OpaqueExecuteService;signal:AbortSignal}):CommandModule&{dispose():void}{
 const stopped=new AbortController(),running=new Map<string,AbortController>();
 return{name:"@lotus-yunzai/execute",commands:{},dispose(){stopped.abort();for(const controller of running.values())controller.abort();running.clear();},async fallback(message,context){
  if(!matchesOpaqueExecution(message))return;
  const session=execute.session(context);if(!session||context.isDelegated)return opaqueExecuteNotice("permission");
  const control=opaqueExecuteControl.exec(message.trim());
  if(control){const action=({确认:"confirm",拒绝:"deny",撤销:"revoke",停止:"stop"} as const)[control[1] as "确认"|"拒绝"|"撤销"|"停止"];
   if(action==="stop")running.get(session.key)?.abort();else if(!control[2])return opaqueExecuteNotice("invalid");
   return opaqueExecuteNotice(await execute.control(session,action,control[2]));
  }
  if(running.has(session.key))return t("opaque.busy");let request:OpaqueExecuteRequest;
  try{request=parseOpaqueExecution(message,context);}catch(error){return error instanceof Error?error.message:t("opaque.usage");}
  const cancel=new AbortController(),active=AbortSignal.any([signal,stopped.signal,session.signal,cancel.signal]);running.set(session.key,cancel);
  let handled=0,skipped=0,interrupted=false;
  try{
   const plan=await execute.resolveTargets(session,request,active);active.throwIfAborted();if(plan.notice)return opaqueExecuteNotice(plan.notice);
   if(plan.pending)return t("opaque.pending",{target:plan.pending.target,code:plan.pending.code,command:request.command});
   skipped=plan.skipped;if(!plan.targets.length)return t("opaque.empty",{skipped});
   for(const [index,target]of plan.targets.entries()){
    if(index&&request.gap)await delay(request.gap*1000,undefined,{signal:active});active.throwIfAborted();
    if(!request.hold&&!await context.reply(t("opaque.target",{target:target.label??target.actor}))){interrupted=true;break;}
    if(await execute.dispatch(session,target,request,active)!=="handled"){interrupted=true;break;}handled++;
   }
  }catch{interrupted=true;}finally{running.delete(session.key);}
  return t(interrupted?"opaque.summary-stopped":"opaque.summary",{handled,skipped});
 }};
}
