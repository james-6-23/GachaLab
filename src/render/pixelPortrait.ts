import type { Person } from '@/types/game';
import { BUFFETT_ID, CHIANG_ID, TAU, randomFor } from '@/core/rng';
import { PX_H, PX_W } from '@/core/giftSeal';
import { app, cachePut, mobileRender, motion } from '@/ui/appContext';

export { PX_W, PX_H };

export function spacedText(ctx,text,x,y,track){
  const chars=[...text],widths=chars.map(c=>ctx.measureText(c).width);
  let px=x-(widths.reduce((a,b)=>a+b,0)+track*(chars.length-1))/2;
  ctx.textAlign='left';
  chars.forEach((c,i)=>{ctx.fillText(c,px,y);px+=widths[i]+track;});
}
export function paperTexture(strength){
  const c=document.createElement('canvas');c.width=c.height=180;
  const ctx=c.getContext('2d')!,img=ctx.createImageData(180,180),rng=randomFor(20261112,0x5eed);
  for(let i=0;i<img.data.length;i+=4){const v=rng();img.data[i]=img.data[i+1]=img.data[i+2]=v<.5?70:255;img.data[i+3]=Math.floor(rng()*22*strength);}
  ctx.putImageData(img,0,0);
  ctx.lineCap='round';
  for(let i=0;i<220;i++){
    const x=rng()*180,y=rng()*180,a=rng()*TAU,l=3+rng()*9;
    ctx.strokeStyle=rng()<.5?`rgba(90,70,40,${.1*strength})`:`rgba(255,255,255,${.3*strength})`;ctx.lineWidth=.4+rng()*.5;
    ctx.beginPath();ctx.moveTo(x,y);ctx.quadraticCurveTo(x+Math.cos(a)*l*.5+rng()*2,y+Math.sin(a)*l*.5+rng()*2,x+Math.cos(a)*l,y+Math.sin(a)*l);ctx.stroke();
  }
  return c.toDataURL();
}

/* ---------- portraits ---------- */
const SKIN_TONES=[['#f2d5bd','#dcb399'],['#eac4a4','#d0a184'],['#deb18b','#c18f70'],['#cf9e77','#b07d5e'],['#ba8865','#9c6b50'],['#a47556','#875a42'],['#8f5f47','#744939'],['#7a503d','#623d30'],['#6b4537','#55342c']];
const SKIN_RANGE: Record<string, [number, number]>={'东非':[4,9],'西非':[4,9],'北非':[2,7],'欧洲':[0,5],'东亚':[0,5],'南亚':[2,8],'东南亚':[2,8],'美洲':[1,8],'西亚':[1,7],'大洋洲':[2,9]};
const SCENES: Array<{sky: string[]; disc: string; far: string; near: string; stars?: boolean}>=[
  {sky:['#7f7fb4','#dfa39c','#f7d9b4'],disc:'#fff2d6',far:'#b58aa2',near:'#6f5b88'},
  {sky:['#7fadd0','#c4dde6','#f2ecd9'],disc:'#fffdf4',far:'#98b9bb',near:'#668d90'},
  {sky:['#6f5486','#dc8a5e','#f8d290'],disc:'#fff3c8',far:'#ae6552',near:'#66394f'},
  {sky:['#22244f','#7d5488','#eea588'],disc:'#ffdcc8',far:'#56467c',near:'#2c2a55'},
  {sky:['#0a0e2c','#1c2757','#465290'],disc:'#eef2ff',far:'#273063',near:'#131739',stars:true},
  {sky:['#96aaa8','#cbd4cb','#efe9da'],disc:'#ffffff',far:'#a3b3aa',near:'#788e87'},
  {sky:['#0d3945','#2c7b83','#c2e5d2'],disc:'#f4fff2',far:'#2a666d',near:'#143f49'},
];
const CLOTH=[['#8e3b46','#6c2934','#e6c79a'],['#2f4f6f','#213a54','#d8c08a'],['#3f6b5a','#2c4f43','#e9d7a8'],['#b8763a','#905827','#f3e1b6'],['#5b4a86','#433568','#e2cfee'],['#c9b99a','#a69577','#7a5a3a'],['#7d8a5a','#5f6b42','#efe3b8'],['#a24f3a','#7d3929','#f0d2a0'],['#3a3e47','#25282f','#c9ccd6'],['#e6dfd0','#c7beab','#8a6a3c'],['#5f7f96','#466276','#f1e6c8'],['#8a5a6e','#6a4154','#f0d6c0']];
const HAIR_DARK=['#1c1614','#2a1f1a','#231a18','#33241c','#161316'];
const HAIR_LIGHT=['#5a4032','#7a5638','#a07a4c','#c2a06a','#8a4226'];

