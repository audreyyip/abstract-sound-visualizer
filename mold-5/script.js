// ---- Constants (tweak here) ----
const FFT_SIZE = 2048, MAX_HZ = 12000, NG = 102;           // ~102 groups of 5 bins
const ZONE_SPLIT = { low: 0.25, mid: 0.40 };                // high = remainder
const ZONES = { low:{gain:1.0,size:110}, mid:{gain:1.4}, high:{gain:2.4,size:6} };
const COLORS = { low:['#1A3E91','#8951B6'], mid:['#37B7C3','#85BB4F'], high:['#FFAB5B','#FF6BBD'] };
const SIM = 2, NUM_MOLDS = 3600;                            // sim cell = 2px

const $ = id => document.getElementById(id);
const el = { sens:$('sens'), bg:$('bg'), bgc:$('bgc'), cstyle:$('cstyle'), hpos:$('hpos'), status:$('status'), hud:$('hud'), play:$('play') };
const NL = Math.round(NG*ZONE_SPLIT.low), NM = Math.round(NG*ZONE_SPLIT.mid), NH = NG-NL-NM;

// ---- Audio ----
let actx, analyser, freq, srcNode, micStream, audioEl;
function ensureAudio(){
  if (actx) { actx.resume(); return; }
  actx = new (window.AudioContext||window.webkitAudioContext)();
  analyser = actx.createAnalyser();
  analyser.fftSize = FFT_SIZE; analyser.smoothingTimeConstant = 0.8;
  freq = new Uint8Array(analyser.frequencyBinCount);
}
function stopSource(){
  if (audioEl) { audioEl.pause(); audioEl = null; }
  if (srcNode) { try{srcNode.disconnect();}catch(e){} srcNode = null; }
  if (micStream) { micStream.getTracks().forEach(t=>t.stop()); micStream = null; }
  el.play.disabled = true;
}
$('file').addEventListener('change', e=>{
  const f = e.target.files[0]; if(!f) return;
  ensureAudio(); stopSource();
  audioEl = new Audio(URL.createObjectURL(f));
  srcNode = actx.createMediaElementSource(audioEl);
  srcNode.connect(analyser); analyser.connect(actx.destination);   // file is heard
  audioEl.play(); el.play.disabled = false; el.play.textContent = 'Pause';
  el.status.textContent = 'Playing ' + f.name;
});
$('mic').addEventListener('click', async ()=>{
  ensureAudio(); stopSource();
  try{
    micStream = await navigator.mediaDevices.getUserMedia({audio:true});
    srcNode = actx.createMediaStreamSource(micStream);
    try{analyser.disconnect();}catch(e){}                          // mic is analysed, never played back
    srcNode.connect(analyser);
    el.status.textContent = 'Listening to the microphone.';
  }catch(err){ el.status.textContent = 'Microphone unavailable. Try localhost or https, and allow access.'; }
});
el.play.addEventListener('click', ()=>{
  if(!audioEl) return;
  if(audioEl.paused){ audioEl.play(); el.play.textContent='Pause'; } else { audioEl.pause(); el.play.textContent='Play'; }
});
el.bg.addEventListener('change', ()=>{ el.bgc.style.display = el.bg.value==='custom' ? 'inline-block':'none'; });

// ---- Analysis state ----
const vals = new Float32Array(NG), delta = new Float32Array(NG);
const lvl = {low:0, mid:0, high:0};
let loudS=0, fast=0, slow=0, inten=0, lastShift=0, lastDrop=0;
let sensorAngle=25, angleTarget=25, sensorDist=14, speedMul=1, moldR=1;

function analyse(){
  const sens = +el.sens.value;
  const live = analyser && actx.state==='running';
  if (live) analyser.getByteFrequencyData(freq);
  const step = MAX_HZ/NG/(actx ? actx.sampleRate/FFT_SIZE : 23.44);
  const sum=[0,0,0]; let flux=0, fluxLow=0;
  for (let g=0; g<NG; g++){
    const zi = g<NL?0 : g<NL+NM?1 : 2, zn = ['low','mid','high'][zi];
    let raw = 0;
    if (live){
      const b0=Math.floor(g*step), b1=Math.max(b0+1,Math.floor((g+1)*step)); let s=0;
      for(let b=b0;b<b1;b++) s+=freq[b];
      raw = Math.min(1, s/(b1-b0)/255*ZONES[zn].gain*sens);
    }
    const old=vals[g], nv=old+(raw-old)*(raw>old?0.4:0.12);
    delta[g]=nv-old; vals[g]=nv; sum[zi]+=nv;
    if (delta[g]>0){ flux+=delta[g]; if(zi===0) fluxLow+=delta[g]; }
  }
  lvl.low=sum[0]/NL; lvl.mid=sum[1]/NM; lvl.high=sum[2]/NH;
  const dt=Math.min(0.1,deltaTime/1000), now=millis();
  const loud=(lvl.low+lvl.mid+lvl.high)/3;
  loudS+=(loud-loudS)*0.08;
  fast+=(loud-fast)*(1-Math.exp(-dt/0.4));       // recent loudness
  slow+=(loud-slow)*(1-Math.exp(-dt/2.5));       // ~5 second window
  const change=fast-slow;
  if (Math.abs(change)>0.3 && now-lastShift>900){ // sudden rise or fall
    lastShift=now;
    angleTarget = change>0 ? random(42,85) : random(10,28);
  }
  angleTarget += (28-angleTarget)*0.004;           // drift back to rest over a few seconds
  sensorAngle += (angleTarget-sensorAngle)*0.06;
  sensorDist  += (lerp(6,44,loudS)-sensorDist)*0.08; // loud = wide, quiet = narrow
  const target = constrain(loud*0.6 + flux/NG*6, 0, 1);
  inten += (target-inten)*0.03;
  speedMul = lerp(0.6,3.4,inten);                   // intense = faster
  moldR += (lerp(0.5,2.4,constrain(lvl.mid*1.3,0,1))-moldR)*0.1;
  if (fluxLow>0.35 && now-lastDrop>450){ lastDrop=now; drop(); }
}

