import type { Person } from '@/types/game';
import { TAU, clamp, randomFor, rgba } from '@/core/rng';
import { isFastMode, prefs } from '@/core/prefs';
import { RARITIES } from '@/data/abilities';
import { MOUTH_COLORS } from '@/render/pack3d';
import { sfx, type SoundCue } from '@/render/audio';
import { app, byId, mobileRender, motion, renderDpr } from '@/ui/appContext';

/* ---------- starfield ---------- */
const sky=byId('sky') as HTMLCanvasElement,skyCtx=sky.getContext('2d')!;
let stars: any[]=[],skyDpr=1,meteor: any=null,nextMeteor=5000;
function sizeSky(){
  skyDpr=Math.min(window.devicePixelRatio||1,2);
  sky.width=Math.round(innerWidth*skyDpr);sky.height=Math.round(innerHeight*skyDpr);
  const rng=randomFor(1000,0x57a2),count=Math.min(280,Math.round(innerWidth*innerHeight/2400));
  stars=Array.from({length:count},()=>{
    const depth=rng();
    return {x:rng(),y:rng(),r:(.35+depth*depth*1.15)*skyDpr,a:.18+depth*.7,speed:.4+rng()*1.6,phase:rng()*TAU,warm:rng()<.22};
  });
  drawSky(performance.now());
}
export function drawSky(now){
  const w=sky.width,h=sky.height,t=now/1000;
  skyCtx.clearRect(0,0,w,h);
  for(const s of stars){
    const twinkle=motion.matches?1:.62+.38*Math.sin(t*s.speed+s.phase);
    skyCtx.globalAlpha=s.a*twinkle;
    skyCtx.fillStyle=s.warm?'#ffe9c4':'#dfe4ff';
    const y=((s.y+t*.0016*s.r/skyDpr)%1)*h;
    skyCtx.beginPath();skyCtx.arc(s.x*w,y,s.r,0,TAU);skyCtx.fill();
  }
  if(meteor){
    const p=(now-meteor.start)/meteor.span;
    if(p>=1)meteor=null;
    else{
      const x=meteor.x+meteor.dx*p,y=meteor.y+meteor.dy*p,tail=.16;
      const g=skyCtx.createLinearGradient(x,y,x-meteor.dx*tail,y-meteor.dy*tail);
      g.addColorStop(0,`rgba(255,246,222,${Math.sin(p*Math.PI)*.9})`);g.addColorStop(1,'rgba(255,246,222,0)');
      skyCtx.globalAlpha=1;skyCtx.strokeStyle=g;skyCtx.lineWidth=1.2*skyDpr;skyCtx.lineCap='round';
      skyCtx.beginPath();skyCtx.moveTo(x,y);skyCtx.lineTo(x-meteor.dx*tail,y-meteor.dy*tail);skyCtx.stroke();
    }
  }
  skyCtx.globalAlpha=1;
}
let skyFrame=0;
function skyLoop(now){
  if(++skyFrame%2===0){
    if(!meteor&&now>nextMeteor){
      meteor={start:now,span:900,x:(.15+Math.random()*.7)*sky.width,y:Math.random()*.3*sky.height,dx:(.25+Math.random()*.2)*sky.width*(Math.random()<.5?-1:1),dy:.22*sky.height};
      nextMeteor=now+6000+Math.random()*9000;
    }
    drawSky(now);
  }
}