// Pixel portraits: a tiny figure standing in a small isometric diorama of the place and time they lived. Every card is alive.
const ISO_OX=42,ISO_OY=-8;
const pxRgbCache=new Map<string, number[]>();
const pxRgb=h=>{let v=pxRgbCache.get(h);if(!v){v=[parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)];pxRgbCache.set(h,v);}return v;};
const pxMix=(a,b,t)=>{const x=pxRgb(a),y=pxRgb(b);return '#'+x.map((v,i)=>Math.round(v+(y[i]-v)*t).toString(16).padStart(2,'0')).join('');};
const pxPick=(r,list)=>list[Math.floor(r()*list.length)];
const isoX=(gx,gy)=>ISO_OX+(gx-gy)*4,isoY=(gx,gy,z=0)=>ISO_OY+(gx+gy)*2-z;
function pxBuffer(d: Uint8ClampedArray, tint?: any){
  const col=tint?c=>tint(c):c=>c;
  const B={d,
    raw(x,y,c){x=Math.round(x);y=Math.round(y);if(x<0||y<0||x>=PX_W||y>=PX_H)return;const v=pxRgb(c),i=(y*PX_W+x)*4;d[i]=v[0];d[i+1]=v[1];d[i+2]=v[2];d[i+3]=255;},
    set(x,y,c){B.raw(x,y,col(c));},
    rect(x,y,w,h,c){for(let j=0;j<h;j++)for(let i=0;i<w;i++)B.set(x+i,y+j,c);},
    oval(cx,cy,rx,ry,c,c2?: any){for(let y=-ry;y<=ry;y++)for(let x=-rx;x<=rx;x++)if((x/rx)**2+(y/ry)**2<=1.08)B.set(cx+x,cy+y,c2&&(x>rx*.25||y>ry*.45)?c2:c);},
    stamp(rows,x,y,pal){rows.forEach((row,j)=>{for(let i=0;i<row.length;i++){const ch=row[i];if(ch!=='.'&&pal[ch])B.set(x+i,y+j,pal[ch]);}});},
    shade(x,y,f){x=Math.round(x);y=Math.round(y);if(x<0||y<0||x>=PX_W||y>=PX_H)return;const i=(y*PX_W+x)*4;d[i]*=f;d[i+1]*=f;d[i+2]*=f;},
    shadow(cx,cy,rx){for(let x=-rx;x<=rx;x++){B.shade(cx+x,cy,.8);if(Math.abs(x)<rx-1)B.shade(cx+x,cy+1,.8);}},
    // A box standing on the grid: its top and the two faces turned to the viewer.
    box(gx,gy,w,d2,h,[top,left,right],z0=0,opt: any={}){
      const Lx=isoX(gx,gy+d2),Ly=isoY(gx,gy+d2),Bx=isoX(gx,gy),By=isoY(gx,gy),Rx=isoX(gx+w,gy),Fx=isoX(gx+w,gy+d2),Fy=isoY(gx+w,gy+d2);
      const lo=x=>Math.floor(x<Fx?Ly+(x-Lx+1)/2:Fy-(x-Fx)/2)-z0,up=x=>Math.floor(x<Bx?Ly-(x-Lx+1)/2:By+(x-Bx)/2)-z0;
      const x0=Math.round(Lx),x1=Math.round(Rx),rim=pxMix(top,'#ffffff',.22);
      for(let x=x0;x<x1;x++){
        const yb=lo(x)-h,yt=up(x)-h;
        for(let y=yt;y<yb;y++)B.set(x,y,y===yb-1&&h>0?rim:top);
        for(let y=yb;y<yb+h;y++)B.set(x,y,x<Fx?left:right);
        if(opt.crenel&&(x-x0)%2===0)B.set(x,yb-1,x<Fx?left:right);
      }
      if(h>1)for(let y=0;y<h;y++)B.set(Math.round(Fx)-1,lo(Math.round(Fx)-1)-1-y,pxMix(left,'#ffffff',.14));
      const fw=Math.round(Fx)-x0,rw=x1-Math.round(Fx);
      return {fw,rw,h,
        lf:(i,k,c,rawc)=>{const x=x0+i;(rawc?B.raw:B.set)(x,lo(x)-1-k,c);},
        rf:(i,k,c,rawc)=>{const x=Math.round(Fx)+i;(rawc?B.raw:B.set)(x,lo(x)-1-k,c);},
        topX:(Lx+Rx)/2,topY:(By+Fy)/2-z0-h};
    },
    // A hipped roof, cone or pyramid over a footprint: two visible slopes meeting at the apex.
    roof(gx,gy,w,d2,hh,[left,right],z0=0){
      const Lx=isoX(gx,gy+d2),Ly=isoY(gx,gy+d2)-z0,Rx=isoX(gx+w,gy),Ry=isoY(gx+w,gy)-z0,Fx=isoX(gx+w,gy+d2),Fy=isoY(gx+w,gy+d2)-z0;
      const Ax=isoX(gx+w/2,gy+d2/2),Ay=isoY(gx+w/2,gy+d2/2)-z0-hh;
      for(let x=Math.round(Lx);x<Math.round(Rx);x++){
        const yb=Math.floor(x<Fx?Ly+(x-Lx+1)/2:Fy-(x-Fx)/2);
        const yt=Math.round(x<Ax?Ly+(Ay-Ly)*(x-Lx)/(Ax-Lx||1):Ay+(Ry-Ay)*(x-Ax)/(Rx-Ax||1));
        for(let y=yt;y<yb;y++)B.set(x,y,x<Ax?(y===yt?pxMix(left,'#ffffff',.25):left):right);
      }
      return {x:Math.round(Ax),y:Math.round(Ay)};
    },
  };
  return B;
}
const PX_BAYER=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5];
// ground kinds: [tile, alternate tile, seam]
const PX_GROUND={
  g:['#8fd36a','#89cd64','#7cc058'],j:['#6cba5a','#66b454','#58a648'],y:['#dcc474','#d6be6e','#c4ac5c'],s:['#ecd49c','#e8cf96','#d8be84'],
  d:['#c8a070','#c39b6b','#b08a5c'],p:['#d4d0c8','#cecac2','#b8b4ac'],a:['#8c90a0','#888c9c','#7a7e8e'],t:['#e8dec8','#e2d8c0','#cfc2a8'],
  w:['#4aa8d8','#46a4d4','#3f98c8'],f:['#e8c860','#dcbc54','#c4a444'],r:['#8ed0a4','#86c89c','#6cb488'],n:['#f4f6fa','#eceff6','#d8dde8'],
  m:['#a8b888','#a2b282','#909f72'],k:['#b8b0a8','#b2aaa2','#9c948c'],
};
const pxF3=(top,c,k=.2)=>[top,c,pxMix(c,'#2a2440',k)];
const pxR2=(c,k=.22)=>[c,pxMix(c,'#2a2440',k)];
const PX_SPR={
  tree:['...ggg...','.gGGgggd.','gGGggggdd','gGgggggdd','ggggggddd','.ggggddd.','..dddDd..','....o....','....o....'],
  pine:['...G...','..gGd..','.ggGdd.','..gGd..','.ggGdd.','gggGddd','.ggGdd.','ggggddd','...o...'],
  cypress:['..G..','.gGd.','.gGd.','.gGd.','ggGdd','ggGdd','ggGdd','.gGd.','..o..'],
  palm:['.gg...gg.','gGGg.gGGg','..gGgGg..','.gg.o.gg.','g...o...g','....o....','...o.....','...o.....','...o.....','...o.....'],
  bamboo:['.g..G.','gG.gG.','.G..Gg','.G.gG.','gG..G.','.G..Gg','.G..G.','.G..G.','.G..G.','.G..G.'],
  acacia:['..ggGGggg...','gGGGGGGGGgd.','.ggggGggddd.','...o..o.....','....oo......','....o.......','....o.......'],
  baobab:['g.gg.gg.g','.gGgGgGg.','..o.o.o..','..ooooo..','...oOo...','...oOo...','...oOo...','..ooOoo..'],
  cactus:['..gG..','..gG.g','g.gG.g','g.gGgg','gggG..','..gG..','..gG..'],
  bush:['.gGg.','gGggd','gggdd'],
  rock:['.lll.','llrrd','lrrdd'],
  torii:['kkkkkkkkkkk','.rrrrrrrrr.','..r.....r..','.rrrrrrrrr.','..r.....r..','..r.....r..','..r.....r..','..r.....r..'],
  lamp:['.k.','yYy','.k.','.k.','.k.','.k.','.k.','.k.'],
  pole:['.kkkkk.','...k...','.kkkkk.','...k...','...k...','...k...','...k...','...k...','...k...','...k...'],
  llama:['w....','ww...','.w...','.wwww','.wwww','.w..w'],
  lantern:['.k.','rYr','rYr','.k.','.k.','.k.'],
  column:['www','.w.','.w.','.w.','.w.','www'],
  cow:['....kk','bwwwwb','bwbwwb','b....b'],
};
const PX_SPR_PAL={
  tree:{g:'#5fae4a',G:'#86d06a',d:'#3f8a3a',D:'#2f6a30',o:'#8a5a3a'},blossom:{g:'#ffa8c8',G:'#ffd0e0',d:'#e87aa8',D:'#c85a88',o:'#8a5a3a'},
  autumn:{g:'#e8923a',G:'#ffc054',d:'#c86a2a',D:'#a8501e',o:'#8a5a3a'},pine:{g:'#3f8a54',G:'#5aa86a',d:'#2a6a44',o:'#6a4a30'},
  cypress:{g:'#3f8a54',G:'#5aa86a',d:'#2a6a44',o:'#6a4a30'},palm:{g:'#3f9a4a',G:'#6cc45a',o:'#9a7a50'},bamboo:{g:'#7cc45a',G:'#5a9a44'},
  acacia:{g:'#6aa040',G:'#86ba4a',d:'#4a7a30',o:'#5a3a2a'},baobab:{g:'#5f9a3a',G:'#7cba4a',o:'#a88a68',O:'#8a6c4e'},cactus:{g:'#4a9a5a',G:'#6aba70'},
  bush:{g:'#5fae4a',G:'#86d06a',d:'#3f8a3a'},rock:{l:'#b4b4be',r:'#94949e',d:'#70707a'},torii:{k:'#3a2a2a',r:'#d8433a'},
  lamp:{k:'#3a3a44',y:'#3a3a44',Y:'#ffe08a'},pole:{k:'#5a4a40'},llama:{w:'#f4ecd8'},lantern:{k:'#5a4038',r:'#d8433a',Y:'#ffe08a'},column:{w:'#f4f0e6'},
  cow:{k:'#3a2a2a',b:'#6a4a3a',w:'#f4ecd8'},
};
// Scenery pieces. C: {T tinted buffer, r rng, anim, lit, dark}; gx,gy: back corner of a 3x3 plot (or the cell, for small pieces).
const PX_OBJ: Record<string, any>={
  sprite(C,gx,gy,name,palName?: any){const rows=PX_SPR[name],x=isoX(gx+.5,gy+.5),y=isoY(gx+.5,gy+.5);
    C.T.shadow(x,y,Math.min(4,rows[0].length>>1));C.T.stamp(rows,x-(rows[0].length>>1),y-rows.length+1,PX_SPR_PAL[palName||name]);
    if(name==='lamp'||name==='lantern'){const ly=y-rows.length+2;if(C.dark>.2){C.T.raw(x,ly,'#fff6c0');for(const [dx,dy] of[[-2,0],[2,0],[0,-1],[-1,1],[1,1]])C.T.shade(x+dx,ly+dy,1.25);}}
  },
  windows(C,b,rowsK,o: any={}){const glass=C.dark>.2?null:(o.glass||'#5a7aa8');
    for(const k of rowsK){for(let i=1+(o.off||0);i<b.fw-1;i+=o.step||3){const lit=C.r()<(C.dark>.2?.7:0);b.lf(i,k,lit?'#ffe08a':glass||'#3a4468',lit);}
      for(let i=1;i<b.rw-1;i+=o.step||3){const lit=C.r()<(C.dark>.2?.6:0);b.rf(i,k,lit?'#f0c868':pxMix(glass||'#3a4468','#2a2440',.25),lit);}}},
  door(C,b,i,h=3,c='#5a3828'){for(let k=0;k<h;k++){b.lf(i,k,c);b.lf(i+1,k,c);}},
  smoke(C,x,y){C.anim.push((B,t)=>{for(let k=0;k<4;k++){const a=(t*.35+k/4)%1;const px=x+Math.round(Math.sin(a*5+k*2)*1.6+a*2),py=y-Math.round(a*9);B.raw(px,py,a<.5?'#e8e8f0':'#d0d0dc');if(a>.35)B.raw(px+1,py,'#dcdce6');if(a>.6)B.raw(px,py-1,'#d0d0dc');}});},
  fire(C,gx,gy){const x=isoX(gx+.5,gy+.5),y=isoY(gx+.5,gy+.5);C.T.rect(x-2,y,5,1,'#6a4a30');C.T.set(x-1,y+1,'#5a3a28');C.T.set(x+1,y+1,'#5a3a28');
    C.anim.push((B,t)=>{const f=Math.floor(t*6)%3;B.stamp([['.r.','ryr','ryr'],['r..','ryr','ryy'],['..r','ryr','yyr']][f],x-1,y-3,{r:'#ff7a3a',y:'#ffd866'});if(f===1)B.raw(x,y-4,'#ffb04a');
      const a=(t*.5)%1;B.raw(x+Math.round(Math.sin(a*7)*2),y-4-Math.round(a*7),a<.5?'#ffd866':'#c8c8d0');});
    if(C.dark>.1)for(let dy=-1;dy<=3;dy++)for(let dx=-5;dx<=5;dx++)if(Math.abs(dx)+Math.abs(dy*2)<7)C.T.shade(x+dx,y+dy,1.22);},
  flag(C,x,y,c){C.T.rect(x,y,1,5,'#5a4a4a');C.anim.push((B,t)=>{const f=Math.floor(t*4)%2;B.raw(x+1,y,c);B.raw(x+2,y+(f?0:1),c);B.raw(x+3,y+(f?1:0),c);B.raw(x+1,y+1,c);B.raw(x+2,y+(f?1:2),pxMix(c,'#000000',.15));});},
  eastHouse(C,gx,gy,o: any={}){const wall=o.wall||'#f2e8d4',roof=o.roof||'#565a6c',post=o.post||'#b8433a';
    C.T.box(gx-.15,gy+.35,3.3,2.3,1,pxF3('#d8d0c0','#c4bcac'));
    const b=C.T.box(gx,gy+.5,3,2,5,pxF3(wall,wall,.14),1);
    for(const i of[0,b.fw-1])for(let k=0;k<5;k++)b.lf(i,k,post);for(let k=0;k<5;k++)b.rf(b.rw-1,k,pxMix(post,'#2a2440',.2));
    PX_OBJ.door(C,b,5,3,'#6a4030');b.lf(2,2,C.dark>.2?'#ffe08a':'#8a6a50',C.dark>.2);b.lf(9,2,C.dark>.2?'#ffe08a':'#8a6a50',C.dark>.2);b.rf(3,2,'#7a5a44');
    const a=C.T.roof(gx-.45,gy+.05,3.9,2.9,5,pxR2(roof),6);C.T.set(a.x,a.y-1,o.tip||'#c9a04a');
    C.T.set(isoX(gx-.45,gy+2.95),isoY(gx-.45,gy+2.95)-7,roof);C.T.set(isoX(gx+3.45,gy+.05)-1,isoY(gx+3.45,gy+.05)-7,pxMix(roof,'#2a2440',.22));},
  pagoda(C,gx,gy,o: any={}){const wall=o.wall||'#f2e8d4',roof=o.roof||'#565a6c';let z=0;const cx=gx+1.5,cy=gy+1.5;
    C.T.box(cx-1.4,cy-1.4,2.8,2.8,1,pxF3('#d8d0c0','#c4bcac'));z=1;
    for(let k=0;k<3;k++){const s=2.1-k*.45;const b=C.T.box(cx-s/2,cy-s/2,s,s,3,pxF3(wall,wall,.14),z);b.lf(b.fw>>1,0,'#b8433a');b.lf(b.fw>>1,1,'#b8433a');
      const a=C.T.roof(cx-s/2-.4,cy-s/2-.4,s+.8,s+.8,2,pxR2(roof),z+3);z+=4;if(k===2){C.T.set(a.x,a.y-1,'#c9a04a');C.T.set(a.x,a.y-2,'#c9a04a');}}},
  torii(C,gx,gy){PX_OBJ.sprite(C,gx+1,gy+1.6,'torii');},
  cottage(C,gx,gy,o: any={}){const wall=o.wall||'#f0e4cc',roof=o.roof||'#c9a05a';
    const b=C.T.box(gx+.5,gy+.5,2,2,4,pxF3(wall,wall,.16));
    if(o.timber!==false){for(let k=0;k<4;k++){b.lf(0,k,'#7a5a3a');b.lf(b.fw-1,k,'#7a5a3a');}for(let i=0;i<b.fw;i++)b.lf(i,3,'#7a5a3a');}
    PX_OBJ.door(C,b,3,3);b.lf(6,2,C.dark>.2?'#ffe08a':'#6a8ab0',C.dark>.2);b.rf(3,2,'#5a6a8a');
    C.T.roof(gx+.2,gy+.2,2.6,2.6,5,pxR2(roof),4);
    if(o.chimney!==false){const cx=isoX(gx+2,gy+1.2),cy=isoY(gx+2,gy+1.2)-7;C.T.rect(cx,cy,1,3,'#8a6a5a');PX_OBJ.smoke(C,cx,cy-1);}},
  brickHouse(C,gx,gy,o: any={}){const wall=o.wall||'#c8785a';
    const b=C.T.box(gx+.5,gy+.5,2,2,8,pxF3(wall,wall,.2));PX_OBJ.windows(C,b,[2,5],{step:2});PX_OBJ.door(C,b,3,3,'#4a3428');
    C.T.roof(gx+.3,gy+.3,2.4,2.4,3,pxR2(o.roof||'#5a5058'),8);
    const cx=isoX(gx+2.1,gy+1.1),cy=isoY(gx+2.1,gy+1.1)-11;C.T.rect(cx,cy,1,3,'#7a5248');PX_OBJ.smoke(C,cx,cy-1);},
  rowHouse(C,gx,gy,o: any={}){for(let k=0;k<3;k++){const wall=k%2?'#b8644a':'#c8805e';
      const b=C.T.box(gx+k,gy+.6,1,1.8,7+k%2,pxF3('#5a5058',wall,.2));PX_OBJ.windows(C,b,[2,5],{step:2});b.lf(1,0,'#4a3428');b.lf(1,1,'#4a3428');}
    const cx=isoX(gx+1.5,gy+1),cy=isoY(gx+1.5,gy+1)-11;C.T.rect(cx,cy,1,3,'#7a5248');PX_OBJ.smoke(C,cx,cy-1);},
  mudHouse(C,gx,gy,o: any={}){const wall=o.wall||'#dcc098';
    const b=C.T.box(gx+.4,gy+.4,2.2,2.2,5,pxF3(pxMix(wall,'#ffffff',.12),wall,.16));PX_OBJ.door(C,b,3,3,'#4a3020');b.lf(7,3,'#4a3020');b.rf(3,3,'#3a2418');b.rf(6,3,'#3a2418');
    C.T.box(gx+.4,gy+.4,2.2,2.2,1,pxF3(pxMix(wall,'#ffffff',.12),pxMix(wall,'#ffffff',.06),.12),5,{crenel:o.crenel});
    if(C.r()<.6){const b2=C.T.box(gx+.5,gy+.5,1.1,1.1,3,pxF3(pxMix(wall,'#ffffff',.12),wall,.16),6);b2.lf(2,1,'#4a3020');}
    if(o.awning){C.T.box(gx+.2,gy+2.6,1.4,.6,1,pxF3(o.awning,o.awning,.2),4);}},
  hut(C,gx,gy,o: any={}){const wall=o.wall||'#b88a5a';const b=C.T.box(gx+.85,gy+.85,1.5,1.5,3,pxF3(wall,wall,.2));b.lf(2,0,'#3a2418');b.lf(2,1,'#3a2418');b.lf(3,0,'#3a2418');b.lf(3,1,'#3a2418');
    C.T.roof(gx+.4,gy+.4,2.4,2.4,6,pxR2(o.roof||'#e0b85a',.2),3);},
  stilt(C,gx,gy,o: any={}){for(const [px,py] of[[.6,2.4],[2.4,2.4],[2.4,.6]]){const x=isoX(gx+px,gy+py),y=isoY(gx+px,gy+py);C.T.rect(x,y-4,1,4,'#6a4a30');}
    const b=C.T.box(gx+.5,gy+.5,2,2,3,pxF3('#b8845a','#a8744a',.2),4);b.lf(3,0,'#4a3020');b.lf(3,1,'#4a3020');b.lf(6,1,'#4a3020');
    C.T.roof(gx+.1,gy+.1,2.8,2.8,6,pxR2('#c9a05a',.2),7);
    {const x=isoX(gx+1,gy+2.5),y=isoY(gx+1,gy+2.5);for(let k=0;k<4;k++)C.T.set(x-k,y-4+k,'#7a5a3a');}},
  tent(C,gx,gy,o: any={}){const c=o.c||'#c9a878';const a=C.T.roof(gx+.5,gy+.5,2,2,7,pxR2(c,.2));const x=isoX(gx+1.5,gy+2.5),y=isoY(gx+1.5,gy+2.5);
    C.T.set(a.x,a.y-1,'#6a4a30');C.T.set(a.x-1,a.y-2,'#6a4a30');C.T.set(a.x+1,a.y-2,'#6a4a30');for(let k=0;k<3;k++){C.T.set(x-3,y-2-k,'#4a3428');if(k<2)C.T.set(x-2,y-2-k,'#4a3428');}
    if(o.stripe)for(let k=1;k<6;k+=2)C.T.set(a.x-k,a.y+k+1,o.stripe);},
  cave(C,gx,gy){const rock=pxF3('#a8a4b0','#8c8894',.2);const b=C.T.box(gx,gy,3,3,6,rock);C.T.box(gx+.4,gy+.3,2.1,2.1,4,pxF3('#b4b0bc','#98949f',.2),6);C.T.box(gx+.9,gy+.7,1,1,3,pxF3('#bcb8c4','#a09ca8',.2),10);
    for(let i=3;i<8;i++)for(let k=0;k<(i===3||i===7?3:4);k++)b.lf(i,k,'#2a2430');
    for(const [i,k] of[[1,4],[9,3],[10,1]])b.lf(i,k,'#78747f');b.rf(4,3,'#5f5b66');b.rf(8,2,'#5f5b66');},
  hill(C,gx,gy,o: any={}){const top=o.top||'#8fd36a',side=o.side||'#9a7a54';
    C.T.box(gx,gy,3,3,4,pxF3(top,side,.2));C.T.box(gx+.5,gy+.4,2,2,4,pxF3(top,side,.2),4);C.T.box(gx+1,gy+.8,1,1,3,pxF3(o.cap||top,o.capSide||side,.2),8);
    if(o.tree){PX_OBJ.sprite(C,gx+2.2,gy+2.2,o.tree==='pine'?'pine':'tree',o.tree);}},
  peak(C,gx,gy,o: any={}){const c=o.c||'#8a94b0';C.T.roof(gx-.5,gy-.5,4,4,o.h||19,pxR2(c,.22));const k=4*5/(o.h||19);C.T.roof(gx+1.5-k/2,gy+1.5-k/2,k,k,5,pxR2('#ffffff',.1),(o.h||19)-5);},
  pyramid(C,gx,gy,o: any={}){const s=o.s||4;C.T.roof(gx,gy,s,s,s*3.3,pxR2(o.c||'#ecc880',.2));if(s>3){const cx=isoX(gx+s/2,gy+s/2);for(let k=3;k<s*3;k+=3)C.T.set(cx-k*.6,isoY(gx+s/2,gy+s/2)-s*3.3+k+2,'#d8b468');}},
  ziggurat(C,gx,gy,o: any={}){const c=o.c||'#d4a86a',cs=[c,pxMix(c,'#ffffff',.1),pxMix(c,'#ffffff',.18)];let z=0;
    for(let k=0;k<3;k++){const s=4-k*1.1,off=k*.55;const b=C.T.box(gx+off,gy+off,s,s,3,pxF3(pxMix(cs[k],'#ffffff',.15),cs[k],.2),z);for(let q=0;q<3;q++){b.lf((b.fw>>1)-1,q,'#f0d8a8');b.lf(b.fw>>1,q,'#f0d8a8');}z+=3;}
    const t=C.T.box(gx+1.6,gy+1.6,.8,.8,3,pxF3('#8ab8d8','#6a98c0',.2),z);t.lf(1,0,'#3a2a2a');t.lf(1,1,'#3a2a2a');},
  stepPyramid(C,gx,gy){let z=0;for(let k=0;k<4;k++){const s=4-k*.85,off=k*.425;const c=k%2?'#a4a894':'#b0b4a0';const b=C.T.box(gx+off,gy+off,s,s,3,pxF3(pxMix(c,'#ffffff',.14),c,.22),z);for(let q=0;q<3;q++){b.lf((b.fw>>1)-1,q,'#d4d8c4');b.lf(b.fw>>1,q,'#d4d8c4');}z+=3;}
    const t=C.T.box(gx+1.55,gy+1.55,.9,.9,3,pxF3('#c8584a','#b8483c',.2),z);t.lf(1,0,'#2a2420');t.lf(1,1,'#2a2420');t.lf(2,0,'#2a2420');},
  temple(C,gx,gy,o: any={}){C.T.box(gx-.1,gy+.3,3.2,2.4,1,pxF3('#ece6d8','#d8d2c4',.14));C.T.box(gx+.05,gy+.45,2.9,2.1,1,pxF3('#f4f0e6','#e0dace',.14),1);
    const b=C.T.box(gx+.3,gy+.7,2.4,1.6,6,pxF3('#f4f0e6','#b8b0a0',.2),2);
    for(let i=0;i<b.fw;i++)if(i%3===0)for(let k=0;k<6;k++)b.lf(i,k,'#fbf8f0');for(let i=0;i<b.rw;i++)if(i%3===0)for(let k=0;k<6;k++)b.rf(i,k,'#dcd6c8');
    C.T.box(gx+.2,gy+.6,2.6,1.8,1,pxF3('#f4f0e6','#ece6d8',.14),8);C.T.roof(gx+.2,gy+.6,2.6,1.8,3,pxR2(o.roof||'#e8e2d4',.16),9);},
  church(C,gx,gy,o: any={}){const wall=o.wall||'#e4dccc',roof=o.roof||'#7a5a4a';
    const b=C.T.box(gx+.3,gy+.8,2.4,1.6,6,pxF3(wall,wall,.16));for(const i of[2,5,8]){b.lf(i,2,C.dark>.2?'#ffe08a':'#6a8ab0',C.dark>.2);b.lf(i,3,C.dark>.2?'#ffe08a':'#6a8ab0',C.dark>.2);}
    C.T.roof(gx+.1,gy+.6,2.8,2,4,pxR2(roof),6);
    const t=C.T.box(gx+.3,gy+1.4,1,1,12,pxF3(wall,wall,.16));t.lf(1,0,'#4a3428');t.lf(1,1,'#4a3428');t.lf(2,0,'#4a3428');t.lf(2,1,'#4a3428');t.lf(2,8,'#4a3428');t.lf(1,8,'#4a3428');
    const a=C.T.roof(gx+.15,gy+1.25,1.3,1.3,7,pxR2(roof),12);C.T.set(a.x,a.y-1,'#c9a04a');C.T.set(a.x,a.y-2,'#c9a04a');C.T.set(a.x-1,a.y-2,'#c9a04a');C.T.set(a.x+1,a.y-2,'#c9a04a');C.T.set(a.x,a.y-3,'#c9a04a');},
  castle(C,gx,gy,o: any={}){const st=o.c||'#b4b0ac';const b=C.T.box(gx,gy+.3,3,2.7,6,pxF3(pxMix(st,'#ffffff',.12),st,.2),0,{crenel:true});
    for(let k=0;k<4;k++){b.lf(5,k,'#3a2a24');b.lf(6,k,'#3a2a24');}b.lf(4,0,'#3a2a24');b.lf(4,1,'#3a2a24');b.lf(7,0,'#3a2a24');b.lf(7,1,'#3a2a24');b.lf(2,3,'#4a4450');b.lf(10,3,'#4a4450');b.rf(3,3,'#3a3440');b.rf(7,3,'#3a3440');
    const k2=C.T.box(gx+.9,gy+.9,1.3,1.3,13,pxF3(pxMix(st,'#ffffff',.18),pxMix(st,'#ffffff',.06),.2),0,{crenel:true});k2.lf(2,9,'#4a4450');k2.rf(2,9,'#3a3440');
    const t=C.T.box(gx-.1,gy+2.3,.9,.9,9,pxF3(pxMix(st,'#ffffff',.18),pxMix(st,'#ffffff',.06),.2),0,{crenel:true});t.lf(1,6,'#4a4450');
    PX_OBJ.flag(C,Math.round(k2.topX),Math.round(k2.topY)-6,o.flag||'#d8433a');},
  mosque(C,gx,gy,o: any={}){const wall=o.wall||'#ecdcb8',dome=o.dome||'#4aa8b8';
    const b=C.T.box(gx+.3,gy+.3,2.4,2.4,5,pxF3(pxMix(wall,'#ffffff',.14),wall,.16));for(let k=0;k<4;k++){b.lf(4,k,'#5a4030');b.lf(5,k,'#5a4030');}b.lf(3,0,'#5a4030');b.lf(3,1,'#5a4030');b.lf(3,2,'#5a4030');b.lf(6,0,'#5a4030');b.lf(6,1,'#5a4030');b.lf(6,2,'#5a4030');b.lf(1,3,'#4a6a8a');b.lf(8,3,'#4a6a8a');b.rf(3,3,'#3a5a7a');b.rf(6,3,'#3a5a7a');
    C.T.oval(Math.round(b.topX),Math.round(b.topY)-2,4,4,dome,pxMix(dome,'#2a2440',.22));C.T.set(Math.round(b.topX)-1,Math.round(b.topY)-5,pxMix(dome,'#ffffff',.4));C.T.rect(Math.round(b.topX),Math.round(b.topY)-8,1,2,'#e8c048');
    if(o.minaret!==false){const m=C.T.box(gx+2.5,gy+2.5,.6,.6,14,pxF3(pxMix(wall,'#ffffff',.14),wall,.16));const a=C.T.roof(gx+2.35,gy+2.35,.9,.9,3,pxR2(dome),14);C.T.set(a.x,a.y-1,'#e8c048');m.lf(1,10,'#5a4030');}},
  shikhara(C,gx,gy,o: any={}){const c=o.c||'#d8a070';const b=C.T.box(gx+.3,gy+.3,2.4,2.4,4,pxF3(pxMix(c,'#ffffff',.14),c,.2));for(let k=0;k<3;k++){b.lf(4,k,'#4a2a1c');b.lf(5,k,'#4a2a1c');}
    let z=4;for(let k=0;k<5;k++){const s=1.9-k*.33;C.T.box(gx+1.5-s/2,gy+1.5-s/2,s,s,2,pxF3(pxMix(c,'#ffffff',.2),k%2?c:pxMix(c,'#ffffff',.1),.2),z);z+=2;}
    const x=isoX(gx+1.5,gy+1.5),y=isoY(gx+1.5,gy+1.5)-z;C.T.rect(x-1,y-1,2,1,'#e8c048');C.T.set(x,y-2,'#e8c048');},
  stupa(C,gx,gy){const b=C.T.box(gx+.3,gy+.3,2.4,2.4,2,pxF3('#fbf7ee','#e8e2d4',.14));C.T.box(gx+.7,gy+.7,1.6,1.6,1,pxF3('#fbf7ee','#e8e2d4',.14),2);
    const x=Math.round(b.topX),y=Math.round(b.topY);C.T.oval(x,y-3,4,3,'#fbf7ee','#dcd6c8');C.T.rect(x-1,y-8,2,2,'#e8e2d4');for(let k=0;k<4;k++)C.T.set(x,y-9-k,'#e8c048');},
  factory(C,gx,gy,o: any={}){const wall=o.wall||'#9a6a5a';const b=C.T.box(gx,gy+.5,3,2,6,pxF3('#6a6068',wall,.2));PX_OBJ.windows(C,b,[2,3],{step:3});PX_OBJ.door(C,b,5,2,'#3a2a2a');
    for(let k=0;k<3;k++)C.T.roof(gx+k,gy+.5,1,2,2,['#7a7078','#5a5058'],6);
    const ch=C.T.box(gx+2.2,gy+.7,.6,.6,15,pxF3('#8a5a4c','#8a5a4c',.2));ch.lf(0,13,'#d8d0c8');ch.lf(1,13,'#d8d0c8');ch.rf(0,13,'#b8b0a8');ch.rf(1,13,'#b8b0a8');PX_OBJ.smoke(C,Math.round(ch.topX),Math.round(ch.topY)-1);},
  apartment(C,gx,gy,o: any={}){const wall=o.wall||'#e8e0d8';const b=C.T.box(gx+.4,gy+.4,2.2,2.2,o.h||15,pxF3('#a89a94',wall,.16));PX_OBJ.windows(C,b,[2,5,8,11].filter(k=>k<(o.h||15)-1),{step:2,glass:'#6aa8d8'});PX_OBJ.door(C,b,4,2,'#5a4a4a');
    C.T.box(gx+1,gy+1,.6,.6,2,pxF3('#b8aaa4','#988a84',.2),o.h||15);},
  tower(C,gx,gy,o: any={}){const h=o.h||22,c=o.c||'#7a9ac8';const b=C.T.box(gx+.5,gy+.5,2,2,h,pxF3(pxMix(c,'#ffffff',.3),c,.24));
    for(let k=1;k<h-1;k+=2){for(let i=0;i<b.fw;i++){const lit=C.dark>.2&&C.r()<.45;b.lf(i,k,lit?'#ffe9a8':pxMix(c,'#ffffff',i%3?.28:.5),lit);}for(let i=0;i<b.rw;i++){const lit=C.dark>.2&&C.r()<.35;b.rf(i,k,lit?'#f0c868':pxMix(c,'#1a2040',i%3?.1:.28),lit);}}
    const x=Math.round(b.topX),y=Math.round(b.topY);C.T.rect(x,y-4,1,4,'#5a5a68');C.anim.push((B,t)=>{if(Math.floor(t*1.2)%2)B.raw(x,y-5,'#ff5a5a');});},
  farmhouse(C,gx,gy,o: any={}){const b=C.T.box(gx+.5,gy+.5,2,2,4,pxF3('#f8f4ec','#f0ece4',.16));PX_OBJ.door(C,b,3,3,'#6a4a30');b.lf(6,2,C.dark>.2?'#ffe08a':'#6aa8d8',C.dark>.2);b.rf(3,2,'#5a8ab8');
    C.T.roof(gx+.25,gy+.25,2.5,2.5,5,pxR2(o.roof||'#c8544a'),4);const cx=isoX(gx+2,gy+1.2),cy=isoY(gx+2,gy+1.2)-7;C.T.rect(cx,cy,1,3,'#8a6a5a');PX_OBJ.smoke(C,cx,cy-1);},
  barn(C,gx,gy){const b=C.T.box(gx+.4,gy+.6,2.2,1.8,5,pxF3('#b8483c','#b8483c',.22));for(let k=0;k<4;k++){b.lf(3,k,'#f4ecd8');b.lf(6,k,'#f4ecd8');}for(let i=3;i<7;i++)b.lf(i,3,'#f4ecd8');b.lf(4,0,'#6a2a24');b.lf(5,0,'#6a2a24');b.lf(4,1,'#6a2a24');b.lf(5,1,'#6a2a24');
    C.T.roof(gx+.2,gy+.4,2.6,2.2,4,pxR2('#6a6470'),5);
    const s=C.T.box(gx+2.5,gy+2.3,.7,.7,9,pxF3('#d8dce4','#c4c8d4',.2));C.T.oval(Math.round(s.topX),Math.round(s.topY)-1,1,1,'#e4e8f0','#b4b8c4');},
  windmill(C,gx,gy,o: any={}){const b=C.T.box(gx+1,gy+1,1.2,1.2,9,pxF3('#f4ecdc','#ece4d4',.18));b.lf(2,0,'#5a3828');b.lf(2,1,'#5a3828');b.lf(2,5,'#5a6a8a');C.T.roof(gx+.85,gy+.85,1.5,1.5,3,pxR2('#8a5a4a'),9);
    const x=isoX(gx+1,gy+2.2)+2,y=isoY(gx+1,gy+2.2)-9;
    C.anim.push((B,t)=>{const f=Math.floor(t*3)%4,c='#6a4a30',s='#f4ecd8';const arms=[[[1,0],[0,1],[-1,0],[0,-1]],[[1,1],[-1,1],[-1,-1],[1,-1]]][f%2];
      for(const [dx,dy] of arms)for(let k=1;k<=4;k++){B.raw(x+dx*k,y+dy*k*(dx&&dy?1:1),c);if(k>1)B.raw(x+dx*k+(dy?1:0)*(dx?0:1),y+dy*k+(dx?1:0)*(dy?0:1),s);}B.raw(x,y,'#3a2a2a');});},
  moai(C,gx,gy){const b=C.T.box(gx+.3,gy+.3,.8,.8,9,pxF3('#8c8c94','#7a7a84',.24));for(let i=0;i<b.fw;i++)b.lf(i,6,'#4a4a54');b.lf(2,5,'#4a4a54');b.lf(2,4,'#94949c');b.lf(1,2,'#4a4a54');b.lf(2,2,'#4a4a54');C.T.box(gx+.25,gy+.25,.9,.9,1,pxF3('#a0584a','#904838',.2),9);},
  obelisk(C,gx,gy){C.T.box(gx+.1,gy+.1,.8,.8,1,pxF3('#e0c890','#c8b078',.2));const b=C.T.box(gx+.3,gy+.3,.45,.45,12,pxF3('#f0d8a0','#e0c488',.22),1);C.T.roof(gx+.3,gy+.3,.45,.45,2,pxR2('#e8c048'),13);for(const k of[3,6,9])b.lf(0,k,'#b89858');},
  sphinx(C,gx,gy){C.T.box(gx,gy+.3,2,.9,2,pxF3('#e8c880','#d8b468',.2));const h=C.T.box(gx,gy+.9,.8,.6,5,pxF3('#f0d090','#e0bc74',.2));h.lf(1,3,'#5a4030');C.T.box(gx-.05,gy+.85,.9,.7,1,pxF3('#e8b830','#4a6ab8',.2),5);},
  ruins(C,gx,gy){for(const [dx,dy,h] of[[0,.6,7],[.9,.6,4],[1.8,.6,6]]){C.T.box(gx+dx,gy+dy,.5,.5,h,pxF3('#f4f0e6','#e4dfd2',.18));}C.T.box(gx,gy+.6,1.4,.5,1,pxF3('#f4f0e6','#e4dfd2',.18),7);},
  well(C,gx,gy){const b=C.T.box(gx+.15,gy+.15,.7,.7,2,pxF3('#3a5a8a','#a8a4a0',.2));C.T.rect(Math.round(b.topX)-2,Math.round(b.topY)-4,1,4,'#6a4a30');C.T.rect(Math.round(b.topX)+2,Math.round(b.topY)-4,1,4,'#6a4a30');C.T.rect(Math.round(b.topX)-2,Math.round(b.topY)-5,5,1,'#8a5a3a');},
  haystack(C,gx,gy){C.T.shadow(isoX(gx+.5,gy+.5),isoY(gx+.5,gy+.5)+1,3);C.T.roof(gx,gy,1,1,4,pxR2('#f0d070',.18));},
  stall(C,gx,gy,o: any={}){const b=C.T.box(gx+.1,gy+.2,.9,.6,2,pxF3('#b8845a','#a8744a',.2));b.lf(1,1,'#e85a5a');b.lf(2,1,'#f0b83a');
    const x0=isoX(gx+.1,gy+.8),y0=isoY(gx+.1,gy+.8);C.T.rect(x0,y0-5,1,5,'#6a4a30');C.T.rect(isoX(gx+1,gy+.8)-1,isoY(gx+1,gy+.8)-5,1,5,'#6a4a30');
    const c=o.c||pxPick(C.r,['#d8433a','#4a8ad8','#e8a030']);const t=C.T.box(gx-.1,gy,1.3,1,1,pxF3(c,'#fbf7ee',.1),5);for(let i=0;i<t.fw;i+=2)t.lf(i,0,c);},
  boat(C,gx,gy,o: any={}){const x=isoX(gx+.5,gy+.5),y=isoY(gx+.5,gy+.5),sail=o.sail||'#f4f0e6';
    C.anim.push((B,t)=>{const b=Math.floor(t*1.5+gx)%2;B.stamp(['....m..','...sm..','..ssm..','.sssm..','....m..','hhhhhhh','.hhhhh.'],x-3,y-6+b,{m:'#6a4a30',s:sail,h:'#8a5a3a'});B.raw(x-4,y+1,'#a8d8f0');B.raw(x+4,y+1,'#a8d8f0');});},
  wall(C,gx,gy,o: any={}){for(let i=0;i<o.n;i++){const tower=i%4===1;C.T.box(gx+i,gy,1,.7,tower?6:4,pxF3('#c8b89a','#b8a88a',.2),0,{crenel:true});}},
  fence(C,gx,gy,o: any={}){for(let i=0;i<o.n;i++){const x=isoX(gx+i+.5,gy),y=isoY(gx+i+.5,gy);C.T.rect(x,y-2,1,2,'#a87a4a');C.T.set(x+1,y-1,'#c49a6a');C.T.set(x+2,y,'#c49a6a');C.T.set(x-1,y-2,'#c49a6a');}},
  flowers(C,gx,gy){const x=isoX(gx+.5,gy+.5),y=isoY(gx+.5,gy+.5);for(let k=0;k<3;k++){const dx=Math.floor(C.r()*7)-3,dy=Math.floor(C.r()*3)-1;C.T.set(x+dx,y+dy,pxPick(C.r,['#ffffff','#ff9ab8','#ffe066','#ff7a6a']));C.T.set(x+dx,y+dy+1,'#4f9e38');}},
  reeds(C,gx,gy){const x=isoX(gx+.5,gy+.5),y=isoY(gx+.5,gy+.5);for(const dx of[-2,0,2]){C.T.rect(x+dx,y-3,1,3,'#5a9a44');C.T.set(x+dx,y-4,'#8a5a3a');}},
  lotus(C,gx,gy){const x=isoX(gx+.5,gy+.5),y=isoY(gx+.5,gy+.5);C.T.rect(x-1,y,3,1,'#5aae5a');C.T.set(x,y-1,'#ffa8c8');C.T.rect(x+3,y+1,2,1,'#5aae5a');},
};
for(const name of ['tree','pine','cypress','palm','bamboo','acacia','baobab','cactus','bush','rock','lamp','pole','llama','lantern','column','cow'])PX_OBJ[name]=(C,gx,gy)=>PX_OBJ.sprite(C,gx,gy,name);
PX_OBJ.blossom=(C,gx,gy)=>PX_OBJ.sprite(C,gx,gy,'tree','blossom');PX_OBJ.autumn=(C,gx,gy)=>PX_OBJ.sprite(C,gx,gy,'tree','autumn');
function pxCulture(p){
  if(p.id===CHIANG_ID&&p.year>=1912)return 'republic';
  const k=p.profile,y=p.year,c=p.historical?.country;
  if(y>=1945)return /农|牧|渔|采集|猎/.test(p.role||'')?'modernRural':'modern';
  if(k==='early'||y<-8000)return 'stone';
  if(c==='KR'||c==='KP'||k==='korea')return 'korea';
  if(k==='eastafrica')return 'eastafrica';
  if(k==='vietnam'||k==='thai'||k==='filipino')return 'seasia';
  if(k==='southasiaMuslim')return 'india';
  if(k==='turkish')return y>=1450&&y<1923?'ottoman':'arab';
  if(c==='JP'||k==='japan')return y>=1890?'interwar':'japan';
  if(k==='chinaEarly'||k==='chinaImperial'||k==='chinaModern')return y>=1912?'republic':y>=1645?'qing':'china';
  if(k==='india'||k==='tamil')return 'india';
  if(k==='southeast'||k==='indoModern')return 'seasia';
  if(k==='westAncient')return 'mesopotamia';
  if(k==='iran'||k==='persian')return 'persia';
  if(k==='west')return y>=1450&&y<1923?'ottoman':'arab';
  if(k==='swahili')return 'swahili';
  if(k==='africa')return p.region==='东非'?'eastafrica':'westafrica';
  if(k==='egypt')return 'egypt';
  if(k==='nileLate')return y<400?'classical':'arab';
  if(k==='mediterranean')return y<500?'classical':'medieval';
  if(k==='americaEarly')return 'mesoamerica';
  if(k==='andes')return 'andes';
  if(k==='ocean')return 'oceania';
  return y<1500?'medieval':y<1690?'renaissance':y<1800?'georgian':y<1914?'victorian':'interwar';
}
// ---- figures: half templates, mirrored. k outline, h/H hair, s skin, e eye, p cheek, a/A headwear, c/C cloth, d trim, t legs, o shoes ----
const PX_HEADS={
  short:['.....','..kkk','.khhh','khhHh','khhhh','khsss','ksses','kpsss','.ksss'],
  crop:['.....','..kkk','.khhh','khHhh','khsss','kssss','ksses','kpsss','.ksss'],
  bald:['.....','..kkk','.ksss','kssss','kssss','kssss','ksses','kpsss','.ksss'],
  topknot:['....k','...kh','..kkh','.khhh','khhHh','khsss','ksses','kpsss','.ksss'],
  bun:['...kk','..khh','.kkhh','.khhh','khhHh','khsss','ksses','kpsss','.ksss'],
  long:['.....','..kkk','.khhh','khHhh','khhhh','khhss','khses','khpss','khkss'],
  bob:['.....','..kkk','.khhh','khHhh','khhhh','khhss','khses','khpss','.kkss'],
  afro:['.kkkk','khhhh','khhhh','khhHh','khhhh','khsss','ksses','kpsss','.ksss'],
  tails:['.....','..kkk','kkhhh','khHhh','khhhh','khsss','kkses','khpss','khkss'],
  scarf:['.....','..kkk','.kaaa','kaaAa','kaaaa','kasss','kases','kapss','kakss'],
  turban:['..kkk','.kaaa','kaaAa','kaaaa','kkaaa','khsss','ksses','kpsss','.ksss'],
  helmet:['....k','..kka','.kaaa','kaaAa','kaaaa','kasss','kases','kpsss','.ksss'],
  hood:['.....','..kkk','.kaaa','kaaAa','kaass','kasss','kases','kapss','.kass'],
  nemes:['.....','..kkk','.kaaa','kaAaa','kaaaa','kasss','kAses','kapss','kAkss'],
};
const PX_BODIES={
  robe:['kcccd','kcCcc','kcCcc','.kCcc','..kok'],
  sash:['kcccd','kcCcc','kdddd','.kCcc','..kok'],
  shirt:['.kccd','kccCc','kscCc','..ktt','..kok'],
  dress:['.kccd','kccCc','.kcCc','kccCc','..kok'],
  bare:['.ksss','kssss','kssss','..kcc','..ksk'],
  wrap:['.kscc','kscCc','ksccc','..kCc','..ksk'],
  toga:['kccds','kcCcd','kcCcc','.kCcc','..ksk'],
  armor:['kaaad','kaAaa','ksccc','..ktt','..kok'],
  suit:['.kccd','kccCd','kscCc','..ktt','..kok'],
  child:['.kccd','.kcCc','..kok'],
  childBare:['.kssc','.kscc','..ksk'],
  baby:['.kccc','.kkkk'],
};
const PX_SKIN={'东亚':['#ffe0c4','#f8d0ac','#f0c49c'],'东南亚':['#e8b88c','#d8a478','#c8946a'],'南亚':['#d8a070','#c08a5c','#a8744c'],'西亚':['#f0c8a0','#e0b088','#d09c74'],
  '北非':['#e0b088','#c8946a','#b88058'],'东非':['#8a5a40','#74482f','#5f3a26'],'西非':['#7a4a32','#643a26','#52301f'],'欧洲':['#ffe4cc','#ffd8bc','#f4c8a8'],
  '美洲':['#d8a074','#c88c60','#e8b890'],'大洋洲':['#c08a5c','#a8744c','#d8a070']};
