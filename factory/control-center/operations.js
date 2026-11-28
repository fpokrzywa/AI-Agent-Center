// Room coordinates are percentages of the original artwork. Each polygon includes its screen and desk.
const artwork = {
  deck:{
    hub:[51,46], screens:[[28,20],[65,16],[35,55],[87,48]],
    zones:[
      [[3,29],[20,18],[43,5],[49,21],[45,33],[36,39],[23,43],[5,36]],
      [[50,11],[61,4],[79,9],[88,24],[80,36],[65,33],[54,26]],
      [[5,50],[20,42],[31,43],[45,53],[46,68],[35,83],[12,73],[5,63]],
      [[57,45],[73,35],[86,30],[97,37],[99,61],[89,70],[72,68],[59,57]]
    ],
    routes:[
      [[35,36],[39,37],[40,40],[45,44],[51,46]],
      [[64,31],[61,33],[60,36],[57,39],[54,42],[51,46]],
      [[37,58],[42,54],[44,50],[47,49],[51,46]],
      [[75,59],[67,55],[62,54],[58,51],[54,49],[51,46]]
    ]
  },
  studio:{
    hub:[50,48],screens:[[73,19],[20,18],[17,63],[88,62]],
    zones:[
      [[58,10],[79,4],[96,13],[99,32],[84,44],[68,38],[59,29]],
      [[3,13],[19,4],[39,5],[46,23],[40,33],[23,42],[4,36]],
      [[1,53],[21,44],[38,53],[44,69],[38,83],[21,94],[1,84]],
      [[61,58],[75,46],[92,42],[99,51],[99,88],[84,94],[66,82],[59,69]]
    ],
    routes:[
      [[70,33],[62,38],[58,40],[55,44],[50,48]],
      [[27,34],[38,35],[40,39],[46,43],[50,48]],
      [[28,69],[36,64],[38,59],[44,54],[50,48]],
      [[77,73],[68,66],[64,59],[56,53],[50,48]]
    ]
  }
};
const instruments = {
  planning:{roles:["intake","spec-writer"], duty:"Issue intake and specifications"},
  build:{roles:["builder"], duty:"Implementation and build checks"},
  review:{roles:["reviewer-code","reviewer-ux","reviewer-ui","reviewer-security"], duty:"Code, UX, UI and security reviews"},
  command:{roles:["approver"], duty:"Approval, escalation and merge decisions"}
};
const summaries = new Map();
function fileRoom(path){
  if(/^(?:issue|intake(?:-\d+)?|spec)\.md$/.test(path))return "planning";
  if(path==="build.md"||/\/checks\.md$/.test(path))return "build";
  if(/\/review-[^/]+\.md$/.test(path))return "review";
  if(/^(?:decision|rejection|feedback-\d+)\.md$/.test(path)||/\/merge-checks\.md$/.test(path))return "command";
}
function fileRole(path){
  const name=path.split("/").at(-1).replace(/\.md$/,"");
  if(name.startsWith("review-"))return name.replace("review-","reviewer-");
  return ({spec:"spec-writer",build:"builder",checks:"Build gate","merge-checks":"Merge gate",decision:"approver",issue:"Issue"})[name]||name;
}
function artifactSummary(body){
  const summary=body.match(/^## Summary\s*\n[-*]\s+(.+)$/m);
  return summary?.[1]||body.split(/\r?\n/).find(Boolean)||"";
}
const replayEvents=[];
for(const entry of recordedRun){
  for(const [path,text] of Object.entries(entry.files)){
    const room=fileRoom(path);if(!room)continue;
    const event={room,id:entry.job.id,path,role:fileRole(path),summary:artifactSummary(text)};
    replayEvents.push(event);
    if(!summaries.has(room))summaries.set(room,[]);
    summaries.get(room).push(event);
  }
  if(Number.isFinite(entry.job.cost_usd) && entry.job.cost_usd>0){
    replayEvents.push({room:"command",id:entry.job.id,stage:entry.job.stage,kind:"cost",
      role:"Job total",summary:"Issue #"+entry.job.issue+" · recorded job cost $"+entry.job.cost_usd.toFixed(2)});
  }
}
const signals = [];
const liveEvents = [];
let watched="", connected=false, paused=false, motionFrame=0, visibleMap=true;
let clockMs=0,lastFrame=0,nextReplay=0,replayIndex=0,lastReplay=null;
const reduceMotion=matchMedia("(prefers-reduced-motion: reduce)");
function clearFlow(){
  connected=false;signals.length=0;liveEvents.length=0;lastReplay=null;replayIndex=0;nextReplay=0;
  updateFlowStatus();
}
function setFlowConnection(ok){
  connected=ok;
  if(!ok)signals.length=0;
  updateFlowStatus();
}
function roomFor(j){return rooms.find(r=>r.stages.includes(j.stage))?.id}
function observedEvent(room,j,message,kind="data"){
  if(!room)return;
  const event={room,id:j.id,stage:j.stage,summary:message,kind,at:new Date().toLocaleTimeString()};
  liveEvents.unshift(event);liveEvents.splice(60);
  if(!paused && !document.hidden){signals.push({...event,start:clockMs});if(signals.length>80)signals.shift()}
}
function observedCost(n){return n>0 && n<.01?"$"+n.toFixed(4):cost(n)}
function observeFlow(records,old,ready){
  if(source!=="live"||!ready)return;
  const prior=new Map(old.map(j=>[j.id,j]));
  for(const j of records){
    const prev=prior.get(j.id),room=roomFor(j);
    if(!prev||prev.stage!==j.stage||prev.round!==j.round||prev.gate!==j.gate||JSON.stringify(prev.reviews)!==JSON.stringify(j.reviews)){
      observedEvent(room,j,issue(j)+" · "+label(j.stage)+(j.round?" · round "+j.round:""));
    }
    if(!prev)continue;
    const rolesBefore=prev.agent_cost_usd,rolesNow=j.agent_cost_usd;
    if(rolesBefore && rolesNow){
      for(const [role,value] of Object.entries(rolesNow)){
        const delta=value-(rolesBefore[role]||0);
        if(delta<=0)continue;
        const owner=Object.keys(instruments).find(k=>instruments[k].roles.includes(role));
        observedEvent(owner||room,j,issue(j)+" · "+role+" +"+observedCost(delta),"cost");
      }
    }else if(Number.isFinite(prev.cost_usd)&&Number.isFinite(j.cost_usd)&&j.cost_usd>prev.cost_usd){
      observedEvent(room,j,issue(j)+" · job cost +"+observedCost(j.cost_usd-prev.cost_usd),"cost");
    }
  }
}
function hubPoint(){return artwork[theme]?.hub||[50,theme==="terminal"?49:50]}
function bindRoomTip(b,room){
  const show=()=>{
    if(!artwork[theme])return;
    const tip=$("room-tip"),i=rooms.indexOf(room),[x,y]=artwork[theme].screens[i];
    tip.textContent=room.name+" · Inspect screen";tip.style.left=x+"%";tip.style.top=y+"%";
    tip.style.setProperty("--room",room.color);tip.hidden=false;
  };
  const hide=()=>{$("room-tip").hidden=true};
  b.onpointerenter=show;b.onpointerleave=hide;b.onfocus=show;b.onblur=hide;
}
function layoutInstruments(){
  const photo=artwork[theme],hub=hubPoint();
  $("hub").style.left=hub[0]+"%";$("hub").style.top=hub[1]+"%";
  $("room-tip").hidden=true;
  rooms.forEach((room,i)=>{
    const b=$("stations").children[i];
    b.classList.toggle("photo-room",!!photo);
    b.style.clipPath=photo?"polygon("+photo.zones[i].map(([x,y])=>x+"% "+y+"%").join(",")+")":"";
    b.setAttribute("aria-haspopup","dialog");
  });
}
function updateFlowStatus(){
  const msg=$("flow-status"); if(!msg)return;
  if(source==="example"){
    msg.textContent="Recorded replay"+(lastReplay?" · "+(lastReplay.kind==="cost"?lastReplay.summary:lastReplay.role+" · "+lastReplay.id.split("-")[0]+"/"+lastReplay.path):"");
  }else{
    const event=liveEvents[0];
    msg.textContent=connected?(event?"Latest update · "+event.summary:"Monitoring · waiting for a job or cost change"):"Live signal unavailable";
  }
  if(watched&&$("monitor").open)renderMonitor();
}
function routeFor(room,stage){
  const i=rooms.findIndex(r=>r.id===room),hub=hubPoint();
  if(artwork[theme])return artwork[theme].routes[i];
  if(theme==="station"){
    const s=sectors.find(s=>s.stages.includes(stage))||sectors[[0,1,2,3][i]];
    return [[s.x,s.y],hub];
  }
  const [x,y]=worlds[theme].points[i];
  return [[x,y-4],[x+(50-x)*.44,y+(theme==="atlas"?3:-4)],hub];
}
function along(points,t){
  const lengths=points.slice(1).map(([x,y],i)=>Math.hypot(x-points[i][0],(y-points[i][1])*.5625));
  let dist=Math.max(0,Math.min(1,t))*lengths.reduce((a,b)=>a+b,0);
  for(let i=0;i<lengths.length;i++){
    if(dist<=lengths[i]||i===lengths.length-1){
      const f=dist/lengths[i];return points[i].map((v,d)=>v+(points[i+1][d]-v)*f);
    }
    dist-=lengths[i];
  }
}
function paintFlow(){
  const c=$("flow"),g=c.getContext("2d");if(!g)return;
  const w=c.clientWidth,h=c.clientHeight;if(!w||!h)return;
  const dpr=Math.min(devicePixelRatio||1,2);
  if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr)}
  g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h);
  const [cx,cy]=hubPoint(),hx=cx*w/100,hy=cy*h/100;
  const sw=Math.max(1,w/850);
  g.lineCap="round";g.lineJoin="round";
  // A slow breathing core means the console is awake. Only event packets denote traffic.
  const pulse=(Math.sin(clockMs/800)+1)/2;
  g.strokeStyle="rgba(164,247,255,"+(.45+pulse*.25)+")";g.lineWidth=1.7*sw;
  g.beginPath();g.ellipse(hx,hy,(12+3*pulse)*sw,(5+2*pulse)*sw,0,0,Math.PI*2);g.stroke();
  if(source==="live"&&!connected)return;
  for(const sig of signals){
    const t=(clockMs-sig.start)/2200;if(t<0||t>1)continue;
    const route=routeFor(sig.room,sig.stage);
    const color=sig.kind==="cost"?"#ffdc81":rooms.find(r=>r.id===sig.room).color;
    g.strokeStyle=color;g.globalAlpha=.6*Math.sin(Math.PI*t);g.lineWidth=2*sw;g.beginPath();
    route.forEach(([x,y],i)=>i?g.lineTo(x*w/100,y*h/100):g.moveTo(x*w/100,y*h/100));g.stroke();
    for(let k=0;k<9;k++){
      const [x,y]=along(route,t-k*.015);g.globalAlpha=(1-k/10)*Math.min(1,(1-t)*12);g.fillStyle=k===0?"#fff":color;
      g.shadowBlur=k===0?12:4;g.shadowColor=color;g.beginPath();g.arc(x*w/100,y*h/100,(k===0?3.6:2.8)*sw,0,Math.PI*2);g.fill();
    }
    g.shadowBlur=0;g.globalAlpha=1;
  }
}
function frame(now){
  motionFrame=0;if(document.hidden||!visibleMap||paused||reduceMotion.matches)return;
  if(lastFrame && now-lastFrame<32){motionFrame=requestAnimationFrame(frame);return}
  clockMs+=lastFrame?Math.min(120,now-lastFrame):0;lastFrame=now;
  while(signals.length&&clockMs-signals[0].start>2200)signals.shift();
  if(source==="example"&&hasSnapshot&&clockMs>=nextReplay&&replayEvents.length){
    const e=replayEvents[replayIndex++%replayEvents.length];lastReplay=e;
    signals.push({...e,start:clockMs,kind:e.kind||"data"});nextReplay=clockMs+2400;updateFlowStatus();
  }
  paintFlow();motionFrame=requestAnimationFrame(frame);
}
function scheduleMotion(){
  cancelAnimationFrame(motionFrame);lastFrame=0;
  $("scene").classList.toggle("motion-off",paused||reduceMotion.matches);
  paintFlow();
  if(!paused&&!reduceMotion.matches&&!document.hidden&&visibleMap)motionFrame=requestAnimationFrame(frame);
}
function roleInfo(j,role){
  if(role==="builder")return j.agents?.builder;
  if(role.startsWith("reviewer-"))return j.agents?.reviewers?.[role.slice(9)];
}
function dutyStatus(j,role){
  if(role.startsWith("reviewer-") && j.stage==="review"){
    const reviewer=role.slice(9);
    if(!Object.hasOwn(j.agents?.reviewers||{},reviewer))return "";
    return j.reviews?.[reviewer]||"Awaiting review";
  }
  const assignments={intake:["intake","needs-info"],"spec-writer":["spec"],builder:["build","gate"],approver:["approve","merging","needs-human"]};
  return assignments[role]?.includes(j.stage)?label(j.stage):"";
}
function renderMonitor(){
  const r=rooms.find(r=>r.id===watched),info=instruments[watched],hub=!r;
  const candidates=hub?jobs:jobs.filter(j=>stageOf(r,j));
  const artifacts=source==="example"?(summaries.get(watched)||[]):[];
  const related=hub?jobs:jobs.filter(j=>candidates.includes(j)||artifacts.some(e=>e.id===j.id)||Object.keys(j.agent_cost_usd||{}).some(role=>info.roles.includes(role)));
  const out=document.createDocumentFragment();
  $("monitor-title").textContent=hub?"Orchestrator":r.name;
  $("monitor-mode").textContent=source==="example"?"Recorded run":connected?"Live monitor":"Live signal unavailable";
  const sub=text=>out.append(element("p",text,"monitor-sub"));
  if(info)sub(info.duty);
  const stats=element("div",undefined,"monitor-stats");
  function metric(title,value){const cell=element("div");cell.append(element("small",title),element("strong",value));stats.append(cell)}
  metric(hub?"Tracked jobs":"In this room",hasSnapshot?candidates.length:"—");
  const measured=related.flatMap(j=>Object.entries(j.agent_cost_usd||{}).filter(([role])=>info?.roles.includes(role)));
  if(hub)metric("Run cost",hasSnapshot&&jobs.every(j=>Number.isFinite(j.cost_usd))?cost(jobs.reduce((sum,j)=>sum+j.cost_usd,0)):"Unavailable");
  else metric("Attributed agent cost",measured.length?observedCost(measured.reduce((sum,[,n])=>sum+n,0)):"Unreported");
  out.append(stats);
  if(info){
    out.append(element("h3","Agents"));
    for(const role of info.roles){
      const row=element("div",undefined,"agent-line");
      const models=[...new Set(related.map(j=>roleInfo(j,role)).filter(Boolean))];
      const agentCosts=measured.filter(([key])=>key===role);
      row.append(element("b",role),element("span",models.join(", ")),element("span",agentCosts.length?observedCost(agentCosts.reduce((s,[,n])=>s+n,0)):"Cost unreported"));
      const work=candidates.map(j=>{const state=dutyStatus(j,role);return state?issue(j)+" · "+state:""}).filter(Boolean);
      const artifact=artifacts.filter(e=>e.role===role).at(-1);
      row.append(element("small",work.length?work.join(" / "):artifact?"Recorded · "+artifact.id.split("-")[0]+"/"+artifact.path:hasSnapshot?"No current assignment":"Awaiting job data"));
      out.append(row);
    }
  }
  out.append(element("h3",source==="example"?"Recorded activity":"Latest activity"));
  const latest=source==="example"?(lastReplay&&(hub||lastReplay.room===watched)?lastReplay:artifacts.at(-1)):liveEvents.find(e=>hub||e.room===watched);
  sub(latest?(latest.at?latest.at+" · ":"")+(latest.path?latest.path+" · ":"")+latest.summary:
    (candidates.length?candidates.map(j=>issue(j)+" "+label(j.stage)).join(" · "):"No current jobs in this room."));
  if(related.length){
    out.append(element("h3","Jobs and lifetime costs"));
    for(const j of related){
      const event=artifacts.filter(e=>e.id===j.id).at(-1);
      const b=button("",()=>openJob(j.id,event?.path||""),"monitor-job");
      b.dataset.job=j.id;b.append(element("b",issue(j)+" · "+label(j.stage)),element("strong",cost(j.cost_usd)),element("span",j.title));out.append(b);
    }
  }
  // Preserve the focused job when polling or the example replay updates this screen.
  const focusId=document.activeElement?.dataset.job;
  const body=$("monitor-body");body.replaceChildren(out);
  if(focusId && !$("dossier").open)Array.from(body.querySelectorAll("button")).find(b=>b.dataset.job===focusId)?.focus({preventScroll:true});
}
function openMonitor(id,anchor){
  watched=id;$("room-tip").hidden=true;
  const d=$("monitor"),bounds=$("scene").getBoundingClientRect(),photo=artwork[theme];
  const i=rooms.findIndex(r=>r.id===id);
  const [x,y]=i<0?hubPoint():photo?.screens[i]||worlds[theme].points[i];
  const px=bounds.left+bounds.width*x/100,py=bounds.top+bounds.height*y/100;
  d.style.setProperty("--screen-color",rooms[i]?.color||"#8cebf5");
  d.style.setProperty("--ox",px+"px");d.style.setProperty("--oy",py+"px");
  renderMonitor();d.showModal();
  const rect=d.getBoundingClientRect();
  d.style.setProperty("--origin-x",(px-rect.left)+"px");d.style.setProperty("--origin-y",(py-rect.top)+"px");
  d.addEventListener("close",()=>{watched="";anchor.focus({preventScroll:true})},{once:true});
}
function initInstruments(){
  $("hub").onclick=()=>openMonitor("orchestrator",$("hub"));
  $("monitor-close").onclick=()=>$("monitor").close();
  $("monitor").addEventListener("click",e=>{
    if(e.target!==$("monitor"))return;
    const b=e.target.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)e.target.close();
  });
  $("play-flow").onclick=()=>{
    paused=!paused;$("play-flow").textContent=paused?"Resume motion":"Pause motion";
    $("play-flow").setAttribute("aria-label",$("play-flow").textContent);scheduleMotion();
  };
  const preference=()=>{$("play-flow").hidden=reduceMotion.matches;scheduleMotion()};
  reduceMotion.addEventListener("change",preference);preference();
  document.addEventListener("visibilitychange",scheduleMotion);
  new IntersectionObserver(([entry])=>{visibleMap=entry.isIntersecting;scheduleMotion()}).observe($("scene"));
  new ResizeObserver(paintFlow).observe($("scene"));
}