/* ---------- particles ---------- */
export const fx=byId('fx') as HTMLCanvasElement;export const fxCtx=fx.getContext('2d')!;export const flash=byId('flash');
export const TIER_COLORS=[['#a9b6cc','#c9d3e3','#8e9bb3'],['#2f7bff','#6fb0ff','#1d5fe0'],['#8b4dff','#b98cff','#ff6fd0','#6a35e0'],['#ff9f0a','#ffc93c','#ff7a1a','#ffd978'],['#ff3d7f','#ff9f0a','#ffd60a','#22d39a','#2f9bff','#a855f7']];
export const VIVID_TIER_COLORS=[
  ['#d8b474','#f1d08e','#b38b4e','#fff4d6'],
  ['#1d6bff','#4ba6ff','#00b4ff','#b8e2ff'],
  ['#7c3aed','#a855f7','#ec4899','#d8b4fe'],
  ['#f59e0b','#ffbd14','#ff6b00','#ffe57f'],
  ['#ff2e88','#ff9500','#ffd60a','#10d98e','#2997ff','#9b51ff'],
];
let fxDpr=1;export let particles: any[]=[],rings: any[]=[];let fxRunning=false,fxLast=0,fxRaf=0;
const sprites=new Map<string, HTMLCanvasElement>();
function sprite(color){
  let c=sprites.get(color);
  if(!c){
    c=document.createElement('canvas');c.width=c.height=64;
    const x=c.getContext('2d')!,g=x.createRadialGradient(32,32,0,32,32,32);
    g.addColorStop(0,'#ffffff');g.addColorStop(.2,color);g.addColorStop(.42,rgba(color,.55));g.addColorStop(1,rgba(color,0));
    x.fillStyle=g;x.fillRect(0,0,64,64);sprites.set(color,c);
  }
  return c;
}
export function sizeFx(){fxDpr=renderDpr();const w=Math.max(1,Math.round(innerWidth*fxDpr)),h=Math.max(1,Math.round(innerHeight*fxDpr));if(fx.width!==w||fx.height!==h){fx.width=w;fx.height=h;}}
export function clearFxSurface(){fxCtx.setTransform(1,0,0,1,0,0);fxCtx.globalAlpha=1;fxCtx.globalCompositeOperation='source-over';fxCtx.clearRect(0,0,fx.width,fx.height);}
export function clearTransientFx(){particles.length=0;rings.length=0;bubbles.length=0;bands.length=0;flyers.length=0;clearFxSurface();flash.classList.remove('go');if(!fxHooks.length){if(fxRaf)cancelAnimationFrame(fxRaf);fxRaf=0;fxRunning=false;fx.hidden=true;}}
export function emit(x,y,count,{colors,angle=-Math.PI/2,spread=Math.PI,speed=[80,400],life=[.5,1.2],size=[1.5,4],gravity=420,drag=2,delay=0,jitter=0,confetti=false}: any){
  if(motion.matches||document.hidden)return;
  if(mobileRender)count=Math.ceil(count*.60);
  for(let i=0;i<count;i++){
    const a=angle+(Math.random()-.5)*spread,v=speed[0]+Math.random()*(speed[1]-speed[0]);
    particles.push({x:x+(Math.random()-.5)*jitter,y:y+(Math.random()-.5)*jitter*.3,vx:Math.cos(a)*v,vy:Math.sin(a)*v,age:-delay-Math.random()*.08,
      life:life[0]+Math.random()*(life[1]-life[0]),size:size[0]+Math.random()*(size[1]-size[0]),gravity,drag,color:colors[Math.floor(Math.random()*colors.length)],spin:Math.random()*TAU,star:Math.random()<.22,confetti,owner:app.chestEffectOwner,turn:(Math.random()-.5)*14,flip:6+Math.random()*10});
  }
  const cap=mobileRender?240:600;if(particles.length>cap)particles.splice(0,particles.length-cap);
  startFx();
}
export let bubbles: any[]=[],bands: any[]=[],flyers: any[]=[],fxHooks: any[]=[];
export function startFx(){if(!fxRunning){fxRunning=true;fxLast=performance.now();sizeFx();fx.hidden=false;fxRaf=requestAnimationFrame(fxLoop);}}
export function ring(x,y,color,radius,span,delay=0,width=2.4){
  if(motion.matches)return;
  rings.push({x,y,color,radius,span,age:-delay,width,owner:app.chestEffectOwner});if(rings.length>(mobileRender?12:32))rings.shift();startFx();
}
export function ripples(x,y,colors,count,radius,span=1.6,gap=.28,width=2.4){for(let i=0;i<count;i++)ring(x,y,colors[i%colors.length],radius*(1-i*.07),span,i*gap,width);}
export function bubble(x,y,count,{colors,spreadX=60,spreadY=16,size=[3,10],rise=[30,90],life=[1.8,3.2],window=.8}: any={}){
  if(motion.matches)return;
  for(let i=0;i<count;i++)bubbles.push({x:x+(Math.random()-.5)*2*spreadX,y:y+(Math.random()-.5)*2*spreadY,r:size[0]+Math.random()*(size[1]-size[0]),vy:-(rise[0]+Math.random()*(rise[1]-rise[0])),amp:3+Math.random()*9,freq:.8+Math.random()*1.4,phase:Math.random()*TAU,age:-Math.random()*window,life:life[0]+Math.random()*(life[1]-life[0]),color:colors[Math.floor(Math.random()*colors.length)]});
  const cap=mobileRender?55:130;if(bubbles.length>cap)bubbles.splice(0,bubbles.length-cap);
  startFx();
}
export function band(colors,{duration=1.4,thick=.5,amp=16,alpha=.8,delay=0}: any={}){
  if(motion.matches)return;
  bands.push({colors,duration,thick,amp,alpha,age:-delay,phase:Math.random()*TAU});if(bands.length>(mobileRender?2:4))bands.shift();startFx();
}
export function mote(x,y,r,color,alpha,star){
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(r)||!Number.isFinite(alpha)||r<=0||alpha<=0)return;
  fxCtx.globalAlpha=Math.min(1,alpha);fxCtx.fillStyle=color;fxCtx.beginPath();
  if(star){const k=r*2.2;fxCtx.moveTo(x,y-k);fxCtx.quadraticCurveTo(x,y,x+k,y);fxCtx.quadraticCurveTo(x,y,x,y+k);fxCtx.quadraticCurveTo(x,y,x-k,y);fxCtx.quadraticCurveTo(x,y,x,y-k);}
  else fxCtx.arc(x,y,r,0,TAU);
  fxCtx.fill();
}
export const easeInOut=t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
export function fxLoop(now){
  fxRaf=0;
  if(mobileRender&&now-fxLast<30&&!document.hidden){fxRaf=requestAnimationFrame(fxLoop);return;}
  const ageDt=Math.max(0,(now-fxLast)/1000),dt=Math.min(.05,ageDt);fxLast=now;
  const w=innerWidth,h=innerHeight,t=now/1000;
  clearFxSurface();fxCtx.setTransform(fxDpr,0,0,fxDpr,0,0);
  bands=bands.filter(b=>(b.age+=ageDt)<b.duration);
  for(const b of bands){
    if(b.age<0)continue;
    const u=easeInOut(b.age/b.duration),th=b.thick*h,lead=h+b.amp*2-u*(h+th+b.amp*4);
    const lead_y=x=>lead+b.amp*Math.sin(x*.012+t*2.2+b.phase)+b.amp*.45*Math.sin(x*.031-t*3.1+b.phase*2);
    const trail_y=x=>lead+th+b.amp*Math.sin(x*.014-t*2+b.phase+1.3)+b.amp*.4*Math.sin(x*.027+t*2.6);
    const g=fxCtx.createLinearGradient(0,lead,0,lead+th);
    g.addColorStop(0,rgba(b.colors[0],0));
    b.colors.forEach((c,i)=>g.addColorStop(.2+.6*i/Math.max(1,b.colors.length-1),c));
    g.addColorStop(1,rgba(b.colors[b.colors.length-1],0));
    fxCtx.globalAlpha=b.alpha;fxCtx.fillStyle=g;fxCtx.beginPath();
    for(let x=0;x<=w+8;x+=8)fxCtx.lineTo(x,lead_y(x));
    for(let x=Math.ceil((w+8)/8)*8;x>=0;x-=8)fxCtx.lineTo(x,trail_y(x));
    fxCtx.closePath();fxCtx.fill();
  }
  rings=rings.filter(r=>(r.age+=ageDt)<r.span);
  for(const r of rings){
    if(r.age<0)continue;
    const p=r.age/r.span,e=1-Math.pow(1-p,4),a=Math.pow(1-p,1.45);
    fxCtx.strokeStyle=r.color;
    fxCtx.globalAlpha=a*.74;fxCtx.lineWidth=(r.width||2.4)*(1-.35*p);fxCtx.beginPath();fxCtx.arc(r.x,r.y,r.radius*e,0,TAU);fxCtx.stroke();
  }
  bubbles=bubbles.filter(b=>(b.age+=ageDt)<b.life);
  for(const b of bubbles){
    if(b.age<0)continue;
    const q=b.age/b.life,y=b.y+b.vy*b.age,x=b.x+Math.sin(b.age*b.freq*Math.PI+b.phase)*b.amp;
    const pop=q>.86?(q-.86)/.14:0,r=b.r*Math.min(1,b.age*3)*(1+pop*.45),a=(q<.12?q/.12:1)*(1-pop);
    if(r<=.2)continue;
    mote(x,y,Math.min(r,4.2),b.color,a*.9,b.r>7.5);
  }
  particles=particles.filter(p=>(p.age+=ageDt)<p.life);
  for(const p of particles){
    if(p.age<0)continue;
    const damp=Math.exp(-p.drag*dt);
    p.vx*=damp;p.vy=p.vy*damp+p.gravity*dt;p.x+=p.vx*dt;p.y+=p.vy*dt;
    const t2=p.age/p.life,fade=t2<.12?t2/.12:Math.pow(1-t2,1.25),flicker=.82+.18*Math.sin(p.age*9+p.spin);
    if(p.confetti){
      const rw=p.size*2.35,rh=p.size*1.15,tilt=Math.max(.18,Math.abs(Math.cos(p.age*p.flip+p.spin)));
      fxCtx.save();
      fxCtx.translate(p.x,p.y);
      fxCtx.rotate(p.spin+p.age*p.turn);
      fxCtx.scale(1,tilt);
      fxCtx.globalAlpha=Math.min(1,fade);
      fxCtx.fillStyle=p.color;
      fxCtx.fillRect(-rw*.5,-rh*.5,rw,rh);
      fxCtx.restore();
    }else{
      mote(p.x,p.y,p.size*(1.18-.42*t2),p.color,fade*flicker,p.star);
    }
  }
  flyers=flyers.filter(f=>(f.age+=ageDt)<f.life);
  for(const f of flyers){ // the same motes, flown along a spiral to a target
    if(f.age<0)continue;
    const k=f.age/f.life,e=k*k*(3-2*k),r=f.rad*Math.sin(Math.PI*k)*(1-k*.4),a=f.phase+f.turn*TAU*e;
    mote(f.sx*(1-e)+f.tx*e+Math.cos(a)*r,f.sy*(1-e)+f.ty*e+Math.sin(a)*r*.7,f.size*(1.2-.45*k),f.color,Math.min(1,k*6)*(k>.9?(1-k)*10:1)*(.8+.2*Math.sin(f.age*9+f.phase)),f.star);
  }
  fxHooks=fxHooks.filter(hook=>{try{return hook(dt)!==false;}catch(e){console.warn('Effect interrupted',e);app.hooks.recoverChargeFx();return false;}});
  fxCtx.globalAlpha=1;
  if(particles.length||rings.length||bubbles.length||bands.length||flyers.length||fxHooks.length)fxRaf=requestAnimationFrame(fxLoop);
  else{fxRunning=false;clearFxSurface();fx.hidden=true;}
}
export const DOT_COLORS=MOUTH_COLORS;
export function floatDots(x,y,tier,count,spread){emit(x,y,count,{colors:DOT_COLORS[tier],spread:TAU,speed:[20,140],life:[1.4,3],size:[1.4,3.8],gravity:-34,drag:1.4,jitter:spread});}
export function burstFx(rect,tier){
  const x=rect.x+rect.width*.5,y=rect.y+rect.height*.14;
  flash.className='flash '+RARITIES[tier].key;void flash.offsetWidth;flash.classList.add('go');
  ripples(x,y,TIER_COLORS[tier],2+Math.min(tier,2),Math.max(innerWidth,innerHeight)*(.3+tier*.08),1.4,.22);
  emit(x,y,30+tier*22,{colors:DOT_COLORS[tier],spread:2.2,speed:[90,420+tier*60],life:[.8,1.6+tier*.2],size:[1.2,3.4],gravity:-40,drag:2.2,jitter:rect.width*.6});
}
export const dim=byId('dim'),urSplash=byId('urSplash'),frame=byId('frame'),rays=byId('rays'),beat=byId('beat');
export function dimTo(value){dim.style.opacity=String(value);}
export function endCeremony(){
  app.revealTimers.forEach(clearTimeout);app.revealTimers=[];ctaRow?.classList.remove('waiting');
  clearTransientFx();dimTo(0);urSplash.classList.remove('go');rays.classList.remove('go');beat.classList.remove('go');byId('personCard')?.classList.remove('foil','dissolve');
}
export function cardCenter(): [number, number, DOMRect]{const r=byId('personCard').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,r];}
export const ctaRow=document.querySelector('.cta-row') as HTMLElement;
export const REVEAL_DONE=[650,1250,2600,4700,7000];
const SSR_EFFECT_END=8400,UR_EFFECT_END=10200;
export function ceremony(person: Person, cue: SoundCue | null = null){
  const play=(effect: string, t=0)=>sfx(effect,t,cue);
  const tier=person.tier,colors=TIER_COLORS[tier],at=(ms: number,run: () => void)=>app.revealTimers.push(setTimeout(run,ms));
  const fast=isFastMode();
  const present=()=>{
    byId('cardStage').classList.remove('stack-pending');
    byId('cardStage').classList.add('lit');
    byId('personCard').classList.remove('hold');
    byId('personCard').classList.add('reveal-'+tier);
  };
  const big=Math.max(innerWidth,innerHeight);

  // Fast Mode pacing: brisk reveals for N/R/SR, and either quick-burst or compressed celebration for SSR/UR.
  if(fast){
    const vivid=VIVID_TIER_COLORS[tier];
    if(tier===0){
      present();play('spreadFlip',0);
      const [x,y,r]=cardCenter();
      emit(x,y,10,{colors:vivid,spread:TAU,speed:[40,150],life:[.35,.7],size:[1.5,2.8],gravity:30,drag:2.5,jitter:r.width*.55});
      at(160,()=>{ctaRow.classList.remove('waiting');if(app.resultSource!=='batch'&&!app.revealQueue.length)app.hooks.checkTrophies();});
      return;
    }
    if(tier===1){
      present();play('spreadFlip',1);
      at(120,()=>{
        flash.className='flash R';void flash.offsetWidth;flash.classList.add('go');
        const [x,y,r]=cardCenter();
        ripples(x,y,vivid,2,big*.45,1.05,.18,3);
        emit(x,y,24,{colors:vivid,spread:TAU,speed:[70,260],life:[.65,1.3],size:[1.8,3.6],gravity:-10,drag:1.9,jitter:r.width*.7});
      });
      at(260,()=>{ctaRow.classList.remove('waiting');if(app.resultSource!=='batch'&&!app.revealQueue.length)app.hooks.checkTrophies();});
      return;
    }
    if(tier===2){
      present();play('spreadCharge',2);
      band(['#efe4ff','#a855f7','#ec4899','#efe4ff'],{duration:1.0,thick:.42,amp:16,alpha:.5});
      at(180,()=>{
        play('spreadFlip',2);
        flash.className='flash SR';void flash.offsetWidth;flash.classList.add('go');
        const [x,y,r]=cardCenter();
        ripples(x,y,vivid,3,big*.65,1.2,.16,3.4);
        emit(x,y,32,{colors:vivid,spread:TAU,speed:[90,320],life:[.8,1.5],size:[2,4.2],gravity:-20,drag:1.7,jitter:r.width*.9});
        emit(x,y,14,{colors:vivid,spread:2.2,speed:[120,340],life:[.9,1.5],size:[2.4,4.2],gravity:220,drag:1.2,jitter:r.width*.6,confetti:true});
      });
      at(460,()=>{ctaRow.classList.remove('waiting');if(app.resultSource!=='batch'&&!app.revealQueue.length)app.hooks.checkTrophies();});
      return;
    }
    if(!prefs.keepHighCeremony){
      present();
      flash.className='flash '+(tier===4?'UR':'SSR');void flash.offsetWidth;flash.classList.add('go');
      play(tier===4?'urLand':'reveal',4);
      const [x,y,r]=cardCenter();
      ripples(x,y,colors,tier===4?5:4,big*(tier===4?.95:.8),1.4,.18);
      floatDots(x,y,tier,tier===4?64:48,r.width*1.1);
      const doneAt=tier===4?620:460;
      at(doneAt,()=>{ctaRow.classList.remove('waiting');if(app.resultSource!=='batch'&&!app.revealQueue.length)app.hooks.checkTrophies();});
      if(cue)at(doneAt+120,()=>app.hooks.batchVisualFinished(cue));
      return;
    }
    const splash=(text,cls)=>{urSplash.querySelector('b')!.textContent=text;urSplash.className='ur-splash '+cls;void urSplash.offsetWidth;at(120,()=>urSplash.classList.add('go'));};
    if(tier===3){
      dimTo(.65);play('urIntro');
      const gold=['#fff1cc','#ffd36b','#f5a623','#ff7a1a','#ffd36b','#fff1cc'];
      band(gold,{duration:1.3,thick:1.1,amp:22,alpha:.8});
      splash('SSR','ssr');
      at(950,()=>{present();play('flip');});
      at(1650,()=>{play('reveal',4);const [x,y,r]=cardCenter();ripples(x,y,colors,4,big*.9,1.5,.2);floatDots(x,y,3,64,r.width*1.2);});
      at(2050,()=>{ctaRow.classList.remove('waiting');if(app.resultSource!=='batch'&&!app.revealQueue.length)app.hooks.checkTrophies();});
      at(2600,()=>{dimTo(0);if(cue)app.hooks.batchVisualFinished(cue);});
      return;
    }
    dimTo(.85);play('urDrop');
    const holo=['#e8437f','#f08a2c','#e8c22a','#2fc08c','#3b82f6','#8b5cf6','#e8437f'];
    rays.classList.remove('go');void rays.offsetWidth;rays.classList.add('go');
    splash('UR','ur');
    flash.className='flash UR';void flash.offsetWidth;flash.classList.add('go');
    band(holo,{duration:1.6,thick:1.3,amp:24,alpha:.85});
    at(1250,()=>{byId('personCard').classList.add('foil');present();});
    at(1850,()=>{play('urShimmer');byId('personCard').classList.add('dissolve');});
    at(2750,()=>{
      play('urLand');byId('personCard').classList.remove('foil','dissolve');
      const [x,y,r]=cardCenter();ripples(x,y,colors,5,big,1.7,.2);floatDots(x,y,4,72,r.width*1.3);
      ctaRow.classList.remove('waiting');if(app.resultSource!=='batch'&&!app.revealQueue.length)app.hooks.checkTrophies();
    });
    at(3450,()=>{dimTo(0);rays.classList.remove('go');if(cue)app.hooks.batchVisualFinished(cue);});
    return;
  }

  at(REVEAL_DONE[tier],()=>{ctaRow.classList.remove('waiting');if(app.resultSource!=='batch'&&!app.revealQueue.length)app.hooks.checkTrophies();});
  if(tier===0){present();play('reveal',0);return;}
  if(tier===1){
    present();play('flip');
    at(620,()=>{play('reveal',1);const [x,y,r]=cardCenter();ripples(x,y,colors,2,big*.55,1.7,.32);floatDots(x,y,1,24,r.width*.8);});
    return;
  }
  const rise=(bandColors,soft)=>{ // the old SSR build-up, now used for SR
    dimTo(.5);play('swell',tier);
    band(bandColors[0],{duration:1.7,thick:.45,amp:18,alpha:.55});
    band(bandColors[1],{duration:1.9,thick:.28,amp:12,alpha:.42,delay:.2});
    bubble(innerWidth/2,innerHeight+10,30,{colors,spreadX:innerWidth*.5,size:[3,12],rise:[120,260],life:[2,3.2],window:1.2});
    at(700,()=>{present();play('flip');});
    at(2000,()=>{play('reveal',soft?2:3);const [x,y,r]=cardCenter();ripples(x,y,colors,4,big*.85,2.1,.3);bubble(x,r.bottom-10,22,{colors,spreadX:r.width*.7,size:[2,6],rise:[40,130],window:1.6});floatDots(x,y,tier,70,r.width*1.2);});
    for(const d of [2100,2300,2520,2800,3080])at(d,()=>play('bloop',tier));
    at(5400,()=>dimTo(0));
  };
  if(tier===2){rise([['#efe4ff','#b98cff','#8b4dff','#efe4ff'],['#fbf6ff','#d9c2ff','#fbf6ff']],true);return;}
  const splash=(text,cls)=>{urSplash.querySelector('b')!.textContent=text;urSplash.className='ur-splash '+cls;void urSplash.offsetWidth;at(380,()=>urSplash.classList.add('go'));};
  if(tier===3){ // the old UR ceremony, in gold
    dimTo(.7);play('urIntro');
    const gold=['#fff1cc','#ffd36b','#f5a623','#ff7a1a','#ffd36b','#fff1cc'];
    band(gold,{duration:2.7,thick:1.35,amp:26,alpha:.86});
    band(gold.slice().reverse(),{duration:2.9,thick:.6,amp:18,alpha:.45,delay:.25});
    bubble(innerWidth/2,innerHeight+10,60,{colors,spreadX:innerWidth*.55,size:[4,16],rise:[140,320],life:[2.2,3.4],window:2});
    splash('SSR','ssr');
    at(2600,()=>{present();play('flip');});
    at(4100,()=>{play('reveal',4);const [x,y,r]=cardCenter();ripples(x,y,colors,6,big,2.5,.26);bubble(x,r.bottom,22,{colors,spreadX:r.width*.8,size:[2,6],rise:[40,150],window:2});floatDots(x,y,3,80,r.width*1.4);});
    for(const d of [4200,4380,4560,4820,5100])at(d,()=>play('bloop',3));
    at(5440,()=>{play('bloop',3);if(cue)app.hooks.waitForBatchCue(cue);});
    at(5600,()=>{const end=performance.now()+2400;const drift=()=>{if(performance.now()>end||app.screen!=='result')return;floatDots(Math.random()*innerWidth,innerHeight*(.3+Math.random()*.6),3,2,40);app.revealTimers.push(setTimeout(drift,140));};drift();});
    at(SSR_EFFECT_END,()=>{dimTo(0);if(cue)app.hooks.batchVisualFinished(cue);});
    return;
  }
  // UR: a beat builds (light pulses on every kick), drops into the UR mark, then the card arrives sheathed in holographic foil that breaks into light
  dimTo(.9);play('urBuild');
  const holo=['#e8437f','#f08a2c','#e8c22a','#2fc08c','#3b82f6','#8b5cf6','#e8437f'];
  rays.classList.remove('go');void rays.offsetWidth;rays.classList.add('go');
  const cx=innerWidth/2,cy=innerHeight*.45,pulse=(k,scale)=>{ripples(cx,cy,[holo[k%6]],1,big*scale,.9,0);beat.classList.remove('go');void beat.offsetWidth;beat.classList.add('go');};
  [0,750,1350,1800].forEach((d,i)=>at(d+450,()=>pulse(i,.35+i*.1)));
  for(let i=0;i<8;i++)at(1000+Math.pow(i/8,.7)*1000,()=>floatDots(cx+(Math.random()-.5)*innerWidth*.6,cy+(Math.random()-.5)*innerHeight*.4,4,3,30));
  at(2000,()=>{
    play('urDrop');splash('UR','ur');
    flash.className='flash UR';void flash.offsetWidth;flash.classList.add('go');
    band(holo,{duration:3,thick:1.5,amp:28,alpha:.9});band(holo.slice().reverse(),{duration:3.2,thick:.7,amp:20,alpha:.5,delay:.3});
    bubble(innerWidth/2,innerHeight+10,50,{colors,spreadX:innerWidth*.55,size:[4,16],rise:[140,320],life:[2.2,3.4],window:2});
  });
  for(let i=0;i<4;i++)at(2900+i*950+420,()=>pulse(i+4,.3));
  at(4000,()=>{byId('personCard').classList.add('foil');present();});
  at(5100,()=>{
    play('urShimmer');byId('personCard').classList.add('dissolve');
    const r=byId('personCard').getBoundingClientRect(),start=performance.now(),dur=1300;
    const shed=()=>{const k=(performance.now()-start)/dur;if(k>1||app.screen!=='result')return;
      const y=r.top+r.height*k;for(let i=0;i<7;i++)emit(r.left+r.width*Math.random(),y,1,{colors:holo,angle:-Math.PI/2,spread:1.4,speed:[40,160],life:[.7,1.4],size:[1.2,3],gravity:-60,drag:1.6});
      app.revealTimers.push(setTimeout(shed,30));};
    shed();
  });
  at(6400,()=>{
    play('urLand');if(cue)app.hooks.waitForBatchCue(cue);byId('personCard').classList.remove('foil','dissolve');
    const [x,y,r]=cardCenter();ripples(x,y,colors,6,big*1.1,2.4,.24);floatDots(x,y,4,80,r.width*1.4);
    for(let k=0;k<3;k++)at(k*240,()=>emit(innerWidth/2,-12,30,{colors:holo,spread:TAU,speed:[30,150],life:[2.6,3.8],size:[2,4.2],gravity:150,drag:1.1,jitter:innerWidth*.55}));
  });
  at(7200,()=>{const end=performance.now()+2600;const drift=()=>{if(performance.now()>end||app.screen!=='result')return;floatDots(Math.random()*innerWidth,innerHeight*(.3+Math.random()*.6),4,2,40);app.revealTimers.push(setTimeout(drift,140));};drift();});
  at(UR_EFFECT_END,()=>{dimTo(0);rays.classList.remove('go');if(cue)app.hooks.batchVisualFinished(cue);});
}
export function batchRarityParticles(tier: number): void {
  if (!tier || motion.matches) return;
  const [, y, rect] = cardCenter();
  for (const [x, direction] of [
    [rect.left, Math.PI],
    [rect.right, 0],
  ] as const) {
    emit(x, y, tier === 2 ? 14 : 6, {
      colors: DOT_COLORS[tier],
      angle: direction,
      spread: 1.8,
      speed: [25, 105],
      life: [0.21, 0.34],
      size: [1.4, 3.2],
      gravity: -28,
      drag: 2.2,
      jitter: rect.width * 0.5,
    });
  }
}
export function setupTwinkles(){
  byId('personCard').querySelectorAll<HTMLElement>('.twinkles i').forEach(star=>{
    const place=()=>{
      star.style.left=(6+Math.random()*88).toFixed(1)+'%';star.style.top=(4+Math.random()*92).toFixed(1)+'%';
      star.style.setProperty('--s',(9+Math.random()*13).toFixed(1)+'px');star.style.setProperty('--d',(1.5+Math.random()*1.9).toFixed(2)+'s');
    };
    place();star.style.setProperty('--delay',(-Math.random()*3).toFixed(2)+'s');
    star.addEventListener('animationiteration',place);
  });
}

export function addFxHook(fn: (dt: number) => boolean | void): void {
  fxHooks.push(fn);
  startFx();
}
export function clearParticlesByOwner(owner: any): void {
  particles = particles.filter(p => p.owner !== owner);
  rings = rings.filter(r => r.owner !== owner);
}
export function resumeFx(): void {
  if (fxRunning && !fxRaf) {
    fxRunning = false;
    startFx();
  }
}
