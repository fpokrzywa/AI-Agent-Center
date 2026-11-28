// Each vessel represents one factory job. Archived jobs keep their final stage.
const sectors = [
  {name:"Bridge", x:50,y:18, color:"#cdacff", stages:["intake","needs-info","spec"]},
  {name:"Fabricator",x:76,y:42,color:"#ffb071",stages:["build","gate"]},
  {name:"Review array",x:73,y:75,color:"#8bceff",stages:["review"]},
  {name:"Uplink",x:28,y:75,color:"#8ff4ce",stages:["approve","merging","needs-human"]},
  {name:"Dock",x:24,y:37,color:"#e8ca91",stages:["merged","rejected"]},
  {name:"Unassigned",x:49,y:88,color:"#b7b9d1",stages:[]}
];
const transmissions=[];
const sectorPage = new Map();
function clearTransmissions(){transmissions.length=0;sectorPage.clear()}
function recordTransmissions(next,prior,ready){
  if(!ready){
    next.forEach(j=>{
      if(j.started)transmissions.push({at:j.started,id:j.id,message:"Job started",issue:issue(j)});
      if(j.ended)transmissions.push({at:j.ended,id:j.id,message:"Run ended · "+label(j.stage),issue:issue(j)});
    });
  }else{
    const before=new Map(prior.map(j=>[j.id,j]));
    for(const j of next){
      const old=before.get(j.id);
      if(!old||old.stage!==j.stage||old.round!==j.round)transmissions.push({
        at:new Date().toISOString(),id:j.id,issue:issue(j),
        message:old ? label(j.stage)+" · round "+j.round : "First observed · "+label(j.stage)
      });
    }
  }
  transmissions.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  transmissions.splice(50);
}
function drawSectorGrid(g){
  g.fillStyle="#060d1c";g.fillRect(0,0,1000,563);
  g.strokeStyle="#143044";g.lineWidth=.75;
  const r=18;
  for(let col=0;col<40;col++)for(let row=-1;row<20;row++){
    const x=col*r*1.5,y=(row+(col%2)/2)*Math.sqrt(3)*r;
    g.beginPath();for(let i=0;i<6;i++){const a=i*Math.PI/3;const xx=x+r*Math.cos(a),yy=y+r*Math.sin(a);if(i)g.lineTo(xx,yy);else g.moveTo(xx,yy)}
    g.closePath();g.stroke();
  }
  let seed=713;
  for(let i=0;i<190;i++){
    seed=(1664525*seed+1013904223)>>>0;const x=seed%1000;
    seed=(1664525*seed+1013904223)>>>0;g.fillStyle=i%5===0?"#99c1d1":"#42576e";g.fillRect(x,seed%563,1.4,1.4);
  }
  g.strokeStyle="#294758";
  for(const radius of [70,154,222]){g.beginPath();g.arc(500,282,radius,0,Math.PI*2);g.stroke()}
  g.setLineDash([3,6]);
  for(const s of sectors.slice(0,5)){
    g.beginPath();g.moveTo(500,282);g.lineTo(s.x*10,s.y*5.625);g.stroke();
  }
  g.setLineDash([]);
  // Outline each destination even when no vessels occupy its sector.
  sectors.slice(0,5).forEach((s,i)=>{
    const x=s.x*10,y=s.y*5.625;
    g.save();g.translate(x,y);g.strokeStyle=s.color;
    for(const radius of [18,23]){
      g.globalAlpha=radius===18?.76:.3;g.beginPath();
      for(let n=0;n<6;n++){const a=(n+.5)*Math.PI/3;const px=radius*Math.cos(a),py=radius*Math.sin(a);if(n)g.lineTo(px,py);else g.moveTo(px,py)}
      g.closePath();g.stroke();
    }
    g.globalAlpha=.85;g.fillStyle=s.color;g.textAlign="center";g.font="bold 13px monospace";
    g.fillText(["BR","FB","RV","UP","DK"][i],0,5);
    g.restore();
  });
}
function vesselGroup(j){
  if(waiting.has(j.stage))return "Holding";
  if(active.has(j.stage))return "Under way";
  if(["merged","rejected"].includes(j.stage))return "Docked";
  return "Unassigned";
}
function renderFleet(){
  const total=jobs.reduce((sum,j)=>sum+(j.cost_usd??0),0);
  $("core-value").textContent=hasSnapshot&&jobs.every(j=>typeof j.cost_usd==="number")?cost(total):"–";
  $("vessels").replaceChildren();$("sector-labels").replaceChildren();
  sectors.forEach((s,index)=>{
    const group=jobs.filter(j=>(sectors.find(v=>v.stages.includes(j.stage))||sectors[5])===s);
    if(index===5&&!group.length)return;
    const tag=element("span",s.name,"sector-tag");
    tag.style.left=s.x+"%";tag.style.top=(s.y+7)+"%";tag.style.color=s.color;
    $("sector-labels").append(tag);
    const pages=Math.ceil(group.length/3);
    const page=Math.min(sectorPage.get(s.name)||0,Math.max(0,pages-1));
    const batch=group.slice(page*3,page*3+3);
    batch.forEach((j,i)=>{
      const offset=(i-(batch.length-1)/2);
      const b=button(issue(j),()=>openJob(j.id),"vessel "+(active.has(j.stage)?"flying":""));
      b.dataset.job=j.id;b.title=j.title+" · "+label(j.stage);b.setAttribute("aria-label","Inspect "+issue(j)+" "+j.title);
      b.style.setProperty("--ship",s.color);b.style.left=(s.x+offset*8.4)+"%";
      b.style.top=(s.y-Math.abs(offset)*5)+"%";$("vessels").append(b);
    });
    if(pages>1){
      const more=button((page+1)+"/"+pages,()=>{sectorPage.set(s.name,(page+1)%pages);renderFleet()},"more-ships");
      more.setAttribute("aria-label","Next vessels at "+s.name);more.style.left=s.x+"%";more.style.top=(s.y+14)+"%";$("vessels").append(more);
    }
  });
  $("ships").replaceChildren();
  for(const group of ["Under way","Holding","Docked","Unassigned"]){
    const members=jobs.filter(j=>vesselGroup(j)===group);
    if(!members.length)continue;
    $("ships").append(element("h3",group+" · "+members.length));
    for(const j of members){
      const b=button("",()=>openJob(j.id),"roster-job");b.dataset.job=j.id;
      b.append(element("b",issue(j)+"  "+label(j.stage)),element("small",cost(j.cost_usd)),element("span",j.title));$("ships").append(b);
    }
  }
  if(!jobs.length)$("ships").append(element("p",hasSnapshot?"No vessels in this run.":"Awaiting job data.","quiet"));
  $("comms-kind").textContent=source==="example"?"Recorded job events":"Observed job events";
  $("transmissions").replaceChildren(...transmissions.slice(0,7).map(e=>{
    const item=element("li"),date=new Date(e.at);
    const time=element("time",Number.isFinite(date.valueOf())?date.toLocaleTimeString():"");
    time.title=e.at;item.append(time,element("b",e.issue),element("span",e.message));return item;
  }));
  if(!transmissions.length)$("transmissions").append(element("li","Awaiting job events."));
}
document.getElementById("toggle-fleet").addEventListener("click",function(){
  const roster=document.getElementById("ships");roster.hidden=!roster.hidden;
  this.textContent=roster.hidden?"Show":"Hide";this.setAttribute("aria-expanded",String(!roster.hidden));
});
