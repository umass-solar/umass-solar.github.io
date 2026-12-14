#!/usr/bin/env node
/*
 * Smoke-test the trusted, locally built index.html with Node 20+.
 * A small stand-in for document controls exercises script order, event handlers
 * and generated outputs. Layout, downloads and assistive technology still
 * need a real browser. No package installation or local server is required.
 */
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const handlers={},els={};
class El{
 constructor(id){this.id=id;this.dataset={};this.classList={toggle(){}};this.value="";this.validity={valid:true};this.clientWidth=600;this.clientHeight=400;this.attrs={};this._html="";this.style={}}
 get innerHTML(){return this._html}
 set innerHTML(s){this._html=s;register(s)}
 insertAdjacentHTML(w,s){register(s)}
 getContext(){return null}
 querySelectorAll(){return []}
 querySelector(){return null}
 getAttribute(k){return this.attrs[k]}
 setAttribute(k,v){this.attrs[k]=v}
 removeAttribute(k){delete this.attrs[k]}
 hasAttribute(k){return k in this.attrs}
 addEventListener(){}
 focus(){document.activeElement=this}
 closest(){return this}
 showModal(){this.open=true}
 close(){this.open=false}
 scrollIntoView(){}
 setCustomValidity(){}
}
function register(s){for(const m of s.matchAll(/\bid="([a-zA-Z0-9]+)"/g)){els[m[1]]=new El(m[1])}}
register(html.split('<script>')[0]);
const document={activeElement:null,getElementById(id){return els[id]||null},querySelector(){return els.settings},querySelectorAll(){return []},addEventListener(type,fn){handlers[type]=fn}};
const env={console,Intl,Map,document,Blob,URL,performance,requestAnimationFrame:f=>f(),scrollTo(){},addEventListener(){},setTimeout,clearTimeout,innerWidth:1250};
env.window=env;
Object.assign(global,env);global.window=global;
function run(code){return vm.runInThisContext(code)}
for(const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g))run(m[1]);
function click(action,val,page){let target=new El("");target.dataset={do:action,val,page};handlers.click({target})}
function nav(page){click(null,null,page)}
function input(id,v,type="change"){let t=els[id];t.value=String(v);handlers[type]({target:t})}
function submit(id){handlers.submit({target:els[id],preventDefault(){}})}
function check(name,content=els.context.innerHTML+els.results.innerHTML){
 assert.ok(!/undefined|NaN|Infinity|\[object Object\]|\$null|—%|null%/.test(content.replaceAll("is undefined","")),name+(content.match(/.{0,56}(?:undefined|NaN|Infinity|\[object Object\]|\$null|—%|null%).{0,56}/)||''));

}
const includes=(id,s)=>assert.ok(els[id].innerHTML.includes(s),id+" missing "+s);
check("us");includes("results","681,600");
nav('guide');check("guide");click('preset','MA');check("ma");includes("results","19,015");nav('zip');check("zip");
click('pin');els.zipSearch.value='02421';submit('findZip');includes('zipPair','01104');includes('zipPair','02421');check("pin",els.zipPair.innerHTML);
els.zipSearch.value='90210';submit('findZip');assert.match(els.zipError.textContent,/outside/);
els.area.value='01104 02421 01104 90210 99999 <script>';submit("areaForm");check('area',els.areaResults.innerHTML);includes('areaResults','2 of 5');
click('response');check('response',els.dialogBody.innerHTML);input('trial',0,'input');click('close');
for(let layer of ['added','windfall','co2','income','rebate'])input('layer',layer);
nav('states');check("ledger");nav("risk");check("risk");input("riskModel","B1");
for(let key of ['annual','state','zip','stress'])check(key, run('csvData("'+key+'")'));
check('print',run("report(true)"));assert.match(run('report(false)'), /Massachusetts.*314 sampled/);
nav('trade');check('trade');click("plan","carbon_max");click("tiers",1);check("flat");input("strategy","custom");input("wCO",0,"input");input("wCO",0);input("compare","zero_subsidy");check("custom");
click("reset");nav("states");click("sort","name");check("s",els.ledger.innerHTML);click("zoom",run('stateIdx("MA")'));assert.equal(run("mapIndices().length"),314);assert.equal(run("ctx.indices.length"),10497);
for(const k of ['US','WV','MA','IL','hedge']){
 click("preset",k);nav('overview');check(k+'1');nav("trade");check(k+"2");nav("risk");check(k+"3");nav("zip");check(k+"4");
}
nav("overview");input("strategy","zero_subsidy");check("zero");nav("risk");check("zerorisk");nav("zip");check("zerozip");input("scope",0);check("ak");
assert.doesNotMatch(html, /id="version"|id="versionNote"|Original dashboard|Model assumptions|setVersion\(/i);
input("strategy","behavior_robust");input("model","B4");nav("risk");check("timing");nav("overview");check("timing-overview");
click("reset");

// Count exported records, preserve ZIP strings and reconcile financial totals.
function readCSV(value){
  return value.replace(/^\uFEFF/,'').trimEnd().split('\r\n').map(
    line=>Array.from(line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g), m=>(m[1]??m[2]).replaceAll('""','"'))
  );
}
function audit(scope, count, stateCount){
  click("preset",scope);
  const spend=run("ctx.e.totalSpendUsd");
  for(const [key,n,field] of [["state",stateCount,"spending_usd"],["zip",count,"payments_usd"],["annual",5,"spending_usd"],["stress",40,null]]){
    const [head,...rows]=readCSV(run('csvData("'+key+'")'));
    assert.equal(rows.length,n);
    assert.ok(rows.every(r=>r[head.indexOf("assumptions")]==="v2"));
    assert.ok(rows.every(r=>r.length===head.length));
    if(key==="zip")assert.ok(rows.every(r=>/^\d{5}$/.test(r[0])));
    if(field)assert.ok(Math.abs(spend-rows.reduce((sum,r)=>sum+Number(r[head.indexOf(field)]),0))<.01);
  }
}
audit("US",10497,51);
audit("MA",314,1);
nav("zip");
els.area.value="01104 02421 01104 99999 90210";
submit("areaForm");
const area=readCSV(run('csvData("area")'));
assert.deepEqual(area.slice(1).map(r=>r[0]),["01104","02421"]);
assert.equal(run("ctx.indices.length"),314);
click("tier","0");
assert.equal(run("ui.tier"),0);
click("tier","0");
assert.equal(run("ui.tier"),null);
console.log("PASS standalone startup, all sections, five CSV exports, ZIP comparisons, examples, risk paths and fixed revised-paper assumptions.");
