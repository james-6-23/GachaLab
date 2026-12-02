import type { DramaState, Person } from '@/types/game';
import { HISTORICAL_ROWS, historicalById } from '@/data/historical/rows';
import { careerTalent } from '@/core/person';
import { validKey } from '@/core/person';

// At least one card of drama 6+ every 3-6 packs, and one of 9+ every 9-12 packs.
export const DRAMA_WINDOWS=[
  {low:6,high:7,minimum:3,maximum:6},
  {low:9,high:9,minimum:9,maximum:12},
];
export const DRAMA_RESERVE_LEVELS=[0,2,4,6,7,9];
export const reserveLevel=drama=>Math.max(0,DRAMA_RESERVE_LEVELS.findIndex(level=>level>=drama));
export const normalizeName=name=>name.normalize('NFKC').replace(/[\s·・.'’\-]/g,'').toLowerCase();
export const famousNames=new Set(HISTORICAL_ROWS.map(row=>normalizeName(row[1])));
export const vividBynames=new Set(['岩雀','赤石','小鹿','北风','芦苇','细雨','白羽','星火','稻香','雨季','白鹭','河湾','木棉','玉米','雨水','白云','山谷','白石']);
export function nameDrama(person){
  if(person.historical)return 0;
  const full=normalizeName(person.name);
  if(famousNames.has(full))return 3;
  const parts=person.name.split('·');
  if(new Set(parts).size<parts.length)return 3;
  if(/(.{2,})\1/u.test(full))return 2;
  if(parts.length>1&&parts.some(part=>vividBynames.has(part)))return 1;
  return 0;
}
export function serialDrama(id){
  const digits=String(id);
  let score=0;
  for(const match of digits.matchAll(/(\d)\1{3,}/g))score=Math.max(score,Math.min(3,match[0].length-3));
  for(let i=0;i<digits.length-3;i++){
    for(let length=4;length<=7&&i+length<=digits.length;length++){
      const run=digits.slice(i,i+length);
      if('0123456789'.includes(run)||'9876543210'.includes(run))score=Math.max(score,Math.min(3,length-3));
      if(length>=5&&run===[...run].reverse().join(''))score=Math.max(score,length>=7?2:1);
    }
  }
  if(/(\d{2})\1\1\1|(\d{3})\2\2|123321|314159|5201314/.test(digits))score=Math.max(score,3);
  else if(/(\d{2})\1\1|(\d{3})\2|12121|89898|24680|13579|8888|6666/.test(digits))score=Math.max(score,2);
  else if(/(\d{2})\1|1314|520520|250250|6767/.test(digits))score=Math.max(score,1);
  return score;
}
export function wishDrama(person){
  const [body,intellect,happiness,fame]=person.attributes.map(item=>item.score);
  const {remaining,life,wishKind,age}=person;
  if(!wishKind)return 0;
  const future=['longLife','familyLives','stayTogether','seeFuture','returnHome','growUp'].includes(wishKind);
  if(remaining!==null){
    if(remaining<=12&&future)return remaining<=1?9:remaining<=3?8:5;
    if(remaining<=36&&['longLife','growUp','stayTogether'].includes(wishKind))return 3;
    if(remaining<=6&&['heal','care'].includes(wishKind))return body<=20?5:3;
    if(remaining<=6&&['money','recognition'].includes(wishKind))return 3;
    if(life>=1128&&age>=1080&&wishKind==='longLife')return 2;
  }
  if(wishKind==='quiet'&&fame>=95)return fame>=119?4:3;
  if(wishKind==='strength'&&body<=12)return body<=4?3:2;
  if(wishKind==='recognition'&&fame<=12&&intellect>=80)return 3;
  if(wishKind==='learn'&&intellect<=9)return 2;
  if(wishKind==='food'&&happiness<=20)return 1;
  return 0;
}
export function talentDrama(person){
  if(person.historical)return 0;
  let score=0;
  for(const tag of person.tags)if(tag.early)score=Math.max(score,Math.min(6,3+tag.tier));
  const talent=careerTalent(person.tags,person.year,person.age);
  if(talent&&!talent.fits.test(person.role))score=Math.max(score,Math.min(6,2+talent.tag.tier));
  return score;
}
export function dramaScore(person){
  const [body,intellect,happiness,fame,looks,luck]=person.attributes.map(attribute=>attribute.score);
  const high=Math.max(body,intellect,happiness,fame,looks,luck),low=Math.min(body,intellect,happiness,fame,looks,luck);
  const {life,remaining,age,wishKind,tags}=person;
  let score=nameDrama(person)+serialDrama(person.id)+wishDrama(person)+talentDrama(person);
  if(high>=99&&low<=4)score+=3;
  else if(high>=95&&low<=8)score+=2;
  else if(high>=88&&low<=14||happiness>=78&&body<=28||intellect>=84&&fame<=22)score+=1;
  else if(looks>=93&&luck<=10||luck>=96&&happiness<=8)score+=1;

  if(life!==null){
    if(life<=24&&age<12&&tags.length>=2){
      score+=3+Math.min(2,tags.length-2);
    }
    if(happiness>=99&&remaining<=12){
      score+=remaining<=3?(age<360?5:4):3;
    }
    if(life>=984&&body<=38)score+=body<=10?3:body<=23?2:1;
    if(life>=72&&life<=360&&body>=70)score+=body>=91?2:1;
    if(remaining<=3&&age>=72)score++;
  }
  if(happiness<=26&&['stayTogether','familyLives','returnHome','quiet','play'].includes(wishKind))score++;
  if(age>=768&&happiness>=78)score+=1;
  return Math.min(score,10);
}
export function dramaRoll(low,high){
  return low+Math.floor(Math.random()*(high-low+1));
}
export function dramaState(raw?: any): DramaState {
  const left=DRAMA_WINDOWS.map((window,i)=>{
    const value=raw?.left?.[i];
    return Number.isInteger(value)&&value>0&&value<=window.maximum?value:dramaRoll(window.minimum,window.maximum);
  });
  const targets=DRAMA_WINDOWS.map(({low,high},i)=>{
    const value=raw?.targets?.[i];
    return Number.isInteger(value)&&value>=low&&value<=high?value:dramaRoll(low,high);
  });
  return {left,targets,queue:validDramaQueue(raw?.queue)};
}
export function validDramaQueue(keys){
  return Array.isArray(keys)?keys.filter(key=>validKey(key)&&historicalById.has(Number(key.split(':')[0]))):[];
}
export function requiredDrama(state){
  return Math.max(0,...state.targets.map((target,i)=>state.left[i]===1?target:0));
}

export function advanceDrama(state,person,queue){
  const score=dramaScore(person);
  const completed=state.left.map((left,i)=>score>=(left===1?state.targets[i]:DRAMA_WINDOWS[i].low));
  const left=DRAMA_WINDOWS.map((window,i)=>completed[i]?dramaRoll(window.minimum,window.maximum):Math.max(1,state.left[i]-1));
  const targets=DRAMA_WINDOWS.map(({low,high},i)=>completed[i]?dramaRoll(low,high):state.targets[i]);
  return {left,targets,queue};
}