// ---- Mold (mid bins) ----
let GW, GH, trail, tmp, offc, octx, img, molds=[];
function initSim(){
  GW=Math.ceil(width/SIM); GH=Math.ceil(height/SIM);
  trail=new Float32Array(GW*GH); tmp=new Float32Array(GW*GH);
  offc=document.createElement('canvas'); offc.width=GW; offc.height=GH;
  octx=offc.getContext('2d'); img=octx.createImageData(GW,GH);
  molds=[];
  for(let i=0;i<NUM_MOLDS;i++){
    const m=i%NM;
    molds.push({g:NL+m, th:random(0.03,0.55), x:((m+0.5)/NM*GW+random(-GW*0.08,GW*0.08)+GW)%GW, y:random(GH), h:random(TWO_PI)});
  }
}
const wrap=(n,w)=>((Math.floor(n)%w)+w)%w;
function stepSim(){
  const sa=sensorAngle*Math.PI/180, rot=constrain(sa,0.35,0.9), d=sensorDist;
  const S=(x,y,a)=>trail[wrap(y+Math.sin(a)*d,GH)*GW+wrap(x+Math.cos(a)*d,GW)];
  const rr=moldR>1.6?2:moldR>1?1:0;
  for(const m of molds){
    const v=vals[m.g]; if(v<m.th) continue;          // fixed threshold = density
    const sp=speedMul*(0.6+v);
    m.x=(m.x+Math.cos(m.h)*sp+GW)%GW; m.y=(m.y+Math.sin(m.h)*sp+GH)%GH;
    const f=S(m.x,m.y,m.h), l=S(m.x,m.y,m.h-sa), r=S(m.x,m.y,m.h+sa);
    if(f>l&&f>r){} else if(f<l&&f<r) m.h+=(Math.random()<0.5?rot:-rot);
    else if(l>r) m.h-=rot; else if(r>l) m.h+=rot;
    const cx=Math.floor(m.x), cy=Math.floor(m.y), dep=0.5+v;
    for(let oy=-rr;oy<=rr;oy++) for(let ox=-rr;ox<=rr;ox++){
      const i=wrap(cy+oy,GH)*GW+wrap(cx+ox,GW); trail[i]=Math.min(3,trail[i]+dep*(rr?0.6:1));
    }
  }
  // diffuse + decay
  for(let y=0;y<GH;y++){ const o=y*GW; for(let x=0;x<GW;x++){
    tmp[o+x]=(trail[o+Math.max(0,x-1)]+trail[o+x]+trail[o+Math.min(GW-1,x+1)])/3; } }
  for(let y=0;y<GH;y++){ const o=y*GW, u=Math.max(0,y-1)*GW, dn=Math.min(GH-1,y+1)*GW;
    for(let x=0;x<GW;x++){ const b=(tmp[u+x]+tmp[o+x]+tmp[dn+x])/3; trail[o+x]=(trail[o+x]*0.4+b*0.6)*0.94; } }
}
function renderSim(bg, dark){
  const col=lerpColor(C.mid[0],C.mid[1],constrain(lvl.mid*1.4,0,1)).levels, px=img.data;
  for(let i=0,p=0;i<trail.length;i++,p+=4){
    const t=Math.min(1,trail[i]*0.7), w=dark? t*t*t*0.55 : -t*t*0.35;
    for(let c=0;c<3;c++){
      const k = col[c]+(dark?(255-col[c])*w:col[c]*w);
      px[p+c]=bg[c]*(1-t)+k*t;
    }
    px[p+3]=255;
  }
  octx.putImageData(img,0,0);
  drawingContext.imageSmoothingEnabled=true;
  drawingContext.drawImage(offc,0,0,width,height);
}

