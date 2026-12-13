// Visual engine (your original script). The panel (ui.js) writes every setting into S;
// this file reads S where it used to read el.<control>.value.

// ---- Constants (tweak here) ----
const FFT_SIZE = 2048, MAX_HZ = 12000, NG = 102;           // ~102 groups of 5 bins
// ZONE_SPLIT now comes from the panel: S.zoneLow and S.zoneMid (high = remainder)
const ZONES = { low:{gain:1.0,size:110}, mid:{gain:1.4}, high:{gain:2.4,size:6} };
const COLORS = { low:['#1A3E91','#8951B6'], mid:['#37B7C3','#85BB4F'], high:['#FFAB5B','#FF6BBD'] };
const SIM = 2, NUM_MOLDS = 3600;                            // sim cell = 2px

let NL, NM, NH, zoneKey = '';
function computeZones(){
  const lo = S.zoneLow, mid = Math.min(S.zoneMid, 0.95 - lo);
  NL = Math.max(1, Math.round(NG*lo)); NM = Math.max(1, Math.round(NG*mid)); NH = Math.max(1, NG-NL-NM);
  zoneKey = S.zoneLow + '|' + S.zoneMid;
}
const byId = id => document.getElementById(id);

// ---- Audio ----
// Same routing as before (file is heard, mic is analysed only), wrapped in AV so the panel's
// Upload / Microphone buttons and the play, skip and scrub controls can drive it.
let actx, analyser, freq, srcNode, micStream, fileNode;
const audioEl = new Audio();                     // one player element, reused for every upload
const AV = window.AV = { audio: audioEl, mode: 'none', url: null };

function ensureAudio(){
  if (actx) { actx.resume(); return; }
  actx = new (window.AudioContext||window.webkitAudioContext)();
  analyser = actx.createAnalyser();
  analyser.fftSize = FFT_SIZE; analyser.smoothingTimeConstant = 0.8;
  freq = new Uint8Array(analyser.frequencyBinCount);
  fileNode = actx.createMediaElementSource(audioEl);
}
function stopSource(){
  audioEl.pause();
  if (fileNode) { try{fileNode.disconnect();}catch(e){} }
  if (srcNode) { try{srcNode.disconnect();}catch(e){} srcNode = null; }
  if (micStream) { micStream.getTracks().forEach(t=>t.stop()); micStream = null; }
  try{analyser.disconnect();}catch(e){}
  AV.mode = 'none';
}
AV.loadFile = async (f) => {
  ensureAudio(); stopSource();
  if (AV.url) URL.revokeObjectURL(AV.url);
  AV.url = URL.createObjectURL(f);
  audioEl.src = AV.url;
  fileNode.connect(analyser); analyser.connect(actx.destination);   // file is heard
  AV.mode = 'file';
  await actx.resume(); await audioEl.play();
};
AV.useMic = async () => {
  ensureAudio();
  const stream = await navigator.mediaDevices.getUserMedia({audio:true});
  stopSource();
  micStream = stream;
  srcNode = actx.createMediaStreamSource(micStream);
  srcNode.connect(analyser);                                          // mic is analysed, never played back
  AV.mode = 'mic';
};
AV.stopMic = () => {
  stopSource();
  if (audioEl.src) { fileNode.connect(analyser); analyser.connect(actx.destination); AV.mode = 'file'; }  // back to the loaded track, paused
};
AV.toggle = async () => {
  if (AV.mode !== 'file') return;
  await actx.resume();
  if (audioEl.paused) audioEl.play(); else audioEl.pause();
};
AV.seek = (t) => { const d = audioEl.duration; if (isFinite(d)) audioEl.currentTime = Math.max(0, Math.min(d - 0.05, t)); };
AV.skip = (s) => AV.seek(audioEl.currentTime + s);

// ---- Analysis state ----
const vals = new Float32Array(NG), delta = new Float32Array(NG);
const lvl = AV.levels = {low:0, mid:0, high:0};   // the panel's card meters read these
let loudS=0, fast=0, slow=0, inten=0, lastShift=0, lastDrop=0;
let sensorAngle=25, angleTarget=25, sensorDist=14, speedMul=1, moldR=1;
let bassLvl=0, bassAvg=0, nextBassOk=0;

