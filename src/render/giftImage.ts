import type { Person } from '@/types/game';
import { RARITIES } from '@/data/abilities';
import { tr } from '@/core/i18n';
import { nameOf } from '@/core/person';
import { giftSeal } from '@/core/giftSeal';
import { save } from '@/core/store';
import { pxBuild, pxPaint } from '@/render/pixelPortrait';

// ---- the picture: card art, name, the code, and a 12x12 mark that holds the code's bits ----
const GIFT_W=600,GIFT_H=800,MARK={x:186,y:470,cell:19,n:12};
export function giftPicture(person,code,displayName=tr(nameOf(person, save.nameOverrides))){
  const c=document.createElement('canvas');c.width=GIFT_W;c.height=GIFT_H;const g=c.getContext('2d')!;
  const tier=person.tier,F='system-ui,-apple-system,"PingFang SC","Noto Sans CJK SC",sans-serif';
  const TINT=[['#eef1f6','#c7cfdc','#5d6678'],['#8cc4ff','#2f6fe0','#163f99'],['#d2b0ff','#7a3fe0','#3f1a8f'],['#ffe08a','#f39a1c','#9a4e05'],null][tier];
  let bg;
  if(TINT){bg=g.createLinearGradient(0,0,GIFT_W*.4,GIFT_H);bg.addColorStop(0,TINT[0]);bg.addColorStop(1,TINT[1]);}
  else{bg=g.createLinearGradient(0,0,GIFT_W,GIFT_H);['#ff4f8b','#ffa02e','#ffe03a','#3ddc97','#38a8ff','#a35cff','#ff4f8b'].forEach((c,i,a)=>bg.addColorStop(i/(a.length-1),c));}
  g.fillStyle=bg;g.fillRect(0,0,GIFT_W,GIFT_H);
  if(tier>0){ // diagonal sheen bands so the rarity reads at a glance
    g.save();g.globalAlpha=tier===4?.28:.18;g.fillStyle='#ffffff';
    for(let i=-3;i<8;i++){g.beginPath();const x=i*120;g.moveTo(x,0);g.lineTo(x+46,0);g.lineTo(x+46-260,GIFT_H);g.lineTo(x-260,GIFT_H);g.closePath();g.fill();}
    g.restore();
  }
  const dark=TINT?TINT[2]:'#2a1450',light=tier>0;
  g.fillStyle=dark;g.fillRect(0,0,GIFT_W,14);g.fillRect(0,GIFT_H-14,GIFT_W,14);
  const art=document.createElement('canvas');pxPaint(art,pxBuild(person),0);
  g.fillStyle='#ffffff';g.fillRect(40,36,520,280);
  g.imageSmoothingEnabled=false;g.drawImage(art,48,44,504,264);
  g.strokeStyle=dark;g.lineWidth=4;g.strokeRect(46,42,508,268);
  g.textAlign='center';g.textBaseline='middle';
  g.shadowColor=light?'#00000055':'transparent';g.shadowBlur=light?6:0;g.shadowOffsetY=light?2:0;
  g.fillStyle=light?'#ffffff':'#231c3a';g.font=`800 40px ${F}`;g.fillText(displayName,GIFT_W/2,358,500);
  g.font=`900 30px ${F}`;g.fillText(`${RARITIES[tier].key} · ${person.score}`,GIFT_W/2,408);
  g.shadowColor='transparent';g.shadowBlur=0;g.shadowOffsetY=0;
  // the mark: a dark frame, then bits (dark = 1)
  const {x,y,cell,n}=MARK,size=cell*n;
  g.fillStyle='#ffffff';g.fillRect(x-cell*2,y-cell*2,size+cell*4,size+cell*4);
  g.fillStyle='#000000';g.fillRect(x-cell,y-cell,size+cell*2,size+cell*2);
  g.fillStyle='#ffffff';g.fillRect(x,y,size,size);
  const data=giftSeal.bits(code);g.fillStyle='#000000';
  for(let i=0;i<n*n;i++){const bit=i<125?data[i]:(i%2);if(bit)g.fillRect(x+i%n*cell,y+Math.floor(i/n)*cell,cell,cell);}
  g.fillStyle=light?'#ffffff':'#231c3a';g.font='700 21px ui-monospace,Menlo,Consolas,monospace';g.fillText(code,GIFT_W/2,748);
  return c;
}
// Finds the mark anywhere in a picture (the saved image, a screenshot, a cropped or recompressed copy) and reads its bits.
export function readGiftPicture(image){
  const w0=image.naturalWidth||image.width,h0=image.naturalHeight||image.height;if(!w0||!h0)return null;
  for(const limit of [1400,2400,800]){
    const k=Math.min(1,limit/Math.max(w0,h0)),w=Math.round(w0*k),h=Math.round(h0*k);
    const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d',{willReadFrequently:true})!;
    g.drawImage(image,0,0,w,h);
    const px=g.getImageData(0,0,w,h).data,lum=new Uint8Array(w*h),seen=new Uint8Array(w*h);
    for(let i=0;i<w*h;i++)lum[i]=px[i*4]*.3+px[i*4+1]*.59+px[i*4+2]*.11;
    const stack=new Int32Array(w*h);
    for(let start=0;start<w*h;start++){
      if(seen[start]||lum[start]>=70)continue;
      let top=0,x0=w,x1=0,y0=h,y1=0,count=0;stack[top++]=start;seen[start]=1;
      while(top){const p=stack[--top],x=p%w,y=(p-x)/w;count++;if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
        if(x>0&&!seen[p-1]&&lum[p-1]<70){seen[p-1]=1;stack[top++]=p-1;}if(x<w-1&&!seen[p+1]&&lum[p+1]<70){seen[p+1]=1;stack[top++]=p+1;}
        if(y>0&&!seen[p-w]&&lum[p-w]<70){seen[p-w]=1;stack[top++]=p-w;}if(y<h-1&&!seen[p+w]&&lum[p+w]<70){seen[p+w]=1;stack[top++]=p+w;}}
      const bw=x1-x0+1,bh=y1-y0+1;
      if(bw<56||Math.abs(bw-bh)>bw*.06||count<bw*bh*.2)continue;
      // a dark frame one cell thick around 12x12 cells
      const cw=bw/14,ch=bh/14,at=(cx,cy)=>{let s=0,n=0;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const X=Math.round(cx+dx*cw*.18),Y=Math.round(cy+dy*ch*.18);if(X>=0&&Y>=0&&X<w&&Y<h){s+=lum[Y*w+X];n++;}}return n?s/n:255;};
      let ring=0;for(let i=0;i<14;i++){ring+=Number(at(x0+(i+.5)*cw,y0+ch/2)<110)+Number(at(x0+(i+.5)*cw,y1+1-ch/2)<110)+Number(at(x0+cw/2,y0+(i+.5)*ch)<110)+Number(at(x1+1-cw/2,y0+(i+.5)*ch)<110);}
      if(ring<52)continue;
      const list: number[]=[];for(let i=0;i<125;i++)list.push(at(x0+(1.5+i%12)*cw,y0+(1.5+Math.floor(i/12))*ch)<128?1:0);
      const code=giftSeal.fromBits(list);
      if(giftSeal.decode(code))return code;
    }
  }
  return null;
}
