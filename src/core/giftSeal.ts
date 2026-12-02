import { TOTAL, supportedPersonId } from '@/core/rng';
import { ATTRIBUTES, RARITIES } from '@/data/abilities';
import { WISH_BY_ID } from '@/data/wishes';

// Pixel portrait dimensions are baked into the gift seal key seed for exact compatibility.
export const PX_W = 84;
export const PX_H = 44;

export const giftSeal=(()=>{
  const M=0xffffffff,mul=Math.imul,rot=(x,r)=>(x<<r|x>>>32-r)>>>0;
  // key material is rebuilt at runtime from scattered pieces
  const seed=[0x3c6ef372^PX_W*0x01000193,0xa54ff53a+PX_H,(TOTAL%4294967291)>>>0,0x510e527f^ATTRIBUTES.length<<19,0x9b05688c-RARITIES.length*40503,0x1f83d9ab];
  const mix=(x,k)=>{x=(x^k)>>>0;x=mul(x^x>>>16,0x85ebca6b)>>>0;x=mul(x^x>>>13,0xc2b2ae35)>>>0;return (x^x>>>16)>>>0;};
  const keys: number[]=[];{let a=seed[0],b=seed[1];for(let i=0;i<40;i++){a=mix(a+seed[i%6]>>>0,b^i*0x9e3779b9);b=rot(mix(b^seed[(i+3)%6],a),7);keys.push((a^b)>>>0);}}
  const round=(x,i)=>mix(mix(x,keys[i])+rot(x,i%13+3)>>>0,keys[i+16]);
  const crypt=(hi,lo,back)=>{for(let n=0;n<16;n++){const i=back?15-n:n;if(back){const t=hi;hi=(lo^round(hi,i))>>>0;lo=t;}else{const t=lo;lo=(hi^round(lo,i))>>>0;hi=t;}}return [hi,lo];};
  const tag=(hi,lo)=>{let a=keys[32],b=keys[33],c=keys[34];for(let i=0;i<5;i++){a=mix(a+hi>>>0,keys[35+i]);b=mix(b^lo,a);c=mix(c+rot(a,11)>>>0,b);hi=rot(hi,9)^c;lo=(lo+b)>>>0;}return [a^c,b];};
  const mask=(t0,t1)=>[mix(t0,keys[20]^t1),mix(t1,keys[21]+t0>>>0)];
  const ALPHA='23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  // 125 bits: 64 of sealed card, 61 of proof
  function encode(id,age,wish){
    const v=BigInt(id-1)|BigInt(age)<<37n|BigInt(wish)<<48n|5n<<61n;
    let [hi,lo]=crypt(Number(v>>32n),Number(v&0xffffffffn),false);
    let [t0,t1]=tag(hi,lo);t0=(t0&0x1fffffff)>>>0;
    const [m0,m1]=mask(t0,t1);hi=(hi^m0)>>>0;lo=(lo^m1)>>>0;
    let all=BigInt(hi)<<93n|BigInt(lo)<<61n|BigInt(t0)<<32n|BigInt(t1),out='';
    for(let i=0;i<25;i++){out=ALPHA[Number(all&31n)]+out;all>>=5n;}
    return out.replace(/(.{5})(?=.)/g,'$1-');
  }
  function decode(text){
    const clean=String(text).toUpperCase().replace(/O/g,'0').replace(/[^0-9A-Z]/g,'').replace(/0/g,'Q').replace(/1/g,'J').replace(/I/g,'J');
    if(clean.length!==25)return null;
    let all=0n;for(const ch of clean){const k=ALPHA.indexOf(ch);if(k<0)return null;all=all<<5n|BigInt(k);}
    const t1=Number(all&0xffffffffn),t0=Number(all>>32n&0x1fffffffn);let lo=Number(all>>61n&0xffffffffn),hi=Number(all>>93n&0xffffffffn);
    const [m0,m1]=mask(t0,t1);hi=(hi^m0)>>>0;lo=(lo^m1)>>>0;
    const [c0,c1]=tag(hi,lo);if((c0&0x1fffffff)>>>0!==t0||c1>>>0!==t1)return null;
    const [ph,pl]=crypt(hi,lo,true),v=BigInt(ph)<<32n|BigInt(pl);
    if(v>>61n!==5n)return null;
    const id=Number(v&(1n<<37n)-1n)+1,age=Number(v>>37n&2047n),wish=Number(v>>48n&8191n);
    if(!supportedPersonId(id)||wish>=WISH_BY_ID.length)return null;
    return {id,age,wish};
  }
  const bits=code=>{let all=0n;for(const ch of code.replace(/-/g,''))all=all<<5n|BigInt(ALPHA.indexOf(ch));const out: number[]=[];for(let i=124;i>=0;i--)out.push(Number(all>>BigInt(i)&1n));return out;};
  const fromBits=list=>{let all=0n;for(const b of list)all=all<<1n|BigInt(b);let out='';for(let i=0;i<25;i++){out=ALPHA[Number(all&31n)]+out;all>>=5n;}return out;};
  return {encode,decode,bits,fromBits};
})();