function analyse(){
  const sens = S.sensitivity;
  analyser && (analyser.smoothingTimeConstant = S.smoothing);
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
      raw = Math.min(1, s/(b1-b0)/255*ZONES[zn].gain*S[zn+'Gain']*sens);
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

  // ---- bass triggering: lowest 3 groups (~0-350 Hz) ----
  bassLvl = (vals[0]+vals[1]+vals[2])/3;
  bassAvg += (bassLvl-bassAvg)*0.02;
  const bassHit = (Math.max(0,delta[0])+Math.max(0,delta[1])+Math.max(0,delta[2]))/3;
  const chance = S.lowChance;
  if (bassHit>0.12 && bassLvl>0.4 && bassLvl>bassAvg*1.5 && now-lastDrop>700){   // real drop: always a firework
    lastDrop=now; nextBassOk=now+random(120,500); spawnBass(true);
  } else if (bassHit>0.03 && bassLvl>0.15 && now>nextBassOk){                     // normal hit: only sometimes
    nextBassOk = now + random(80,650);                // irregular gap, so hits don't line up into a rhythm
    if (random()<chance) spawnBass(false);
  } else if (bassLvl>0.25 && now>nextBassOk && random()<chance*0.012){            // rare stray circle between hits
    nextBassOk = now + random(200,900); spawnBass(false);
  }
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

// ---- Highs: free-moving dots and lines ----
// Each mark lives its own short cycle: appear near a drifting "gathering point",
// get pulled in and swirl with others, then break away and scatter, then fade.
// Gathering points are born and die at random, so groups form and dissolve in new places.
let marks=[], attractors=[], circles=[], C;
function initShapes(){
  C={}; for(const k in COLORS) C[k]=COLORS[k].map(h=>color(h));
  attractors=[];
  marks=[];
  for(let j=0;j<NH*2;j++) marks.push({
    g:NL+NM+(j>>1), th:random(0.04,0.5), line:j%2===1,
    seed:random(1000), swirl:random()<0.5?-1:1, fy:random(0.08,0.92),
    x:0, y:0, vx:0, vy:0, ang:random(TWO_PI), a:0,
    active:false, born:0, life:1, gatherEnd:0.5, loner:false, att:null });
  circles=[];
}
function newAttractor(now){
  return { x:random(0.1,0.9)*width, y:random(0.12,0.88)*height, vx:0, vy:0,
           seed:random(1000), born:now, life:random(2500,7000), alive:true };
}
function updateAttractors(now, drift){
  for(let i=attractors.length-1;i>=0;i--){
    const a=attractors[i];
    if(now-a.born>a.life){ a.alive=false; attractors.splice(i,1); }
  }
  const want = 2 + Math.round(lvl.high*4);           // louder highs = more groups at once
  if (attractors.length<1 || (attractors.length<want && random()<0.025)) attractors.push(newAttractor(now));
  const t=now*0.00015;
  for(const a of attractors){
    const ang=noise(a.seed, t)*TWO_PI*2;               // wandering, curving path
    a.vx+=(Math.cos(ang)*1.3*drift-a.vx)*0.03;
    a.vy+=(Math.sin(ang)*1.3*drift-a.vy)*0.03;
    if(a.x<width*0.06) a.vx+=0.08; if(a.x>width*0.94) a.vx-=0.08;
    if(a.y<height*0.08) a.vy+=0.08; if(a.y>height*0.92) a.vy-=0.08;
    a.x+=a.vx; a.y+=a.vy;
  }
}
function spawnMark(m, now, wander, spread, lifeMax){
  m.active=true; m.born=now; m.a=0;
  m.life=random(0.45,1)*lifeMax*1000;
  m.gatherEnd=random(0.25,0.7);                       // each mark leaves its group at a different moment
  m.loner=random()<0.18;                              // some just drift in the open
  m.att=random(attractors);
  const sc=60+spread*90;
  if (m.loner){ m.x=random(width); m.y=random(height); }
  else if (wander){ m.x=m.att.x+randomGaussian(0,sc); m.y=m.att.y+randomGaussian(0,sc); }
  else { m.x=((m.g-NL-NM+0.5)/NH)*width+randomGaussian(0,20); m.y=m.fy*height+randomGaussian(0,sc*0.6); }
  const a=random(TWO_PI), s=random(0.3,1.5);
  m.vx=Math.cos(a)*s; m.vy=Math.sin(a)*s;
}
function drawHighs(){
  const now=millis(), wander=S.position==='wander';
  const pull=S.highPull, spread=S.highSpread, drift=S.highDrift, lifeMax=S.highLife;
  updateAttractors(now, drift);

  // lifecycle
  const act=[];
  for(const m of marks){
    const v=vals[m.g], on=v>m.th;
    if(!m.active){ if(on) spawnMark(m,now,wander,spread,lifeMax); else continue; }
    const age=(now-m.born)/m.life;
    const target = (on && age<1) ? constrain(v*1.6,0,1)*Math.min(1,(1-age)/0.25) : 0;
    m.a += (target-m.a)*(target>m.a?0.2:0.07);
    if((age>=1 || !on) && m.a<0.02){ m.active=false; continue; }
    act.push(m);
  }

  // movement
  const R=14+spread*50, R2=R*R, t=now*0.0003;
  for(const m of act){
    const age=(now-m.born)/m.life;
    let ax=0, ay=0;
    if(!m.loner){
      let tx,ty;
      if(wander){ tx=m.att.x; ty=m.att.y; }
      else { tx=((m.g-NL-NM+0.5)/NH)*width; ty=m.fy*height+(noise(m.seed,t)-0.5)*height*0.35; }
      const dx=tx-m.x, dy=ty-m.y, d=Math.hypot(dx,dy)+0.001;
      const gathering = age<m.gatherEnd && (!wander || m.att.alive);
      if(gathering){
        ax+=dx*0.0022*pull; ay+=dy*0.0022*pull;                    // pulled into the group
        ax+=-dy/d*0.05*m.swirl*pull; ay+=dx/d*0.05*m.swirl*pull;   // and swirl around it
      } else {
        const k=spread*0.1*(0.3+age);                              // break away and scatter outward
        ax-=dx/d*k; ay-=dy/d*k;
      }
    }
    // personal space: marks push each other apart so groups never lock into a fixed shape
    for(const o of act){
      if(o===m) continue;
      const sx=m.x-o.x, sy=m.y-o.y, sd=sx*sx+sy*sy;
      if(sd<R2 && sd>0.01){ const q=Math.sqrt(sd), f=(1-q/R)*(0.08+spread*0.35); ax+=sx/q*f; ay+=sy/q*f; }
    }
    // gentle flowing noise so nothing moves in straight lines
    const na=noise(m.x*0.0025, m.y*0.0025, t+m.seed)*TWO_PI*2;
    ax+=Math.cos(na)*0.06; ay+=Math.sin(na)*0.06;

    m.vx=(m.vx+ax*drift)*0.93; m.vy=(m.vy+ay*drift)*0.93;
    const sp=Math.hypot(m.vx,m.vy), cap=3.2*drift;
    if(sp>cap){ m.vx*=cap/sp; m.vy*=cap/sp; }
    m.x+=m.vx; m.y+=m.vy;
    if(sp>0.15){ const ta=Math.atan2(m.vy,m.vx), da=((ta-m.ang+Math.PI*3)%TWO_PI)-Math.PI; m.ang+=da*0.08; }  // lines follow their direction
  }

  // draw
  for(const m of act){
    const v=vals[m.g], col=lerpColor(C.high[0],C.high[1],v); col.setAlpha(m.a*230);
    if(m.line){ const L=10+v*45; stroke(col); strokeWeight(1.5+v*1.5); strokeCap(ROUND);
      line(m.x,m.y,m.x+Math.cos(m.ang)*L,m.y+Math.sin(m.ang)*L); }
    else { noStroke(); fill(col); circle(m.x,m.y,ZONES.high.size*S.highSize*(0.6+v*1.8)); }
  }
}

// ---- Lows: circles that appear sporadically on bass hits; real drops also fire a firework burst ----
const MAX_BASS = 8;                                    // max regular circles (bursts don't count)
function spawnBass(isDrop){
  const now=millis(), lifeMax=S.lowLife*1000, LS=ZONES.low.size*S.lowSize;
  const regular=circles.filter(c=>!c.burst);
  if (regular.length>=MAX_BASS){                        // recycle the oldest instead of ignoring the hit
    const oldest=regular.reduce((a,b)=>a.born<b.born?a:b);
    oldest.born=Math.min(oldest.born, now-oldest.life*0.6);
  }
  let x,y,tries=0;
  do { x=random(width*0.08,width*0.92); y=random(height*0.12,height*0.88); tries++; }
  while (tries<12 && circles.some(c=>!c.burst && dist(x,y,c.x,c.y)<LS*1.5));
  circles.push({ x, y, vx:0, vy:0, burst:false,
                 max:LS*random(0.45,1.5)*(isDrop?1.3:1)*(0.7+bassLvl*0.6),
                 born:now, life:Math.max(150, random(0.3,1)*lifeMax*(isDrop?1.3:1)),
                 phase:random(TWO_PI), k:random() });
  if (!isDrop) return;
  for (let i=0;i<16;i++){
    const a=random(TWO_PI), sp=random(6,16)*(0.6+bassLvl);
    circles.push({ x, y, vx:Math.cos(a)*sp, vy:Math.sin(a)*sp, burst:true,
                   max:LS*random(0.25,0.6),
                   born:now, life:random(0.6,1.1)*Math.max(500,lifeMax*0.8), phase:random(TWO_PI), k:random() });
  }
}
function drawCircles(){
  const glow=S.style==='glow', now=millis(), bounce=S.lowBounce;
  for (let i=circles.length-1;i>=0;i--){
    const c=circles[i], t=(now-c.born)/c.life;
    if (t>=1){ circles.splice(i,1); continue; }
    if (c.burst){ c.vx*=0.92; c.vy*=0.92; c.x+=c.vx; c.y+=c.vy; }
    const attack = c.burst ? 0.05 : constrain(140/c.life,0.05,0.35);   // short lives still pop in quickly
    const env=Math.min(1,t/attack,(1-t)/(c.burst?0.6:0.4));
    const pulse=c.burst ? 1 : 1+bounce*(0.3*Math.sin(now*0.008+c.phase)+bassLvl*0.8);
    const s=c.max*env*pulse;
    const col=lerpColor(C.low[0],C.low[1],c.k); col.setAlpha(env*210);
    drawingContext.shadowBlur=glow?s*0.9:0; drawingContext.shadowColor=col.toString();
    noStroke(); fill(col); circle(c.x,c.y,s);
  }
  drawingContext.shadowBlur=0;
}

// ---- p5 ----
function setup(){
  createCanvas(windowWidth,windowHeight); pixelDensity(1);
  computeZones(); initShapes(); initSim();
}
function windowResized(){ resizeCanvas(windowWidth,windowHeight); initSim(); }
function draw(){
  if (S.zoneLow+'|'+S.zoneMid !== zoneKey){ computeZones(); initShapes(); initSim(); }   // zone sliders moved
  const hex=S.bg;
  const bg=color(hex).levels, dark=(bg[0]*0.3+bg[1]*0.59+bg[2]*0.11)<128;
  analyse(); stepSim(); renderSim(bg,dark);
  drawHighs(); drawCircles();
  if(AV.mode==='none'){ noStroke(); fill(dark?255:20,150); textAlign(CENTER,CENTER); textSize(16);
    text('Upload audio or start the microphone to begin',width/2,height/2); }
  const hud=byId('hud'); if(hud) hud.textContent=`angle ${sensorAngle.toFixed(0)}°  dist ${(sensorDist*SIM).toFixed(0)}px  speed ${speedMul.toFixed(1)}x  radius ${moldR.toFixed(1)}  groups ${attractors.length}`;
}
