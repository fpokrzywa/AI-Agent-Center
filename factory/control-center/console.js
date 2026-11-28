"use strict";
const $ = id => document.getElementById(id);
const stages = {
  intake:"Intake","needs-info":"Needs info",spec:"Spec",build:"Build",gate:"Gate",review:"Review",
  approve:"Approve",merging:"Merging","needs-human":"Needs human",merged:"Merged",rejected:"Rejected"
};
const active = new Set(["intake","spec","build","gate","review","approve","merging"]);
const waiting = new Set(["needs-human","needs-info"]);
const exampleFiles = new Map(recordedRun.map(entry=>[entry.job.id,entry.files]));
const dollars = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const localOnly = location.protocol === "file:";
let theme = "deck", roomId = "", source = "example", jobs = [];
let sourceVersion = 0, readerVersion = 0, pollTimer, currentJob = "", selectedFile = "";
let fingerprint = null, hasSnapshot = false;
let approvalReturn = new URLSearchParams(location.search).get("review_job");
function element(tag,text,cls){
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}
function button(text,handler,cls){
  const node=element("button",text,cls);node.type="button";node.addEventListener("click",handler);return node;
}
function press(node,value){node.setAttribute("aria-pressed",String(value))}
function label(stage){return Object.hasOwn(stages,stage)?stages[stage]:String(stage || "Unknown")}
function issue(job){return job.issue == null ? job.id.split("-")[0] : "#"+job.issue}
function cost(value){return typeof value==="number" && Number.isFinite(value)?dollars.format(value):"Unknown"}
function stageOf(room,job){return room.stages.includes(job.stage)}
function saved(key){try{return localStorage.getItem("factory.control."+key)}catch{return null}}
function save(key,value){try{localStorage.setItem("factory.control."+key,value)}catch{}}
function applyTheme(key){
  theme=Object.hasOwn(worlds,key)?key:"deck";
  document.documentElement.dataset.theme=theme;
  $("world-name").textContent=worlds[theme].name;
  const station=theme==="station";
  for(const id of ["radar","fleet","comms"])$(id).hidden=!station;
  $("stations").hidden=station;
  $("floor-title").textContent=station?"Orbital plot":"Factory floor";
  layoutInstruments();
  if(station || !roomId)selectRoom("");
  if(station)renderFleet();
  for(const b of $("themes").children)press(b,b.dataset.key===theme);
  updateStations(); drawWorld(theme); save("theme",theme);
}
function updateStations(){
  rooms.forEach((r,i)=>{
    const b=$("stations").children[i], point=worlds[theme].points[i];
    const n=jobs.filter(j=>stageOf(r,j)).length;
    b.classList.toggle("working",jobs.some(j=>stageOf(r,j)&&active.has(j.stage)));
    b.style.setProperty("--x",point[0]+"%");b.style.setProperty("--y",point[1]+"%");
    b.lastChild.textContent=hasSnapshot?n:"–";
    b.setAttribute("aria-label",r.name+", "+(hasSnapshot?n+" jobs":"queue unavailable"));
    press(b,r.id===roomId);
  });
}
function selectRoom(id){
  roomId=id;
  $("stage").value="";$("search").value="";
  updateStations();renderList();
  const room=rooms.find(r=>r.id===roomId);
  $("reset-map").hidden=!room;
  $("view-queue").hidden=!room;
  $("station-note").textContent=theme==="station"?"Select a vessel for its dossier or the core for the orchestrator.":room ? room.name+" queue · "+room.stages.map(label).join(", ") : "Hover or tap a room to inspect its screen.";
}
function resetFilters(){
  selectRoom("");$("search").focus();
}
function renderList(){
  const query=$("search").value.trim().toLowerCase(), stage=$("stage").value;
  const room=rooms.find(r=>r.id===roomId);
  const visible=jobs.filter(j=>(!room||stageOf(room,j))&&(!stage||stage===j.stage)&&
    [j.title,j.id,issue(j)].join(" ").toLowerCase().includes(query));
  $("result-count").textContent=hasSnapshot?String(visible.length):"–";
  const list=$("job-list");list.replaceChildren();
  if(!hasSnapshot){list.append(element("p","Waiting for a readable job directory.","quiet"));return}
  if(!visible.length){
    const empty=element("p",jobs.length?"No jobs match this selection. ":"This factory has no jobs yet.","quiet");
    if(jobs.length)empty.append(button("Clear filters",resetFilters));
    list.append(empty);return;
  }
  const head=element("div",undefined,"job-row row-label");
  for(const [name,cls] of [["Issue",""],["Job",""],["Stage",""],["Risk","risk"],["Cost","usd"]])head.append(element("span",name,cls));
  list.append(head);
  for(const j of visible){
    const row=button("",()=>openJob(j.id),"job-row");
    row.dataset.job=j.id;
    const cell=element("span",undefined,"job-cell");cell.append(element("strong",j.title));
    if(typeof j.round==="number"&&j.round>=1)cell.append(element("span","Round "+j.round+(j.round_limit?" of "+j.round_limit:""),"round sub"));
    row.append(element("span",issue(j),"sub"),cell,
      element("span",label(j.stage),"stage-tag"+(waiting.has(j.stage)?" attention":"")),
      element("span",j.intake?.risk||"Unrated","risk sub"),element("span",cost(j.cost_usd),"usd sub"));
    list.append(row);
  }
}
function renderData(){
  const attention=jobs.filter(j=>waiting.has(j.stage));
  const stats=[["Jobs",jobs.length],["In progress",jobs.filter(j=>active.has(j.stage)).length],
    ["Waiting",attention.length],["Merged",jobs.filter(j=>j.stage==="merged").length]];
  $("metrics").replaceChildren(...stats.map(([name,n])=>{
    const cell=element("div");cell.append(element("dt",name),element("dd",hasSnapshot?n:"–"));return cell;
  }));
  $("cost").textContent=hasSnapshot&&jobs.every(j=>typeof j.cost_usd==="number")?cost(jobs.reduce((sum,j)=>sum+j.cost_usd,0)):"–";
  $("alert-count").textContent=hasSnapshot?attention.length:"–";
  $("brief").replaceChildren(...attention.map(j=>{
    const b=button("",()=>openJob(j.id),"brief-job");b.dataset.job=j.id;
    b.append(element("small",issue(j)+" · "+label(j.stage)),element("strong",j.title));return b;
  }));
  if(!attention.length)$("brief").append(element("p",hasSnapshot?"No jobs are waiting for input.":"Queue unavailable.","quiet"));
  const previous=$("stage").value;
  const allStages=[...new Set([...Object.keys(stages),...jobs.map(j=>j.stage)])];
  $("stage").replaceChildren(new Option("All stages",""),...allStages.map(s=>new Option(label(s),s)));
  if(allStages.includes(previous))$("stage").value=previous;
  updateStations();renderList();
  if(theme==="station")renderFleet();
}
async function fetchText(path){
  const res=await fetch(path,{cache:"no-store",signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw new Error(path+" returned HTTP "+res.status);
  return res.text();
}
async function directory(path){
  const html=await fetchText(path);
  const doc=new DOMParser().parseFromString(html,"text/html");
  if(!/directory listing|index of/i.test(doc.title))throw new Error("The server did not return a directory listing for "+path);
  return Array.from(doc.querySelectorAll("a[href]"),a=>{
    try{return decodeURIComponent(a.getAttribute("href"))}catch{return ""}
  }).filter(s=>/^[^./\\?#:][^/\\?#:]*\/?$/.test(s));
}
async function liveJobs(){
  const folders=(await directory("jobs/")).filter(name=>name.endsWith("/"));
  return Promise.all(folders.map(async folder=>{
    const id=folder.slice(0,-1);
    const j=JSON.parse(await fetchText("jobs/"+encodeURIComponent(id)+"/job.json"));
    if(j.id!==id||typeof j.title!=="string"||typeof j.stage!=="string")throw new Error("Invalid job record in "+id);
    return j;
  }));
}
function snapshot(records){
  observeFlow(records,jobs,hasSnapshot);
  recordTransmissions(records, jobs, hasSnapshot);
  jobs=records.slice().sort((a,b)=>Number(waiting.has(b.stage))-Number(waiting.has(a.stage))||b.id.localeCompare(a.id,undefined,{numeric:true}));
  hasSnapshot=true;
  const next=JSON.stringify(jobs);
  if(next!==fingerprint){fingerprint=next;renderData()}
}
function example(message){
  source="example";$("source").value=source;
  snapshot(recordedRun.map(entry=>entry.job));
  $("source-note").textContent=message||"Recorded example run · 4 jobs from the calculator project.";
}
async function poll(version,auto=false){
  try{
    const records=await liveJobs();
    if(version!==sourceVersion)return;
    snapshot(records);
    setFlowConnection(true);
    $("source-note").textContent="Live jobs · Last read "+new Date().toLocaleTimeString()+".";
    if(approvalReturn){
      const id=approvalReturn;
      approvalReturn=null;
      const url=new URL(location.href);
      url.searchParams.delete("review_job");
      history.replaceState(null,"",url);
      if(jobs.some(job=>job.id===id)){
        openJob(id);
        if(!$("job-approval").hidden)$("open-approval").click();
      }
    } else if($("dossier").open)await refreshReader(currentJob,false);
  }catch(err){
    if(version!==sourceVersion)return;
    if(auto){example("Live jobs unavailable. Showing the recorded example run. "+err.message);return}
    setFlowConnection(false);
    $("source-note").textContent=(hasSnapshot?"Live data is stale. Showing the last successful read. ":"Live jobs unavailable. ")+err.message+". Choose Example run to explore recorded jobs.";
  }finally{
    if(version===sourceVersion&&source==="live")pollTimer=setTimeout(()=>poll(version),4000);
  }
}
function chooseSource(value,auto=false){
  clearTimeout(pollTimer);const version=++sourceVersion;
  if($("dossier").open)$("dossier").close();
  if($("monitor").open)$("monitor").close();
  source=value;$("source").value=value;fingerprint=null;jobs=[];hasSnapshot=false;
  clearTransmissions();
  clearFlow();
  selectRoom("");renderData();
  if(value==="example"){example();return}
  if(localOnly){
    $("source-note").textContent="Live jobs need HTTP. In the factory folder run python -m http.server 8000 --bind 127.0.0.1 and open http://localhost:8000/control-center.html.";return;
  }
  $("source-note").textContent="Reading factory/jobs/…";poll(version,auto);
}
function reference(url,title){
  if(typeof url==="string" && /^https?:\/\//i.test(url)){
    const a=element("a",title);a.href=url;a.target="_blank";a.rel="noopener noreferrer";return a;
  }
  return element("span",title);
}
function facts(j){
  $("job-title").textContent=j.title;$("job-ident").textContent=j.id+" · "+label(j.stage);
  const parts=[reference(j.issue_url,"Issue "+issue(j))];
  if(j.pr)parts.push(reference(j.pr_url,"PR #"+j.pr));
  parts.push(element("span","Round "+(j.round??0)+(j.round_limit?" of "+j.round_limit:"")),element("span","Risk "+(j.intake?.risk||"unrated")),element("span",cost(j.cost_usd)+" API-equivalent"));
  if(j.gate)parts.push(element("span","Gate "+j.gate));
  for(const [role,verdict] of Object.entries(j.reviews||{}))parts.push(element("span",role+" · "+verdict));
  if(j.branch)parts.push(element("span",j.branch));
  $("job-facts").replaceChildren(...parts);
  updateJobApproval(source==="live" ? j : null);
}
async function listArtifacts(base,prefix=""){
  const entries=await directory(base);
  const local=entries.filter(s=>s.endsWith(".md")).map(s=>prefix+s);
  const dirs=entries.filter(s=>/^round-\d+\/$/.test(s));
  const nested=await Promise.all(dirs.map(s=>listArtifacts(base+s,prefix+s)));
  return local.concat(...nested);
}
const order=["issue.md","intake.md","spec.md","build.md","decision.md","rejection.md"];
function rank(name){const n=order.indexOf(name);return n>=0?n:name.includes("/")?100:50}
function showText(text){
  const frag=document.createDocumentFragment();
  for(const line of text.replace(/\r/g,"").split("\n")){
    if(/^#{1,6} /.test(line))frag.append(element("strong",line.replace(/^#{1,6} /,"")));
    else frag.append(document.createTextNode(line));
    frag.append("\n");
  }
  $("document").replaceChildren(frag);
}
async function refreshReader(id,reset){
  const token=++readerVersion;
  const j=jobs.find(record=>record.id===id);
  if(!j){updateJobApproval(null);$("files").replaceChildren();$("job-facts").replaceChildren();$("job-ident").textContent=id;$("job-title").textContent="Job unavailable";$("document").textContent="This job is no longer in the directory.";return}
  facts(j);
  const base="jobs/"+encodeURIComponent(id)+"/";
  try{
    const names=source==="example"?Object.keys(exampleFiles.get(id)):await listArtifacts(base);
    if(token!==readerVersion)return;
    names.sort((a,b)=>rank(a)-rank(b)||a.localeCompare(b,undefined,{numeric:true}));
    if(!names.includes(selectedFile))selectedFile=(waiting.has(j.stage)&&names.includes("decision.md")?"decision.md":names[0])||"";
    const buttons=names.map(name=>{
      const b=button(name,()=>{selectedFile=name;refreshReader(id,true)});press(b,name===selectedFile);return b;
    });
    const signature=JSON.stringify([id,names,selectedFile]);
    if($("files").dataset.signature!==signature){
      const focused=document.activeElement?.parentElement===$("files");
      $("files").replaceChildren(...buttons);$("files").dataset.signature=signature;
      if(focused)$("files").querySelector('[aria-pressed="true"]')?.focus();
    }
    const text=selectedFile?(source==="example"?exampleFiles.get(id)[selectedFile]:await fetchText(base+selectedFile.split("/").map(encodeURIComponent).join("/"))):"No artifacts have been written yet.";
    if(token!==readerVersion)return;
    if(reset||$("document").textContent!==text+"\n")showText(text);
    if(reset)$("document").scrollTop=0;
  }catch(err){if(token===readerVersion)$("document").textContent="Cannot read job artifacts. "+err.message}
}
function openJob(id,path=""){
  currentJob=id;selectedFile=path;$("files").replaceChildren();delete $("files").dataset.signature;
  $("document").textContent="Reading job artifacts…";
  $("dossier").showModal();refreshReader(id,true);
}
for(const [key,world] of Object.entries(worlds)){
  const b=button(world.button,()=>applyTheme(key));b.title=world.name;b.dataset.key=key;$("themes").append(b);
}
for(const room of rooms){
  const b=button(room.name,()=>{selectRoom(room.id);openMonitor(room.id,b)});b.style.setProperty("--room",room.color);
  bindRoomTip(b,room);
  b.append(element("span","","occupancy"));$("stations").append(b);
}
$("reset-map").onclick=()=>selectRoom("");
$("source").onchange=e=>chooseSource(e.target.value);
$("search").oninput=renderList;$("stage").onchange=renderList;
$("close").onclick=()=>$("dossier").close();
$("dossier").addEventListener("close",()=>{readerVersion++;currentJob="";selectedFile="";updateJobApproval(null)});
initInstruments();
applyTheme(new URLSearchParams(location.search).get("view")||saved("theme")||"deck");
new ResizeObserver(()=>drawWorld(theme)).observe($("scene"));
chooseSource(localOnly?"example":"live",true);