// ---- Highs: dots and lines in clusters ----
let marks=[], clusters=[], circles=[], C;
function initShapes(){
  C={}; for(const k in COLORS) C[k]=COLORS[k].map(h=>color(h));
  clusters=Array.from({length:6},()=>({x:random(),y:random(),tx:random(),ty:random(),next:0}));
  marks=[];
  for(let j=0;j<NH*2;j++) marks.push({g:NL+NM+(j>>1), th:random(0.04,0.5), line:j%2===1, c:j%6,
    ox:randomGaussian(0,60), oy:randomGaussian(0,45), fy:random(0.08,0.92), ang:random(TWO_PI), x:random(width), y:random(height), a:0, s:0});
  circles=[];
  for(let i=0;i<NL;i++) circles.push({g:i, th:random(0.03,0.5), fy:random(0.2,0.82), x:random(width), y:random(height), vx:0, vy:0, s:0, a:0});
}
function drawHighs(){
  const now=millis(), wander=el.hpos.value==='wander';
  for(const c of clusters) if(now>c.next){ c.next=now+random(3000,6500); c.tx=random(0.05,0.95); c.ty=random(0.08,0.92); }
  for(const c of clusters){ c.x+=(c.tx-c.x)*0.012; c.y+=(c.ty-c.y)*0.012; }
  for(const m of marks){
    const v=vals[m.g], on=v>m.th;
    m.a+=((on?constrain(v*1.6,0,1):0)-m.a)*(on?0.25:0.06);   // cluster in, then fade out
    if(m.a<0.02) continue;
    let hx,hy;
    if(wander){ const c=clusters[m.c]; hx=c.x*width+m.ox; hy=c.y*height+m.oy; }
    else { hx=((m.g-NL-NM+0.5)/NH)*width+m.ox*0.3; hy=m.fy*height+m.oy*0.5; }
    m.x+=(hx-m.x)*0.04; m.y+=(hy-m.y)*0.04;
    const col=lerpColor(C.high[0],C.high[1],v); col.setAlpha(m.a*230);
    if(m.line){ const L=10+v*45; stroke(col); strokeWeight(1.5+v*1.5); strokeCap(ROUND);
      line(m.x,m.y,m.x+Math.cos(m.ang)*L,m.y+Math.sin(m.ang)*L); }
    else { noStroke(); fill(col); circle(m.x,m.y,ZONES.high.size*(0.6+v*1.8)); }
  }
}

// ---- Lows: circles that pop and expand on bass drops ----
function drop(){
  const cx=random(width*0.2,width*0.8), cy=random(height*0.25,height*0.75);
  for(const c of circles){
    c.x=cx+random(-12,12); c.y=cy+random(-12,12);
    const a=random(TWO_PI), sp=random(9,22)*(0.5+lvl.low); c.vx=Math.cos(a)*sp; c.vy=Math.sin(a)*sp;
  }
}
function drawCircles(){
  const glow=el.cstyle.value==='glow';
  for(const c of circles){
    const v=vals[c.g], on=v>c.th, hx=((c.g+0.5)/NL)*width, hy=c.fy*height;
    c.vx*=0.9; c.vy*=0.9; c.x+=c.vx+(hx-c.x)*0.015; c.y+=c.vy+(hy-c.y)*0.015;
    const target=on?Math.max(4,ZONES.low.size*v):0;
    c.s+=(target-c.s)*(target>c.s?0.3:0.07);               // grows fast, shrinks away slowly
    c.a+=((on?1:0)-c.a)*0.12;
    if(c.s<1||c.a<0.03) continue;
    const col=lerpColor(C.low[0],C.low[1],v); col.setAlpha(c.a*210);
    drawingContext.shadowBlur=glow?c.s*0.9:0; drawingContext.shadowColor=col.toString();
    noStroke(); fill(col); circle(c.x,c.y,c.s);
  }
  drawingContext.shadowBlur=0;
}

// ---- p5 ----
function setup(){
  createCanvas(windowWidth,windowHeight); pixelDensity(1);
  initShapes(); initSim();
}
function windowResized(){ resizeCanvas(windowWidth,windowHeight); initSim(); }
function draw(){
  const hex=el.bg.value==='custom'?el.bgc.value:el.bg.value;
  const bg=color(hex).levels, dark=(bg[0]*0.3+bg[1]*0.59+bg[2]*0.11)<128;
  analyse(); stepSim(); renderSim(bg,dark);
  drawHighs(); drawCircles();
  if(!analyser){ noStroke(); fill(dark?255:20,150); textAlign(CENTER,CENTER); textSize(16);
    text('Upload audio or start the microphone to begin',width/2,height/2); }
  el.hud.textContent=`angle ${sensorAngle.toFixed(0)}°  dist ${(sensorDist*SIM).toFixed(0)}px  speed ${speedMul.toFixed(1)}x  radius ${moldR.toFixed(1)}`;
}
