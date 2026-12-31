import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
import {register} from 'node:module';
import {ownerThemeUI} from '../owner-theme.js';
register('./html-loader.mjs',import.meta.url);
const {default:worker}=await import('../worker-acceso.js');
const origin='https://dueno.santinos.example';
const env={OWNER_PASSWORD:'fixture-owner-xxxxxxxxxxxxxxxx',AGENDA:{idFromName(){throw Error('No owner agenda access for HTML');}}};
const page=await (await worker.fetch(new Request(origin+'/dueno'),env)).text();
const script=page.match(/<script id="santino-theme-js">([\s\S]*?)<\/script>/)[1];
function harness({systemLight=false,saved='auto',blocked=false}={}){
 const docListeners={},winListeners={},mediaListeners={},selectListeners={},stored=new Map();
 if(saved)stored.set('santino-owner-theme-v2',saved);
 const root={setAttribute:(k,v)=>root[k]=v},meta={setAttribute:(k,v)=>meta[k]=v};
 const select={value:'',addEventListener:(k,fn)=>selectListeners[k]=fn};
 let ready=false;
 const media={matches:systemLight,addEventListener:(k,fn)=>mediaListeners[k]=fn};
 const document={documentElement:root,querySelector:()=>meta,getElementById:()=>ready?select:null,addEventListener:(k,fn)=>docListeners[k]=fn};
 const window={matchMedia:()=>media,addEventListener:(k,fn)=>winListeners[k]=fn};
 const localStorage={getItem:k=>{if(blocked)throw Error('denied');return stored.get(k)},setItem:(k,v)=>{if(blocked)throw Error('denied');stored.set(k,v)}};
 vm.runInNewContext(script,{document,window,localStorage});ready=true;docListeners.DOMContentLoaded();
 return {root,meta,select,stored,change:v=>{select.value=v;selectListeners.change()},system:v=>{media.matches=v;mediaListeners.change()},storage:v=>winListeners.storage({key:'santino-owner-theme-v2',newValue:v})};
}
test('actual owner entry includes exactly one theme, with the control visible before login/session hidden blocks',async()=>{
 for(const id of ['santino-theme-style','santino-theme-js','santino-theme-select','sessionbar','login','login-form','app','owner-review-box','archive-view','turn-list','local-alerts','mp-alerts'])assert.equal(page.split('id="'+id+'"').length,2,id);
 assert.ok(page.indexOf('id="santino-theme-select"')<page.indexOf('id="sessionbar"'));
 assert.equal(ownerThemeUI(page),page);
 assert.equal(ownerThemeUI('<html/>'),'<html/>');
 assert.doesNotMatch(script,/\bfetch\s*\(|\/api\/|clear\(|removeItem\(/);
 assert.equal((await worker.fetch(new Request(origin+'/dueno'),{})).status,503);
});
test('automatic preference follows system and explicit selections persist without touching any other storage',()=>{
 const h=harness({systemLight:true});
 assert.equal(h.root['data-santino-theme'],'light');assert.equal(h.meta.content,'#d9dddf');assert.equal(h.select.value,'auto');
 h.system(false);assert.equal(h.root['data-santino-theme'],'dark');
 h.change('light');h.system(false);assert.equal(h.root['data-santino-theme'],'light');assert.equal(h.stored.get('santino-owner-theme-v2'),'light');
 h.change('dark');h.system(true);assert.equal(h.root['data-santino-theme'],'dark');
 h.storage('auto');assert.equal(h.root['data-santino-theme'],'light');assert.equal(h.select.value,'auto');
 const next=harness({saved:'dark',systemLight:true});assert.equal(next.root['data-santino-theme'],'dark');
});
test('blocked local storage preserves working OS detection and manual choice',()=>{
 const h=harness({blocked:true,systemLight:true});assert.equal(h.root['data-santino-theme'],'light');h.change('dark');assert.equal(h.root['data-santino-theme'],'dark');
});

test('light theme uses a neutral pearl-gray surface hierarchy while preserving branding',()=>{
 const style=page.match(/<style id="santino-theme-style">([\s\S]*?)<\/style>/)[1];
 for(const [name,value] of Object.entries({bg:'#d9dddf',outer:'#cdd2d4',card:'#e5e8ea',field:'#dfe3e5',line:'#b7bfc2',lime:'#365600',selected:'#eaf5d1'})) assert.ok(style.includes('--'+name+':'+value),name);
 assert.match(style,/\.btn\.primary\{background:#c8ff3d/);
 assert.match(style,/background:#d3d8da/);
 assert.match(style,/border-color:#c3cace/);
 assert.equal(harness({saved:'dark',systemLight:true}).meta.content,'#100c09');
});

test('first visit defaults to light even when the device uses dark mode',()=>{
 const h=harness({saved:null,systemLight:false});
 assert.equal(h.root['data-santino-theme'],'light');
 assert.equal(h.select.value,'light');
 h.system(false);assert.equal(h.root['data-santino-theme'],'light');
 h.change('dark');assert.equal(h.root['data-santino-theme'],'dark');
 h.change('auto');assert.equal(h.root['data-santino-theme'],'dark');
});

test('critical light text and action colors meet contrast targets',()=>{
 const css=page.match(/<style id="santino-theme-style">([\s\S]*?)<\/style>/)[1];
 const luminance=hex=>{let v=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);return 0.2126*v[0]+0.7152*v[1]+0.0722*v[2]};
 const ratio=(a,b)=>{let [x,y]=[luminance(a),luminance(b)].sort((a,b)=>a-b);return (y+0.05)/(x+0.05)};
 for(const bg of ['#d9dddf','#e5e8ea','#dfe3e5','#eaf5d1'])assert.ok(ratio('#365600',bg)>=4.5);
 assert.ok(ratio('#111111','#b5e928')>=4.5);
 assert.ok(ratio('#687277','#d9dddf')>=3);
 assert.ok(css.includes('#234b91'));
 assert.ok(css.includes('2px solid #111'));
});
