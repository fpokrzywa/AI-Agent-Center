// Coordinates use a common map space so the HTML station controls match the artwork.
const rooms = [
  { id:"planning", name:"Planning", color:"#89deaf", stages:["intake","needs-info","spec"] },
  { id:"build", name:"Build bay", color:"#ffba78", stages:["build","gate"] },
  { id:"review", name:"Review lab", color:"#d8a3ff", stages:["review"] },
  { id:"command", name:"Command", color:"#90c5ff", stages:["approve","merging","needs-human","merged","rejected"] }
];
const worlds = {
  deck:{button:"Deck",name:"Operations deck", points:[[27,38],[71,31],[26,75],[78,65]]},
  studio:{button:"Studio",name:"Daylight studio", points:[[75,37],[25,34],[23,77],[78,74]]},
  terminal:{button:"Terminal",name:"Signal terminal", points:[[23,38],[74,38],[24,80],[75,80]]},
  atlas:{button:"Atlas",name:"Factory archipelago", points:[[27,37],[69,34],[33,76],[77,69]]},
  arcade:{button:"Arcade",name:"Neon circuit", points:[[25,37],[75,37],[25,80],[75,80]]},
  station:{button:"Station",name:"Orbital station",points:[[25,37],[75,37],[25,80],[75,80]]}
};
function drawWorld(theme) {
  const c = document.getElementById("world");
  const w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  c.width = Math.round(w*dpr); c.height = Math.round(h*dpr);
  const g = c.getContext("2d");
  if (!g) return;
  g.scale(c.width/1000,c.height/562.5);
  if (theme === "deck" || theme === "studio") return;
  if (theme === "station") { drawSectorGrid(g); return }
  const points = worlds[theme].points.map(([x,y])=>[x*10,y*5.625-20]);
  function path(coords, fill, stroke, width=1, close=true) {
    g.beginPath(); coords.forEach(([x,y],i)=>i ? g.lineTo(x,y) : g.moveTo(x,y));
    if (close) g.closePath();
    if (fill) { g.fillStyle=fill; g.fill() }
    if (stroke) { g.strokeStyle=stroke; g.lineWidth=width; g.stroke() }
  }
  function ellipse(x,y,rx,ry,fill,stroke,width=1) {
    g.beginPath(); g.ellipse(x,y,rx,ry,0,0,Math.PI*2);
    if(fill){ g.fillStyle=fill; g.fill() }
    if(stroke){ g.strokeStyle=stroke; g.lineWidth=width; g.stroke() }
  }
  function rect(x,y,w,h,color) { g.fillStyle=color; g.fillRect(x,y,w,h) }
  let seed=2047;
  function random(){ seed=(1664525*seed+1013904223)>>>0; return seed/4294967296 }
  function block(x,y,s,height,top,left,right) {
    path([[x-s,y],[x,y+s*.46],[x,y+s*.46-height],[x-s,y-height]],left);
    path([[x,y+s*.46],[x+s,y],[x+s,y-height],[x,y+s*.46-height]],right);
    path([[x-s,y-height],[x,y-s*.46-height],[x+s,y-height],[x,y+s*.46-height]],top);
  }
  if(theme==="atlas"){
    rect(0,0,1000,563,"#acc9b9");
    for(let i=0;i<800;i++){const x=random()*1000,y=random()*563;path([[x,y],[x+3,y+1],[x+8,y]],null,"#86ac9f",1,false)}
    const coast=[[40,171],[92,110],[177,129],[238,77],[339,62],[419,92],[472,70],[546,93],[607,56],[725,78],[770,52],[873,98],[851,141],[926,184],[883,228],[935,298],[886,337],[900,389],[821,421],[793,469],[703,453],[653,493],[563,467],[509,496],[432,472],[348,487],[300,455],[227,480],[193,433],[120,419],[145,365],[95,323],[111,279],[62,237]];
    path(coast.map(([x,y])=>[x+3,y+9]),"#7a9d8a","#8db2a7",13);
    path(coast,"#e4d59d","#f7e9bb",8);
    g.save();g.clip();
    for(let i=0;i<1200;i++) {const x=random()*1000,y=random()*563; rect(x,y,random()*3+1,1,"#c4b988")}
    for(let i=0;i<110;i++){
      const x=random()*950,y=random()*530;
      if(points.some(([a,b])=>Math.abs(a-x)<66&&Math.abs(b-y)<42))continue;
      if(i%3===0){path([[x-13,y],[x,y-23],[x+17,y]],"#c6aa79","#897752");path([[x,y-23],[x+3,y-6],[x+17,y]],"#a58e61")}
      else {rect(x-1,y-3,3,6,"#806e46");path([[x-6,y],[x,y-14],[x+7,y]],"#7c9565","#6c835a")}
    }
    g.restore();
    g.setLineDash([6,7]);
    for(const [x,y] of points)path([[x,y],[x+(500-x)*.42,y+18],[500,279]],null,"#956849",3,false);
    g.setLineDash([]);
    points.forEach(([x,y],i)=>{
      ellipse(x,y,48,14,"#b6ae79");
      for(const dx of [-23,3,24]){
        const z=dx===3?27:17, by=y+dx*.12;
        rect(x+dx-10,by-z,21,z,"#e9d5a5");
        path([[x+dx-15,by-z],[x+dx,by-z-16],[x+dx+15,by-z]],["#68875d","#ac6741","#7c7090","#617c8b"][i],"#735f46",2);
        rect(x+dx-3,by-10,6,10,"#6c5842");
      }
    });
    ellipse(500,279,17,17,"#ead7a7","#826d4d",3);
    path([[500,263],[505,279],[500,295],[495,279]],"#a25f41","#785234");
  } else if(theme==="terminal"){
    rect(0,0,1000,563,"#071811");
    for(let x=0;x<1000;x+=25)for(let y=0;y<563;y+=25)rect(x,y,2,2,"#375c44");
    points.forEach(([x,y],i)=>{
      const color=["#8ade9a","#d5c879","#a6c0a5","#77caaa"][i];
      for(const offset of [-6,0,6]) path([[x,y+offset],[x+(500-x)*.45,y+offset],[500+offset,275+offset]],null,"#497758",2,false);
      path([[x-96,y-68],[x-75,y-88],[x+92,y-88],[x+92,y+30],[x-96,y+30]],"#10291e",color,2);
      for(let n=0;n<3;n++){
        const sx=x-63+n*43;
        rect(sx,y-64,31,58,"#1d3e2e");
        for(let k=0;k<6;k++){rect(sx+3,y-59+k*8,24,4,"#375842");rect(sx+5,y-59+k*8,4,2,color)}
      }
    });
    for(const r of [49,37,23,9])ellipse(500,275,r,r,"#102c1f","#91cc97",2);
  } else {
    const sky=g.createLinearGradient(0,0,0,563);sky.addColorStop(0,"#281946");sky.addColorStop(.49,"#62346c");sky.addColorStop(1,"#25254f"); g.fillStyle=sky;g.fillRect(0,0,1000,563);
    for(let i=0;i<95;i++)rect(random()*1000,random()*270,2+random()*2,2,"#d5bafa");
    ellipse(500,142,66,66,"#ffb58c");
    for(let i=0;i<7;i++)rect(430,147+i*8,140,2+i/2,"#59305d");
    const ridge=[[0,265]]; for(let x=0;x<=1000;x+=32)ridge.push([x,195+random()*46]); ridge.push([1000,280],[0,280]);path(ridge,"#393056");
    rect(0,265,1000,300,"#262047");
    for(let x=-1200;x<2200;x+=115)path([[500,185],[x,563]],null,"#604075",1,false);
    for(let y=268;y<565;y+=(y-255)*.29+2)rect(0,y,1000,1,"#755080");
    points.forEach(([x,y],i)=>{
      const color=["#a9efc7","#ffb482","#db9dfc","#93d9ff"][i];
      block(x,y,85,17,color,"#573868","#3d345d");block(x,y-19,68,6,"#645479","#735d91","#504168");
      block(x,y-36,27,28,color,"#9276ae","#675884");
      rect(x-15,y-80,30,17,"#261d40"); rect(x-10,y-75,5,5,color);rect(x+6,y-75,5,5,color);
      block(x-31,y-21,8,17,color,"#7f6296","#4f486c");block(x+31,y-21,8,17,color,"#7f6296","#4f486c");
    });
  }
}