const PX_CLOTH={
  plain:['#f4ecd8','#e0d4b8','#c8b890','#a89878','#d8c8a8'],earth:['#a8744a','#8a6a44','#c49a6a','#7a5a3a','#b8946a'],
  bright:['#e85a5a','#4a8ad8','#f0b83a','#5ab86a','#b86ad8','#f08a4a','#3ab8b8'],soft:['#f4a6b8','#a8c8ec','#f8d88a','#b8e0a8','#d8b8ec','#ffc8a0'],
  deep:['#3a4a7a','#7a2a3a','#2a5a4a','#4a3a6a','#5a4a3a'],dark:['#3a3a48','#4a4a5a','#5a4a44','#2a3a54'],white:['#fbf7ee','#f0ece0'],
  royal:['#b8283a','#6a3aa8','#e8b830','#2a4aa8'],
};
// per culture: [male heads, female heads, male bodies, female bodies, cloth groups, hat chance list]
const PX_DRESS={
  stone:[['short','crop','long'],['long','tails'],['bare','wrap'],['wrap'],['earth'],[]],
  china:[['topknot'],['bun','long'],['robe','sash'],['robe','sash'],['plain','soft','deep'],[['conical',.25,'farm']]],
  qing:[['crop','bald'],['bun'],['robe','sash'],['robe','sash'],['deep','plain','soft'],[['conical',.25,'farm'],['skullcap',.3]]],
  republic:[['short','crop'],['bob','bun'],['robe','suit'],['dress','robe'],['deep','dark','plain','soft'],[]],
  korea:[['topknot'],['bun','long'],['robe'],['robe','dress'],['white','soft'],[['gat',.35]]],
  japan:[['topknot','crop'],['bun','long'],['sash'],['sash'],['deep','plain','soft'],[['conical',.2,'farm']]],
  india:[['short','turban'],['long','scarf'],['wrap','robe'],['robe','dress'],['bright','white'],[]],
  seasia:[['short','crop'],['long','bun'],['wrap','bare'],['dress','robe'],['bright','earth'],[['conical',.3,'farm']]],
  mesopotamia:[['short','long'],['long','scarf'],['wrap','toga'],['robe'],['plain','earth'],[]],
  persia:[['turban','short'],['scarf','long'],['robe','sash'],['robe'],['bright','deep'],[]],
  arab:[['turban','hood'],['scarf'],['robe'],['robe'],['white','plain','deep'],[]],
  ottoman:[['turban','short'],['scarf'],['robe','sash'],['robe'],['bright','deep'],[['fez',.3]]],
  swahili:[['crop','turban'],['scarf','bun'],['robe','wrap'],['dress','robe'],['white','bright'],[]],
  eastafrica:[['crop','bald'],['crop','bun'],['wrap','toga'],['dress','wrap'],['bright','earth'],[]],
  westafrica:[['crop','afro'],['afro','scarf'],['robe','wrap'],['dress'],['bright'],[]],
  egypt:[['short','crop','bald'],['long','bob'],['bare','wrap'],['dress'],['white'],[]],
  classical:[['short','crop'],['bun','long'],['toga'],['robe','toga'],['white','plain'],[]],
  medieval:[['short','bob','hood'],['long','scarf','hood'],['shirt','robe'],['dress'],['earth','deep','plain'],[]],
  renaissance:[['bob','short'],['bun','long'],['shirt','suit'],['dress'],['deep','royal','earth'],[['beret',.3]]],
  georgian:[['bob','short'],['bun','long'],['suit'],['dress'],['deep','soft','royal'],[['tricorn',.3]]],
  victorian:[['short','crop'],['bun'],['suit','shirt'],['dress'],['dark','deep'],[['tophat',.3],['flatcap',.25]]],
  interwar:[['short','crop'],['bob','bun'],['suit','shirt'],['dress'],['dark','deep','earth'],[['flatcap',.25],['fedora',.2]]],
  modern:[['short','crop'],['long','bob','tails','bun'],['shirt'],['shirt','dress'],['bright','soft','dark','white'],[['cap',.12]]],
  modernRural:[['short','crop'],['long','bob','scarf'],['shirt'],['shirt','dress'],['earth','bright','plain'],[['straw',.4]]],
  mesoamerica:[['short','long'],['long','tails'],['bare','wrap'],['dress'],['white','bright'],[['feather',.2]]],
  andes:[['short','bob'],['tails','long'],['robe','shirt'],['dress'],['bright','earth'],[['chullo',.4]]],
  oceania:[['afro','short','long'],['long','afro'],['bare','wrap'],['wrap','dress'],['earth','bright'],[['flower',.3]]],
};
const PX_HATS={ // drawn over the head; x offset from figure left, y offset from head top
  conical:[['....yy....','..yyyyyy..','yyyYYYYyyy'],0,2,{y:'#e8c878',Y:'#c8a458'}],
  straw:[['...yyyy...','...yYYy...','yyyyyyyyyy'],0,1,{y:'#f0d078',Y:'#b8433a'}],
  skullcap:[['...kkkk...','..kaaaak..'],0,1,{k:'#2a2430',a:'#3a3448'}],
  gat:[['...kkkk...','...kkkk...','kkkkkkkkkk'],0,0,{k:'#2a2430'}],
  fez:[['...rrrr...','...rrrr...'],0,0,{r:'#c8343a'}],
  beret:[['..aaaaa...','.aaaaaaa..'],0,1,{a:'#7a2a3a'}],
  tricorn:[['..kkkkkk..','kkkkkkkkkk'],0,1,{k:'#2a2430'}],
  tophat:[['...kkkk...','...kkkk...','...kkkk...','.kkkkkkkk.'],0,-1,{k:'#2a2430'}],
  flatcap:[['..aaaaaa..','.aaaaaaaaa'],0,1,{a:'#6a5a4a'}],
  fedora:[['...aaaa...','...AAAA...','.aaaaaaaa.'],0,0,{a:'#5a4a44',A:'#2a2430'}],
  cap:[['..aaaaaa..','.aaaaaaaaa'],0,1,{a:'#e85a5a'}],
  feather:[['.g.r.y.r.g','.g.r.y.r.g','..gggggg..'],0,-1,{g:'#3ab86a',r:'#e85a5a',y:'#f0b83a'}],
  chullo:[['...rrrr...','..ryyyyr..','.rrrrrrrr.'],0,1,{r:'#d8433a',y:'#f0b83a'}],
  flower:[['.t........','tyt.......','.t........'],1,3,{t:'#ff7aa8',y:'#ffe066'}],
  crown:[['..g.gg.g..','..gggggg..'],0,0,{g:'#f0c040'}],
  laurel:[['..g....g..','.g......g.'],0,2,{g:'#5ab86a'}],
  wig:[['..wwwwww..','.wwwwwwww.','wwww..wwww','ww......ww','ww......ww'],0,1,{w:'#f0ece4'}],
};
const PX_ITEMS={ // right-hand side
  hoe:[['.mm','.n.','.n.','.n.','.n.','.n.'],10,7,{m:'#9aa3a8',n:'#8a6a44'}],
  spear:[['.m.','.m.','.n.','.n.','.n.','.n.','.n.','.n.','.n.'],10,4,{m:'#c8d0d8',n:'#8a6a44'}],
  rod:[['...n','..n.','.n..','.n..','.n..','.n..'],9,7,{n:'#8a6a44'}],
  staff:[['.n.','.n.','.n.','.n.','.n.','.n.','.n.'],10,6,{n:'#8a6a44'}],
  book:[['kkk','kbk','kkk'],9,10,{k:'#3b2433',b:'#c8443a'}],
  fan:[['.kkk.','kfffk','kfFfk','.kfk.','..n..'],8,8,{k:'#3b2433',f:'#ffffff',F:'#dcd8e8',n:'#a0703f'}],
  brush:[['.k.','.n.','.n.'],10,9,{k:'#3b2433',n:'#a0703f'}],
  cane:[['kk.','.k.','.k.','.k.','.k.'],9,9,{k:'#6a4a30'}],
  sword:[['.m.','.m.','.m.','.m.','ggg','.n.'],10,6,{m:'#d8e0e8',g:'#e8b830',n:'#6a4a30'}],
  lyre:[['g.g','ggg','.g.'],9,9,{g:'#e8b830'}],
  ball:[['.w.','wkw','.w.'],9,11,{w:'#ffffff',k:'#3a3a44'}],
  flask:[['.w.','.w.','gGg','ggg'],9,9,{w:'#e4f0f8',g:'#6ad0a8',G:'#a8f0d0'}],
  slate:[['nnnn','nkwn','nwkn','nnnn'],9,10,{n:'#a0703f',k:'#2f3a34',w:'#f4f0e6'}], // a small chalk slate
  scroll:[['www','wkw','www'],9,10,{w:'#f4ecd8',k:'#8a6a44'}],
  palette:[['.nn','nrb','nny'],9,10,{n:'#c49a6a',r:'#e85a5a',b:'#4a8ad8',y:'#f0b83a'}],
  note:[['.kk','.k.','kk.'],10,8,{k:'#3b2433'}],
};
function pxFigure(p){
  const r=randomFor(p.id,0x7f3a91c5),culture=pxCulture(p),ageY=p.age/12,male=!p.female,H=p.historical,cat=H?.categoryIndex,occ=H?.occupation||'',role=p.role||'';
  const D=PX_DRESS[culture]||PX_DRESS.modern;
  const skin=pxPick(r,PX_SKIN[p.region]||PX_SKIN['欧洲']);
  const darkHair=p.region!=='欧洲'&&!(p.region==='美洲'&&['north','spanish'].includes(p.profile))&&!(p.region==='大洋洲'&&p.profile==='north');
  let hair=darkHair?pxPick(r,['#2a2228','#3a2a2a','#2a2228','#33262a']):pxPick(r,['#3a2a2a','#6a4630','#9a5236','#c89a4a','#e0c070','#b85a34','#4a3428']);
  const grayRoll=r();
  if(ageY>=68||ageY>=52&&grayRoll<(ageY-48)/22)hair=ageY>=66?'#eceaf0':'#a8a4b0';
  let head=pxPick(r,male?D[0]:D[1]),body=pxPick(r,male?D[2]:D[3]);
  const group=pxPick(r,D[4]);let cloth=pxPick(r,PX_CLOTH[group]);
  let trim=pxPick(r,['#fbf7ee','#f0c040','#3a4a7a','#b8283a','#fbf7ee']),legs=pxPick(r,['#4a6aa8','#5a4a44','#3a3a48','#8a7a5a']),accent=pxPick(r,PX_CLOTH.bright);let hat: any=null,item: any=null;
  if(ageY>=40&&male&&!['bald','turban','hood','nemes','helmet','scarf','topknot'].includes(head)&&r()<(ageY-35)/90)head='bald';
  for(const [name,chance,cond] of D[5] as Array<[string, number, string?]>){if(cond==='farm'&&!/农|耕|渔|牧/.test(role))continue;if(r()<chance){hat=name;break;}}
  if(culture==='georgian'&&male&&H&&cat!==3)hat='wig';
  // role
  const pre=p.year<1900;
  if(H){
    if(cat===2&&p.year<1800&&!['north','spanish'].includes(p.profile)){hat=culture==='classical'&&male?'laurel':'crown';if(culture==='egypt'&&male){head='nemes';hat=null;}cloth=pxPick(r,PX_CLOTH.royal);trim='#f0c040';if(body==='bare'||body==='wrap')body='robe';}
    else if(cat===3){if(pre){head='helmet';body='armor';item=culture==='china'||culture==='japan'||culture==='korea'?'spear':'sword';hat=null;}else{cloth=pxPick(r,['#5a6a4a','#4a5a7a','#6a6a5a']);hat='flatcap';}}
    else if(cat===5){cloth=pxPick(r,[...PX_CLOTH.plain,...PX_CLOTH.white,'#e8923a','#8a2a3a']);if(body!=='robe'&&body!=='toga')body='robe';item='staff';hat=null;}
    else if(cat===1){item='scroll';}
    else if(cat===4){item=pre?'scroll':null;}
    if(/SOCCER|BASKETBALL|TENNIS|ATHLETE|CRICKET|BOXER|SWIMMER|FOOTBALL/.test(occ)){body='shirt';cloth=pxPick(r,PX_CLOTH.bright);legs='#fbf7ee';item='ball';hat=null;}
    else if(/PAINTER|SCULPTOR|COMIC|ARCHITECT|DESIGNER/.test(occ))item='palette';
    else if(/COMPOSER|MUSICIAN|SINGER/.test(occ))item=culture==='classical'?'lyre':'note';
    else if(/WRITER|JOURNALIST|PHILOSOPHER|HISTORIAN/.test(occ))item=pre&&['china','qing','japan','korea','classical','medieval','arab','persia','india'].includes(culture)?'scroll':'book';
    else if(/CHEMIST|BIOLOGIST|PHYSICIAN/.test(occ))item=p.year<1600?'scroll':'flask'; // only lab sciences hold a flask
    else if(/PHYSICIST|INVENTOR|ENGINEER|MATHEMATICIAN|ASTRONOMER|COMPUTER/.test(occ)||cat===0&&!item)item=p.year<1600?'scroll':'slate';
    if(H.qid==='Q8581'||/诸葛亮/.test(p.name))item='fan';
  }else if(ageY>=14){
    if(/农|耕/.test(role))item='hoe';else if(/渔/.test(role))item='rod';else if(/兵|士卒|武士|卫|军/.test(role)){item='spear';if(pre&&p.year>-3000){head='helmet';body='armor';hat=null;}}
    else if(/牧|猎/.test(role))item=pre?'spear':'staff';else if(/书|学|师|文|僧|吏/.test(role)&&pre)item='scroll';
  }
  if(ageY>=70&&!item)item='cane';
  if(p.id===CHIANG_ID&&ageY>=24){head='bald';body='suit';cloth='#59634a';trim='#c5b28a';legs='#454d3b';hat=null;item=ageY>=70?'cane':null;}
  const buffett=p.id===BUFFETT_ID&&ageY>=24;
  if(buffett){head='crop';body='suit';cloth='#293c58';trim='#b83b50';legs='#2a344b';hat=null;item='book';}
  // assemble
  let rows,beard=false;
  if(ageY<1.5){rows=[...PX_HEADS.bald.slice(1),...PX_BODIES.baby];hat=null;item=null;head='bald';}
  else if(ageY<12){
    if(['helmet','turban','nemes','bald'].includes(head))head=male?'crop':'tails';if(head==='topknot'||head==='bun')head=male?'crop':'tails';
    rows=[...PX_HEADS[head],...(body==='bare'||body==='wrap'?PX_BODIES.childBare:PX_BODIES.child)];if(hat!=='conical'&&hat!=='straw')hat=null;item=null;
  }else{
    rows=[...PX_HEADS[head],...PX_BODIES[body]];
    beard=male&&ageY>=24&&r()<(['arab','persia','ottoman','mesopotamia','medieval','classical','china','victorian'].includes(culture)?.55:.2)+(ageY>=55?.2:0);
  }
  if(p.id===CHIANG_ID||buffett)beard=false;
  const full=rows.map(row=>row+[...row].reverse().join(''));
  if(buffett){
    full[5]='ksggssggsk';
    full[6]='ksgeggegsk';
    full[7]='ksggssggsk';
  }
  const headCloth=['scarf','hood','turban'].includes(head)?pxPick(r,[...PX_CLOTH[group],...PX_CLOTH.white]):head==='nemes'?'#e8b830':'#aab4c0';
  const pal: Record<string, any>={k:'#3b2433',h:hair,H:pxMix(hair,'#ffffff',.22),s:skin,S:pxMix(skin,'#b8604a',.25),e:'#3b2433',p:pxMix(skin,'#ff7a8a',.45),
    a:headCloth,A:head==='nemes'?'#3a5aa8':pxMix(headCloth,'#ffffff',.3),c:cloth,C:pxMix(cloth,'#3b2433',.16),d:trim,t:legs,o:'#5a4038'};
  if(body==='armor'){pal.a=head==='helmet'?'#aab4c0':'#aab4c0';pal.A='#d8e0e8';if(head!=='helmet'){pal.a='#aab4c0';}}
  if(buffett){pal.g='#514442';pal.s='#f2be94';pal.p='#d99479';}
  if(ageY<1.5)pal.h=skin;
  return {full,pal,hat,item,beard,hair,accent,culture,headRows:ageY<1.5?8:9,baby:ageY<1.5,ageY,headStyle:head};
}
// culture -> diorama. g: ground kind; mods: ground features; M/L/R: landmark choices for the back, left and right plots; props: small pieces.
const PX_SCENES={
  stone:{g:'g',mods:['pondL'],M:[['peak'],['hill',{tree:'pine'}]],L:['cave','tent'],R:['tent',['hill',{tree:'tree'}]],near:'fire',props:['rock','pine','tree','bush','flowers','rock'],amb:['bird','butterfly']},
  china:{g:'g',mods:['path','pondR','paddyL'],M:[['hill',{top:'#9ad0a0',tree:'pine'}],['wall',{n:9}],null],L:['eastHouse','pagoda'],R:['eastHouse','pagoda'],near:'lantern',props:['bamboo','pine','blossom','bamboo','rock','flowers'],water:['lotus'],amb:['petal','bird']},
  qing:{g:'g',mods:['plaza','path'],M:[null,['wall',{n:9}]],L:['eastHouse'],R:['pagoda','eastHouse'],near:'lantern',props:['pine','blossom','rock','lantern','tree'],amb:['bird'],house:{roof:'#c8a040',post:'#b8433a',wall:'#c8443a'}},
  republic:{g:'p',mods:['road'],M:[null],L:['brickHouse','eastHouse'],R:['rowHouse','eastHouse'],near:'lamp',props:['tree','lamp','pole','bush'],amb:['bird'],house:{roof:'#4a4a58',post:'#6a4a3a',wall:'#e0d8c8'}},
  korea:{g:'g',mods:['path','pondR'],M:[['hill',{tree:'pine'}],['peak',{c:'#8a9cb0',h:16}]],L:['eastHouse'],R:['pagoda','eastHouse'],near:'lantern',props:['pine','autumn','rock','pine','flowers'],water:['lotus'],amb:['leaf','bird'],house:{wall:'#f4ecd8',roof:'#5a5a64',post:'#7a4a34'}},
  japan:{g:'g',mods:['path','pondL'],M:[['peak',{c:'#8a9ac8',h:20}]],L:['eastHouse','torii'],R:['pagoda','eastHouse'],near:'lantern',props:['blossom','pine','blossom','bamboo','rock','flowers'],water:['lotus'],amb:['petal','bird'],house:{wall:'#f4ecd8',roof:'#4a4a5a',post:'#6a4a34'}},
  india:{g:'d',mods:['plaza','pondR'],M:[null],L:['shikhara','stupa'],R:['mudHouse','stupa'],near:'cow',props:['palm','tree','palm','bush','stall'],water:['lotus'],amb:['bird','butterfly'],mud:{wall:'#e8c8a0',awning:'#e85a5a'}},
  seasia:{g:'j',mods:['river','paddyR'],M:[['hill',{top:'#6cba5a',tree:'tree'}],null],L:['stilt','stupa'],R:['stilt'],near:'bush',props:['palm','palm','tree','bush','palm','flowers'],water:['reeds','lotus'],amb:['bird','butterfly']},
  mesopotamia:{g:'s',mods:['river','fieldR'],M:['ziggurat'],L:['mudHouse'],R:['mudHouse'],near:'well',props:['palm','palm','bush','rock','stall'],water:['reeds','boat'],amb:['bird','sand'],mud:{wall:'#dcc098'}},
  persia:{g:'s',mods:['plaza','pondR'],M:[['peak',{c:'#c8a888',h:15}],null],L:[['mosque',{minaret:false,dome:'#3ab0c0'}]],R:['ruins','mudHouse'],near:'well',props:['cypress','cypress','palm','bush','stall'],amb:['bird'],mud:{wall:'#e4cca0',awning:'#4a8ad8'}},
  arab:{g:'s',mods:['pondR'],M:[['pyramid',{s:2.6,c:'#e8cc90'}],null],L:[['tent',{c:'#e8e0d0',stripe:'#b8433a'}],'mudHouse'],R:['mosque','mudHouse'],near:'well',props:['palm','palm','rock','palm','stall'],water:['reeds'],amb:['sand','bird'],mud:{wall:'#e8d4a8',crenel:true}},
  ottoman:{g:'p',mods:['plaza'],M:[null],L:[['mosque',{wall:'#f0e8dc',dome:'#6a8ac8'}]],R:['mudHouse','brickHouse'],near:'stall',props:['cypress','tree','cypress','stall','lamp'],amb:['bird'],mud:{wall:'#f0e4d0',awning:'#d8433a'}},
  swahili:{g:'s',mods:['sea'],M:[null],L:['mudHouse'],R:['hut'],near:'stall',props:['palm','palm','palm','bush','rock'],amb:['bird'],mud:{wall:'#f4f0e4',crenel:true},boats:'#f4ecd8'},
  eastafrica:{g:'y',mods:['pondL'],M:[['hill',{top:'#dcc474',side:'#b08a5c'}],null],L:['hut'],R:['hut'],near:'cow',props:['acacia','acacia','bush','rock','baobab','cow'],amb:['bird'],hut:{wall:'#b8845a',roof:'#d8b060'}},
  westafrica:{g:'d',mods:['fieldL'],M:[null],L:['hut','mudHouse'],R:['hut'],near:'stall',props:['baobab','palm','bush','hut','tree'],amb:['bird','butterfly'],hut:{wall:'#c88a54',roof:'#e0b85a'},mud:{wall:'#c89868',crenel:true}},
  egypt:{g:'s',mods:['river','fieldR'],M:['pyramid'],L:['mudHouse','sphinx'],R:[['pyramid',{s:2.8}],'obelisk'],near:'obelisk',props:['palm','palm','bush','palm','rock'],water:['reeds','boat'],amb:['sand','bird'],mud:{wall:'#e8d4a8'}},
  classical:{g:'m',mods:['sea','plaza'],M:[null],L:['temple'],R:[['cottage',{wall:'#f8f4ec',roof:'#d8744a',timber:false,chimney:false}],'ruins'],near:'column',props:['cypress','tree','cypress','bush','rock'],amb:['bird'],boats:'#f4f0e6'},
  medieval:{g:'g',mods:['path','fieldR'],M:[['hill',{tree:'tree'}],null],L:['castle','church'],R:['cottage','windmill'],near:'haystack',props:['tree','tree','bush','haystack','well','flowers','cow'],amb:['bird','butterfly']},
  renaissance:{g:'g',mods:['plaza','path'],M:[['hill',{tree:'tree'}],null],L:['church'],R:[['cottage',{wall:'#f0e0c4',roof:'#c8644a'}],'windmill'],near:'well',props:['cypress','tree','bush','stall','flowers'],amb:['bird','butterfly']},
  georgian:{g:'g',mods:['path','fieldL'],M:[null],L:['church',['brickHouse',{wall:'#e8dcc8',roof:'#6a5a5a'}]],R:[['cottage',{wall:'#e8dcc8',roof:'#6a5a5a'}],'windmill'],near:'well',props:['tree','autumn','bush','haystack','flowers','cow'],amb:['bird','leaf']},
  victorian:{g:'k',mods:['road'],M:[null],L:['factory'],R:['rowHouse'],near:'lamp',props:['lamp','tree','lamp','pole'],amb:['bird']},
  interwar:{g:'k',mods:['road'],M:[null],L:['factory',['apartment',{h:11,wall:'#d8c8b0'}]],R:['rowHouse','brickHouse'],near:'lamp',props:['lamp','pole','tree','tree'],amb:['bird']},
  modern:{g:'p',mods:['road'],M:[['tower',{h:26,c:'#8a9ac8'}]],L:[['tower',{h:18}],'apartment'],R:[['tower',{h:21,c:'#6ab0b8'}],'apartment'],near:'lamp',props:['tree','lamp','bush','tree'],amb:['bird']},
  modernRural:{g:'g',mods:['fieldR','path'],M:[['hill',{tree:'tree'}],null],L:['farmhouse'],R:['barn'],near:'haystack',props:['pole','tree','haystack','cow','bush','flowers'],amb:['bird','butterfly']},
  mesoamerica:{g:'j',mods:['fieldL','pondR'],M:['stepPyramid'],L:['hut'],R:['hut'],near:'stall',props:['palm','cactus','palm','bush','tree'],amb:['bird','butterfly'],hut:{wall:'#e8dcc0',roof:'#c8a050'}},
  andes:{g:'m',mods:['path'],M:[['peak',{h:21}]],L:[['hut',{wall:'#a89a8a',roof:'#c8a868'}]],R:[['hill',{top:'#a8b888',side:'#8a7a64',cap:'#f4f6fa'}]],near:'llama',props:['cactus','llama','rock','bush','rock','llama'],amb:['bird']},
  oceania:{g:'s',mods:['sea'],M:[null],L:['hut'],R:['moai','hut'],near:'fire',props:['palm','palm','palm','bush','rock'],amb:['bird'],boats:'#e8c890',hut:{wall:'#c8a070',roof:'#d8b868'}},
};
const PX_SKIES: Array<[string[], number, string]>=[[['#7ec8ff','#c9ecff'],6,'day'],[['#8fd3ff','#e4f6ff'],3,'day'],[['#5a4a98','#e87a7a','#ffcf8a'],3,'dusk'],[['#ffb8c8','#ffe4b8'],2,'dawn'],[['#141a44','#34407e'],2,'night']];
const PX_SLOTS=[[1,7],[7,1],[2,6],[6,2],[0,9],[9,0],[12,5],[5,12],[12,7],[7,12],[14,6],[6,14],[13,10],[10,13],[15,9],[9,15],[16,8],[8,16]];
function pxGroundKind(S,cx,cy){
  const m=S.mods||[];
  if(m.includes('sea')){if(cx+cy<=8)return 'w';if(cx+cy===9)return 's';}
  if(m.includes('river')&&(cx+cy===17||cx+cy===18))return 'w';
  if(m.includes('pondR')&&(cx-13.6)**2+(cy-6.8)**2<2.9)return 'w';
  if(m.includes('pondL')&&(cx-6.8)**2+(cy-13.6)**2<2.9)return 'w';
  if(m.includes('road')&&(cy===12||cy===13))return 'a';
  if(m.includes('plaza')&&Math.abs(cx-10)<=2&&Math.abs(cy-10)<=2)return S.g==='p'||S.g==='k'?'t':'p';
  if(m.includes('path')&&cx===10&&cy<10)return 't';
  if(cx>=12&&cy>=9&&cy<=14){if(m.includes('fieldR'))return 'f';if(m.includes('paddyR'))return 'r';}
  if(cy>=12&&cx>=6&&cx<=10){if(m.includes('fieldL'))return 'f';if(m.includes('paddyL'))return 'r';}
  return S.g;
}
export function pxBuild(p){
  const F=pxFigure(p),S=PX_SCENES[F.culture]||PX_SCENES.modern,r=randomFor(p.id,0x49ca4fc1);
  let total=0;for(const s of PX_SKIES)total+=s[1];let roll=r()*total,sky=PX_SKIES[0];
  for(const s of PX_SKIES){if((roll-=s[1])<0){sky=s;break;}}
  const [stops,,time]=sky,dark=time==='night'?.3:0;
  const tint=time==='night'?c=>pxMix(c,'#22307a',.34):time==='dusk'?c=>pxMix(c,'#e8785a',.13):time==='dawn'?c=>pxMix(c,'#ffc8c0',.08):null;
  const d=new Uint8ClampedArray(PX_W*PX_H*4),T=pxBuffer(d,tint),anim: any[]=[],C={T,r,anim,dark,time};
  // sky behind the far edge of the land
  for(let y=0;y<16;y++){const t=y/15*(stops.length-1),i=Math.min(Math.floor(t),stops.length-2),f=t-i;
    for(let x=0;x<PX_W;x++){const q=f*3,lv=Math.min(1,(Math.floor(q)+(q-Math.floor(q)>PX_BAYER[(y%4)*4+x%4]/16?1:0))/3);T.raw(x,y,pxMix(stops[i],stops[i+1],lv));}}
  const sunX=r()<.5?7:76;
  if(time==='night'){T.oval(sunX,4,2,2,'#fff3b0');T.raw(sunX+1,3,'#141a44');}else T.oval(sunX,time==='day'?4:8,time==='day'?2:3,time==='day'?2:3,time==='day'?'#fff6c8':'#ffe9a8');
  const skyCopy=d.slice(0,16*PX_W*4);
  // ground
  const water: any[]=[],kinds=new Map(),kindAt=(cx,cy)=>{const k=cx*64+cy;let v=kinds.get(k);if(!v){v=pxGroundKind(S,cx,cy);kinds.set(k,v);}return v;};
  for(let y=0;y<PX_H;y++)for(let x=0;x<PX_W;x++){
    const u=(x+.5-ISO_OX)/4,v=(y+.5-ISO_OY)/2,gx=(u+v)/2,gy=(v-u)/2;if(gx<0||gy<0)continue;
    const cx=Math.floor(gx),cy=Math.floor(gy),fx=gx-cx,fy=gy-cy,kind=kindAt(cx,cy),G=PX_GROUND[kind];
    let c=(cx+cy)%2?G[1]:G[0];
    if(kind==='w'){
      if(fy<.34&&cy>0&&kindAt(cx,cy-1)!=='w'||fx<.34&&cx>0&&kindAt(cx-1,cy)!=='w')c=pxMix(PX_GROUND[S.g][2],'#5a4030',.45);
      else{water.push(y*PX_W+x);if((fy<.6&&cy>0&&kindAt(cx,cy-1)!=='w')||(fx<.6&&cx>0&&kindAt(cx-1,cy)!=='w'))c=G[2];}
    }else if(fx<.13||fy<.13)c=G[2];
    else if(kind==='f'&&Math.floor(gy*4)%2)c=G[2];
    else if(kind==='r'&&Math.floor(gx*4)%2===0&&Math.floor(gy*3)%2===0)c='#5aa878';
    else if(kind==='a'&&cy===12&&fy>.8&&Math.floor(gx*1.5)%2)c='#e8e4d8';
    else if(kind==='a'&&((cy===12&&fy<.26)||(cy===13&&fy>.8)))c='#b8b4ac';
    else if((kind==='g'||kind==='j'||kind==='m'||kind==='y')&&r()<.035)c=pxMix(G[0],'#ffffff',.2);
    else if((kind==='s'||kind==='d')&&r()<.03)c=pxMix(G[2],'#7a5a30',.2);
    T.set(x,y,c);
  }
  // back edge of the land: a thin lip against the sky
  for(let x=0;x<PX_W;x++){const y=Math.floor(Math.abs(x+.5-ISO_OX)/2+ISO_OY);if(y>=0&&y<PX_H)T.set(x,y,pxMix(PX_GROUND[S.g][0],'#ffffff',.25));}
  // landmarks and props, drawn back to front
  const list: any[]=[],taken=new Set();
  const put=(entry,gx,gy,depth)=>{if(!entry)return;const [name,o]=Array.isArray(entry)?entry:[entry,null];
    const opt=o||(name==='eastHouse'||name==='pagoda'?S.house:name==='mudHouse'?S.mud:name==='hut'?S.hut:undefined)||{};
    list.push([depth,()=>PX_OBJ[name](C,gx,gy,opt)]);return name;};
  const mid=pxPick(r,S.M),left=pxPick(r,S.L),right=pxPick(r,S.R);
  const midName=Array.isArray(mid)?mid[0]:mid;
  if(mid){if(midName==='wall')put(mid,0,3,3);else if(['pyramid','ziggurat','stepPyramid'].includes(midName))put(mid,3.3,3.3,8);else put(mid,4,4,8.5);}
  put(left,2,8,12);put(right,8,2,12.01);
  if(!mid)for(const [x,y] of[[5,5],[6,4],[4,6],[3,3]])if(r()<.7)put(pxPick(r,S.props.filter(n=>!['stall','cow','llama','haystack','well','lantern','lamp'].includes(n))),x,y,x+y);
  const small=n=>['stall','well','haystack','obelisk','moai','fire'].includes(n);
  if(S.near&&kindAt(12,9)!=='w')put(S.near,small(S.near)?12.1:12,small(S.near)?9.1:9,21);
  for(const [x,y] of PX_SLOTS){
    const kind=kindAt(x,y);
    if(kind==='w'){if(S.water&&r()<.7){const n=pxPick(r,S.water);put(n,x,y,x+y+.5);}continue;}
    if(kind==='a')continue;
    if(r()<(x+y>20?.62:.8)){let n=pxPick(r,S.props);if((kind==='f'||kind==='r')&&!['haystack','cow'].includes(n))continue;put(n,x,y,x+y+.5);}
  }
  if(S.mods?.includes('sea')){put(['boat',{sail:S.boats}],2+Math.floor(r()*2),4,1);if(r()<.6)put(['boat',{sail:S.boats}],5,1,1.1);}
  list.sort((a,b)=>a[0]-b[0]);for(const [,draw] of list)draw();
  // what is still open sky
  const skyMask=new Uint8Array(16*PX_W);for(let i=0;i<16*PX_W;i++)skyMask[i]=d[i*4]===skyCopy[i*4]&&d[i*4+1]===skyCopy[i*4+1]&&d[i*4+2]===skyCopy[i*4+2]?1:0;
  const skyPx=(B,x,y,c)=>{x=Math.round(x);y=Math.round(y);if(x>=0&&x<PX_W&&y>=0&&y<16&&skyMask[y*PX_W+x])B.raw(x,y,c);};
  const pre: any[]=[];
  if(time==='night'){const stars: any[]=[];for(let i=0;i<26;i++)stars.push([Math.floor(r()*PX_W),Math.floor(r()*14),r()*6]);
    pre.push((B,t)=>{for(const [x,y,ph] of stars){const k=Math.sin(t*1.8+ph);if(k>-.5)skyPx(B,x,y,k>.5?'#ffffff':'#a8b0e0');}});}
  else{const clouds=[[r()*90,2+Math.floor(r()*3),1.1],[r()*90,6+Math.floor(r()*4),.7]],cc=time==='day'?'#ffffff':'#ffe4d8';
    pre.push((B,t)=>{for(const [x0,y,sp] of clouds){const x=Math.floor((x0+t*sp)%(PX_W+26))-13;for(let i=0;i<10;i++){skyPx(B,x+i,y,cc);skyPx(B,x+i,y+1,cc);}for(let i=2;i<7;i++)skyPx(B,x+i,y-1,cc);for(let i=4;i<6;i++)skyPx(B,x+i,y-2,cc);}});}
  if(water.length){const hi=time==='night'?'#7a9ad8':'#b8e4f8',lo=tint?tint('#3f98c8'):'#3f98c8';
    pre.push((B,t)=>{const f=Math.floor(t*2.2);for(const n of water){const x=n%PX_W,y=(n/PX_W)|0,k=(x*3+y*11+f*5)%31;if(k<2)B.raw(x,y,hi);else if(k===9)B.raw(x,y,lo);}});}
  // ambient life
  const amb=(S.amb||[]).slice();if(time==='night'&&'gjmy'.includes(S.g))amb.push('firefly');
  for(const kind of amb){
    if(kind==='bird'&&time!=='night'){const n=1+Math.floor(r()*2),y0=3+r()*5,sp=4+r()*3,off=r()*100,dir=r()<.5?1:-1;
      anim.push((B,t)=>{for(let i=0;i<n;i++){let x=((off+t*sp+i*7)%(PX_W+20))-10;if(dir<0)x=PX_W-x;const y=Math.round(y0+i*2+Math.sin(t*1.3+i)*1.2),up=Math.floor(t*5+i)%2;x=Math.round(x);
        B.raw(x,y,'#3a3440');B.raw(x-1,y+(up?-1:0),'#3a3440');B.raw(x+1,y+(up?-1:0),'#3a3440');}});}
    else if(kind==='butterfly'&&time!=='night'){const pts=[[14+r()*14,30+r()*8],[56+r()*16,28+r()*10]],cs=['#ffffff','#ffd866','#ff9ab8'];
      anim.push((B,t)=>{pts.forEach(([x,y],i)=>{const px=x+Math.sin(t*.9+i*2)*5,py=y+Math.sin(t*1.7+i)*3,c=cs[i%3];B.raw(px,py,c);if(Math.floor(t*8+i)%2)B.raw(px+1,py-1,c);else B.raw(px-1,py-1,c);});});}
    else if(kind==='firefly'){const pts: any[]=[];for(let i=0;i<7;i++)pts.push([8+r()*68,20+r()*20,r()*6]);
      anim.push((B,t)=>{for(const [x,y,ph] of pts){if(Math.sin(t*2.2+ph)>0)B.raw(x+Math.sin(t*.6+ph)*3,y+Math.cos(t*.5+ph)*2,'#f8ff9a');}});}
    else if(kind==='petal'||kind==='leaf'){const pts: any[]=[];for(let i=0;i<7;i++)pts.push([r()*PX_W,r()*PX_H,.6+r()*.6]);const c=kind==='petal'?'#ffc0d8':'#f0a040';
      anim.push((B,t)=>{for(const [x,y,sp] of pts){B.raw((x+t*sp*3+Math.sin(t*2+y)*2)%PX_W,(y+t*sp*4)%PX_H,c);}});}
    else if(kind==='sand'){const pts: any[]=[];for(let i=0;i<5;i++)pts.push([r()*PX_W,22+r()*20,r()*9]);
      anim.push((B,t)=>{for(const [x,y,ph] of pts){const a=((t*.5+ph)%3);if(a<1){const px=(x+a*16)%PX_W;B.raw(px,y,'#fff0c8');B.raw(px+1,y,'#fff0c8');B.raw(px+2,y+(a>.5?-1:0),'#f8e4b0');}}});}
  }
  // the person
  const absent=p.historical?.qid==='Q9458';
  if(!absent){
    const x=37,ground=isoY(10.5,10.5),ft=dark?c=>pxMix(c,'#1a2050',.16):time==='dusk'?c=>pxMix(c,'#e8785a',.06):c=>c;
    T.shadow(x+5,ground,4);
    const map=pal=>Object.fromEntries(Object.entries(pal).map(([k,v])=>[k,ft(v)]));
    const pal=map(F.pal),palBlink={...pal,e:pal.s},rows=F.full,h=rows.length,legs=F.baby?0:Math.min(2,h-F.headRows);
    const upper=rows.slice(0,h-legs),lower=rows.slice(h-legs),hat=F.hat&&PX_HATS[F.hat],item=F.item&&PX_ITEMS[F.item],hair=ft(F.hair);
    const hatPal=hat&&map(hat[3]),itemPal=item&&map(item[3]),phase=(p.id%977)/97;
    anim.push((B,t0)=>{const t=t0+phase,bob=Math.floor(t*1.5)%2,blink=(t%3.7)<.16,y=ground-h+1;
      B.stamp(lower,x,y+h-legs,pal);B.stamp(upper,x,y+bob,blink?palBlink:pal);
      if(F.beard){const by=y+bob+F.headRows-1;for(let i=3;i<7;i++)B.raw(x+i,by,hair);B.raw(x+4,by+1,hair);B.raw(x+5,by+1,hair);}
      if(F.baby){B.raw(x+4,y+bob,'#3a2a2a');B.raw(x+5,y+bob,'#3a2a2a');}
      if(hat)B.stamp(hat[0],x+hat[1],y+bob+hat[2],hatPal);
      if(item)B.stamp(item[0],x+item[1],ground-13+item[2]+bob,itemPal);});
  }
  return {base:d,anim:[...pre,...anim],phase:(p.id%613)/61};
}
// ---- drawing and the shared clock ----
// Each card canvas is the scene's own 84x44 bitmap, scaled up by CSS. Nothing is shared between cards,
// so one card can never show another card's frame.
const pxFrameData=new Uint8ClampedArray(PX_W*PX_H*4),pxFrameBuffer=pxBuffer(pxFrameData);
export function pxPaint(canvas,scene,t){
  if(canvas.width!==PX_W||canvas.height!==PX_H){canvas.width=PX_W;canvas.height=PX_H;}
  pxFrameData.set(scene.base);for(const step of scene.anim)step(pxFrameBuffer,t+scene.phase);
  const ctx=canvas.getContext('2d');
  (canvas as any)._pxImage??=ctx!.createImageData(PX_W,PX_H);
  (canvas as any)._pxImage.data.set(pxFrameData);ctx!.putImageData((canvas as any)._pxImage,0,0);
}
export const portraitCache=new Map<string, any>(),pxLive=new Map<HTMLCanvasElement, any>();
let pxTimer: any=0;
const pxSeen=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
  for(const e of entries){
    const live=pxLive.get(e.target as HTMLCanvasElement);
    if(live)live.visible=e.isIntersecting;
  }
  syncPortraitLoop();
}):null;
function stopPortraitLoop(){
  if(pxTimer){clearInterval(pxTimer);pxTimer=0;}
}
export function syncPortraitLoop(){
  const dialogOpen=(document.getElementById('dialog') as HTMLDialogElement|null)?.open===true;
  if(document.hidden||motion.matches||(!dialogOpen&&app.screen!=='result'&&app.screen!=='binder')){
    stopPortraitLoop();
    return;
  }
  let anyActive=false;
  for(const [canvas,live] of pxLive){
    if(!canvas.isConnected){pxLive.delete(canvas);pxSeen?.unobserve(canvas);continue;}
    const inDialog=Boolean(canvas.closest('#dialog'));
    if(dialogOpen&&!inDialog)continue;
    if(live.visible&&!canvas.closest('[hidden]')){anyActive=true;break;}
  }
  if(anyActive&&!pxTimer)pxTimer=setInterval(pxTick,110);
  else if(!anyActive)stopPortraitLoop();
}
function pxTick(){
  const dialogOpen=(document.getElementById('dialog') as HTMLDialogElement|null)?.open===true;
  if(document.hidden||motion.matches||(!dialogOpen&&app.screen!=='result'&&app.screen!=='binder')){stopPortraitLoop();return;}
  const t=performance.now()/1000;
  let anyActive=false;
  for(const [canvas,live] of pxLive){
    if(!canvas.isConnected){pxLive.delete(canvas);pxSeen?.unobserve(canvas);continue;}
    const inDialog=Boolean(canvas.closest('#dialog'));
    if(dialogOpen&&!inDialog)continue;
    live.gone=0;
    if(live.visible&&!canvas.closest('[hidden]')){anyActive=true;pxPaint(canvas,live.scene,t);}
  }
  if(!anyActive)stopPortraitLoop();
}
document.addEventListener('visibilitychange',syncPortraitLoop);
document.addEventListener('dialogclosed',syncPortraitLoop);
if(typeof motion.addEventListener==='function')motion.addEventListener('change',syncPortraitLoop);
export function portrait(canvas,p){
  const key=`${p.id}:${p.age}`;let scene=portraitCache.get(key);
  if(!scene){scene=pxBuild(p);cachePut(portraitCache,key,scene,mobileRender?48:120);}
  pxPaint(canvas,scene,performance.now()/1000);
  if(motion.matches)return;
  pxLive.set(canvas,{scene,visible:true,gone:0});pxSeen?.observe(canvas);
  syncPortraitLoop();
}
