import type { Identity, Person } from '@/types/game';
import {
  BUFFETT_ID,
  CHIANG_ID,
  PRESENT_MONTH,
  TOTAL,
  clamp,
  pick,
  randomFor,
  supportedPersonId,
  tokens,
  weighted,
} from '@/core/rng';
import {
  GIFT_BLOCKS,
  SCORE_A,
  SCORE_Q,
  TIER_X,
  attributePercentile,
  cardX,
  giftTierOf,
  gompertzAge,
  lifespanSurvival,
  naturalRankAt,
  percentileOfRank,
  rankForPercentile,
  rankForScore,
  scoreForRank,
  scoreForX,
  tierForRank,
  tierForX,
} from '@/core/scoring';
import {
  ABILITIES,
  ABILITY_ERAS,
  ABILITY_INDEX,
  ABILITY_INDEX_BY_NAME,
  ABILITY_POOLS,
  ATTRIBUTES,
  CAREER_FIT,
  COGNITIVE_INNATE,
  COGNITIVE_SKILLS,
  COGNITIVE_TRAITS,
  HISTORICAL_SKILLS,
  MODERN_TALENTS,
  PHYSICAL_ABILITY_INDICES,
  PHYSICAL_INNATE,
  PHYSICAL_SKILLS,
  PHYSICAL_TRAITS,
  RARITIES,
  RESEARCH_OCCUPATIONS,
  SPORTS_OCCUPATIONS,
} from '@/data/abilities';
import {
  HISTORICAL_CATEGORIES,
  HISTORICAL_FAME_INDEX,
  HISTORICAL_FAME_UR,
  HISTORICAL_FAME_ORDER,
  HISTORICAL_OCCUPATIONS,
  HISTORICAL_ROWS,
  historicalById,
  historicalFame,
  retiredHistoricalIds,
} from '@/data/historical/rows';
import {
  BODY_TALENTS,
  FAMOUS_CRAFT,
  FAMOUS_CRAFT_NAMES,
  FAMOUS_FALLBACK,
  FAMOUS_OCCUPATION_POOLS,
  FAMOUS_ROLE_OCCUPATIONS,
  FAMOUS_TALENT_POOLS,
  FAMOUS_WARRIORS,
  HISTORICAL_ATTRIBUTE_BASIS,
  HISTORICAL_CASES,
  HISTORICAL_EDITORIAL_TALENTS,
  HISTORICAL_MIND,
  HISTORICAL_TALENT_FIXES,
  MIND_TALENTS,
  WU_ZETIAN_ROLES,
  historicalProfile,
} from '@/data/historical/editorial';
import { SPECIAL_PEOPLE } from '@/data/historical/special';
import { NAME_POOLS, PROFILES, SURNAME_PROFILES, registerLatinName } from '@/data/names';
import {
  AGRARIAN_WORK,
  BIRTH_ANCHORS,
  BIRTH_PERIODS,
  REGIONS,
  REGIONAL_WEIGHTS,
  eraFor,
  jobTable,
  originOf,
  professionFor,
} from '@/data/world';
import { wishFor } from '@/data/wishes';
import { SCORE_HISTOGRAM } from '@/data/reserves';
import { getLang } from '@/core/i18n';

const AGRARIAN = AGRARIAN_WORK;

let giftIndex=-1n,giftOverrides: Map<any, number> | null = null;
const giftResolved=new Map<bigint, any>();
let giftCandidatesCache: any = null;
export function giftCandidates(){
  if(!giftCandidatesCache){
    ATTRIBUTES.forEach((a,i)=>{a._g=i;});ABILITIES.forEach((a,i)=>{a._g=100+i;});
    giftCandidatesCache={attrs:[0,1,2,4,5].map(i=>ATTRIBUTES[i]),talents:ABILITIES.filter(a=>!a.minAge)};
  }
  return giftCandidatesCache;
}
// One build per attempt, weakest first: either a few standout ranks (most people) or an all-rounder (some SR/SSR, every UR).
export function giftBuild(tier,attempt,id){
  const {attrs,talents}=giftCandidates(),style=randomFor(id,0x91f6)(),r=randomFor(id,0x91f70000+attempt),map=new Map();
  if(tier===4||style<.15){
    const centre=9.6-.3*attempt;
    for(const a of attrs)map.set(a._g,Math.max(1,Math.floor(10**(centre+(r()-.5)*1.2))));
    return map;
  }
  const n=1+attempt%3,top=Math.log10(RARITIES[tier].threshold)+1-Math.floor(attempt/3);
  const pool=attrs.concat(talents.slice().sort(()=>r()-.5).slice(0,6)).sort(()=>r()-.5);
  for(let k=0;k<n;k++)map.set(pool[k]._g,Math.max(1,Math.floor(10**(top-r()*1.5))));
  return map;
}
export function giftFor(index){
  const tier=giftTierOf(index);if(!tier)return null;
  let found: any = giftResolved.get(index);
  if(found===undefined){
    const id=Number(index)+1;found=null;let fallback: any=null;
    for(let attempt=0;attempt<18&&!found;attempt++){
      giftIndex=index;giftOverrides=giftBuild(tier,attempt,id);
      const identity=identityOf(id);
      for(const f of [.3,.5,.7,.9]){const t=snapshot(identity,Math.floor(identity.maxAge*f)).tier;if(t===tier){found=giftOverrides;break;}if(t>tier&&!fallback)fallback=giftOverrides;}
    }
    found=found??fallback??giftOverrides;
    if(giftResolved.size>4000)giftResolved.delete(giftResolved.keys().next().value!);
    giftResolved.set(index,found);
  }
  return found;
}
export function rankAt(attribute,index){
  if(index!==giftIndex){giftIndex=index;giftOverrides=null;const g=giftFor(index);giftIndex=index;giftOverrides=g;}
  if(giftOverrides){const rank=giftOverrides.get(attribute._g);if(rank!==undefined)return rank;}
  return naturalRankAt(attribute,index);
}

export function curatedTalents(talents) {
  return talents.map(([name,rank,fromAge]) => ({
    i:ABILITY_INDEX_BY_NAME.get(name), rank, tier:tierForRank(rank), fromAge,
  }));
}
export function abilityRanks(identity,year){
  const index=BigInt(identity.id-1);
  const era=ABILITY_ERAS.findLastIndex(since=>since<=year);
  return ABILITY_POOLS[Math.max(0,era)].map(i=>({i,rank:rankAt(ABILITIES[i],index)}));
}
export function abilities(identity,age,year,aptitude){
  const ranks=abilityRanks(identity,year),tags: any[]=[];
  for(const {i,rank} of ranks){
    if(rank>RARITIES[1].threshold)continue;
    const ability=ABILITIES[i];
    tags.push({i,rank,tier:tierForRank(rank)});
  }
  const early=earlyTalent(identity,age);
  if(early)tags.push(early);
  return tags.sort((a,b)=>a.rank-b.rank);
}
// A few people born long before a modern craft existed still carry a rare gift for it.
// MODERN_TALENTS imported from abilities
// ((ability,i)=>ability.since>=1850&&ability.minAge?[i]:[]);
export function earlyTalent(identity,age){
  if(identity.historical||age<96)return null;
  const index=BigInt(identity.id-1),lucky=randomFor(identity.id,0x7e1a0c31)()<.02;
  let best: any=null;
  for(const i of MODERN_TALENTS){
    if((ABILITIES[i].since??Infinity)<=identity.birth+110)continue;
    const rank=rankAt(ABILITIES[i],index);
    if(rank<=RARITIES[2].threshold||lucky&&rank<=RARITIES[1].threshold)if(!best||rank<best.rank)best={i,rank,tier:tierForRank(rank),early:true};
  }
  return best;
}
// Careers that can put a rare talent to use; anyone else with that talent is working against it.

export function careerTalent(tags: any[],year: number,age: number): any {
  if(year<1950||age<216)return null;
  let best: any=null;
  for(const fit of CAREER_FIT){
    const tag=tags.find(tag=>tag.i===fit.i&&!tag.early&&tag.tier>=2);
    if(tag&&(!best||tag.rank<best.tag.rank))best={...fit,tag};
  }
  return best;
}

export const calendar = year => year < 1 ? `公元前${1-year}年` : `公元${year}年`;
// Splits the broad cultures into the peoples who live there. Uses its own draw (extra), so nothing else about a person changes.
export function nationalProfile(profile,region,year,extra){
  const {key,place}=profile,x=extra();
  if(key==='early')return region==='东非'&&year>=1000?{key:'eastafrica',place}:profile;
  if(region==='东亚'&&key.startsWith('china')&&year>-300&&x<.055)return {key:'korea',place:'朝鲜半岛'};
  if(key==='europe'){
    if(place==='不列颠群岛')return {key:'british',place};
    if(place==='伊比利亚半岛')return {key:'iberian',place};
    if(place==='东欧平原')return {key:'russian',place};
    if(x<.22)return {key:'italian',place:'意大利半岛'};
    if(x<.46)return {key:'french',place:'法兰西'};
    return profile;
  }
  if(key==='spanish'&&place==='南美大西洋沿岸')return {key:'brazil',place};
  if(key==='west'&&year>=1100&&x<.3)return {key:'turkish',place:'安纳托利亚'};
  if((key==='southeast'||key==='indoModern')&&year>=900){
    if(place==='中南半岛')return {key:'vietnam',place};
    if(place==='湄公河流域')return {key:'thai',place};
    if(year>=1600&&x<.4)return {key:'filipino',place:'菲律宾群岛'};
  }
  if(key==='india'&&year>=1200&&x<.32)return {key:'southasiaMuslim',place};
  return profile;
}
export function culturalProfile(region, year, rng){
  if(year < -3199) return {key:'early', place:region};
  switch(region){
    case '东亚': {
      if(year > 600 && rng() < .09) return {key:'japan',place:'日本列岛'};
      const key = year < 500 ? 'chinaEarly' : year < 1949 ? 'chinaImperial' : 'chinaModern';
      return {key, place:pick(tokens('黄河流域/长江流域/关中/江淮/川盆地/珠江流域'),rng).replace('川盆地','四川盆地')};
    }
    case '南亚': {
      if(year < -1500) return {key:'early',place:pick(tokens('印度河流域/恒河平原/德干高原'),rng)};
      if(year >= -300 && rng()<.22) return {key:'tamil',place:pick(tokens('南印度沿岸/德干高原南缘'),rng)};
      return {key:'india',place:pick(tokens('恒河平原/印度河流域/德干高原'),rng)};
    }
    case '西亚': {
      if(year >= -750 && rng()<.28) return {key:year<650?'iran':'persian',place:'伊朗高原'};
      if(year < -200) return {key:'westAncient',place:'两河流域'};
      if(year < 650) return rng()<.42?{key:'iran',place:'两河流域'}:{key:'mediterranean',place:pick(tokens('安纳托利亚/黎凡特'),rng)};
      return {key:'west',place:pick(tokens('两河流域/阿拉伯半岛/黎凡特'),rng)};
    }
    case '欧洲': return {key:year < -900 ? 'early' : year < 500 ? 'mediterranean' : 'europe',place:pick(year < 500 ? tokens('地中海北岸/巴尔干半岛/意大利半岛') : tokens('莱茵河流域/伊比利亚半岛/中欧平原/多瑙河流域/不列颠群岛/东欧平原'),rng)};
    case '北非': return {key:year < -3100 ? 'early' : year < -300 ? 'egypt' : year < 640 ? 'nileLate' : 'west',place:year < 640 ? '尼罗河流域' : pick(tokens('尼罗河流域/马格里布'),rng)};
    case '东非': return year > 950 && rng()<.32 ? {key:'swahili',place:'东非沿岸'} : {key:'early',place:pick(tokens('东非大湖区/东非高原'),rng)};
    case '西非': return {key:year < 300 ? 'early' : 'africa',place:pick(tokens('尼日尔河流域/西非草原/几内亚湾沿岸'),rng)};
    case '东南亚': return {key:year < 500 ? 'early' : year < 1940 ? 'southeast' : 'indoModern',place:pick(tokens('中南半岛/湄公河流域/马来群岛'),rng)};
    case '美洲': {
      if(year < -1500) return {key:'early',place:pick(tokens('中美洲/安第斯山地/北美大陆'),rng)};
      if(year < 1500) return rng()<.54 ? {key:'americaEarly',place:year < 1300 ? '中美洲' : '墨西哥高原'} : {key:'andes',place:'安第斯山地'};
      if(year < 1620 || rng()<.74) return {key:'spanish',place:pick(tokens('墨西哥高原/中美洲/加勒比海沿岸/安第斯山地/南美大西洋沿岸'),rng)};
      return {key:'north',place:pick(tokens('北美东岸/北美内陆/北美西岸'),rng)};
    }
    default: return {key:year < 1000 ? 'early' : year < 1800 || rng()<.46 ? 'ocean' : 'north',place:year < 1000 ? '大洋洲' : pick(tokens('澳洲东岸/波利尼西亚群岛/南太平洋沿岸'),rng)};
  }
}
export function profileName(profile,female,year,rng,id){return registerLatinName(profileNameBase(profile,female,year,rng,id),profile.key);}
export function profileNameBase(profile,female,year,rng,id){
  const key=profile.key;
  const [male,woman,family]=NAME_POOLS[key],givenPool=female?woman:male;
  // Keep the same birth and lifespan random sequence as existing character IDs.
  const given=pick(givenPool,rng),suffix=pick(family,rng);
  const variant=randomFor(id,0x3c3ae271);
  if(key.startsWith('china')||key==='korea'||key==='vietnam')return suffix+given;
  if(key==='russian'&&female)return given+'·'+(suffix.endsWith('夫')?suffix.slice(0,-1)+'娃':suffix);
  if(key==='japan')return year<1875&&rng()<.8?given+'·'+suffix:suffix+given;
  if(key==='early'){
    const informal=year>=-3199||rng()<.55;
    return informal&&variant()<.08?given:suffix+'·'+given;
  }
  if(key==='west'&&year>650&&year<1860&&rng()<.57)return given+(female?'·宾特·':'·本·')+suffix.split('·').at(-1);
  const formal=SURNAME_PROFILES.has(key)&&(year>1500||rng()<.37);
  if(formal&&year>=1650&&['europe','spanish','north'].includes(key)&&variant()<.42){
    const second=pick(givenPool,variant);
    if(second!==given)return given+'·'+second+'·'+suffix;
  }
  return given+'·'+(key==='west'?suffix.split('·').at(-1):suffix);
}

export function monthOfBirth(id,epochIndex){
  const {begin,duration}=BIRTH_PERIODS[epochIndex];
  const edges=BIRTH_ANCHORS[epochIndex];
  let lo=0,hi=edges.length-1;
  while(lo<hi){
    const middle=(lo+hi)>>1;
    if(edges[middle]<id)lo=middle+1;
    else hi=middle;
  }
  const prior=lo?edges[lo-1]:(BIRTH_PERIODS[epochIndex-1]?.last??0);
  const firstMonth=Math.floor(duration*lo/edges.length);
  const span=Math.floor(duration*(lo+1)/edges.length)-firstMonth;
  return begin+firstMonth+Math.floor((id-prior-1)*span/(edges[lo]-prior));
}
// A post, not a description: "乾隆皇帝" is shown as 皇帝, "德国外交部长" as 外交部长, "唐朝将领" as 将领.
const TITLE_PREFIX=/^(美国|英国|法国|德国|苏联|苏俄|日本|印度|俄罗斯帝国|俄罗斯|俄国|奥斯曼|奥地利|意大利|伊拉克|土耳其|智利|加纳|肯尼亚|坦桑尼亚|新加坡|刚果|古巴|埃及|南非|沙特阿拉伯|巴基斯坦|朝鲜|越南|伊朗|莫卧儿|清朝|明朝|唐朝|唐代|北宋|南宋|西汉|东汉末年|东汉|蜀汉|曹魏|孙吴|东吴|武周|秦朝|秦国|齐国|战国赵国|战国|春秋|雅典|马其顿|罗马|东罗马|西罗马|迦太基|阿拉伯|倭马亚王朝|阿拔斯王朝|阿拔斯|塞尔柱|法蒂玛王朝|阿尤布王朝|蒙古帝国|蒙古|帖木儿帝国|萨法维王朝|卡扎尔王朝|孔雀王朝|托勒密王朝|阿卡德王国|古巴比伦|新巴比伦|古埃及|波斯|斯巴达|本都|伊庇鲁斯|英格兰与丹麦|英格兰|苏格兰|大不列颠|威塞克斯|丹麦|瑞典|普鲁士|哈布斯堡|神圣罗马帝国|神圣罗马|西班牙|卡斯蒂利亚|夏威夷|祖鲁|阿散蒂|马里帝国|印加|阿兹特克|蒲甘王朝|吴哥|东吁王朝|阮朝|越南陈朝|陈朝|南唐|后金|高句丽|吐蕃|匈人|德意志帝国|德川家|明郑|江户幕府|日本战国|战国|明治时期|美利坚联盟国|大哥伦比亚|南美独立战争|墨西哥革命|印度起义|古巴独立战争|海地革命|胡斯派|瓦拉几亚|波兰立陶宛|波兰|扎波罗热哥萨克|恩东戈与马坦巴|拉科塔部落|拉科塔战争|阿帕奇|迈索尔|马拉塔|伊斯兰教|基督教|天主教|唐代佛教|东晋佛教|陆军|海军|亚历山大麾下|切鲁西部族|国家或|苏联对外贸易|开国|早期|伊朗|英国陆军|法兰克|法兰克军队|蜀汉|奥斯曼海军|明朝水师|朝鲜水军|雅典海军)/;
export function plainTitle(title){
  let t=String(title||'').split('、')[0];
  if(/皇帝$|^汉高祖$|^汉武帝$|^汉光武帝$|^隋文帝$|^唐太宗$|^唐玄宗$|^宋太祖$|^元世祖$|^明太祖$|^明成祖$/.test(t))return '皇帝';
  for(const [re,post] of ([[/天皇$/,'天皇'],[/沙皇$/,'沙皇'],[/法老$/,'法老'],[/女王$/,'女王'],[/王后$/,'王后'],[/国王$/,'国王'],[/赞普$/,'赞普'],[/大汗$/,'大汗'],[/苏丹$/,'苏丹'],[/沙阿$/,'沙阿'],[/哈里发$/,'哈里发'],[/大公$/,'大公'],[/君主$/,'君主'],
    [/(创始人|创立者|开祖)$/,/王朝/.test(t)?'君主':'宗教领袖'],[/统治者$/,'君主'],[/核心人物$|宗教领袖$|圣徒运动领袖$/,'宗教领袖'],[/主席$/,'主席'],[/僧人$/,'僧人'],[/将领$/,'将领'],[/统帅$/,'统帅'],[/元帅$/,'元帅'],[/委员长$/,'委员长'],[/总督$/,'总督']] as Array<[RegExp, string]>))if(re.test(t))return post;
  for(let n=0;n<4;n++){const m=t.match(TITLE_PREFIX);if(!m||m[0].length>=t.length||t[m[0].length]==='教')break;t=t.slice(m[0].length);}
  return t;
}
export function historicalIdentity(row){
  const [id,name,categoryIndex,title,birthMonth,birthDetail,birthDay,deathMonth,deathDetail,place,region,country,female,,qid,talents,originalName,looksEstimate,happyEstimate,deathDay]=row;
  const birth=Math.floor(birthMonth/12),month=birthMonth-birth*12;
  let profile=nationalProfile(culturalProfile(region,birth,randomFor(id,0x19ccfe83)),region,birth,randomFor(id,0x6e47a1c3)).key;
  if(['CN','TW','HK','MO'].includes(country))profile=birth<500?'chinaEarly':birth<1949?'chinaImperial':'chinaModern';
  if(country==='JP')profile='japan';
  if(['KR','KP'].includes(country))profile='korea';
  if(country==='MN')profile='chinaImperial';
  if(region==='欧洲')profile=birth<600?'mediterranean':'europe';
  if(country==='EG'&&birth<650)profile=birth<-330?'egypt':'nileLate';
  if(country==='US'||country==='CA'||country==='AU'||country==='NZ')profile='north';
  const life=deathMonth===null?null:Math.max(1,deathMonth-birthMonth-(deathDay!==undefined&&deathDay<birthDay?1:0));
  const maxAge=life===null?Math.max(0,Math.min(PRESENT_MONTH-birthMonth,59*12)):life-1;
  const historical: any={
    category:HISTORICAL_CATEGORIES[categoryIndex],categoryIndex,title:plainTitle(title),originalName,qid,country,birthDetail,birthDay,deathDetail,looksEstimate,happyEstimate,
    occupation:HISTORICAL_OCCUPATIONS.get(id),
  };
  historical.tags=curatedTalents(HISTORICAL_EDITORIAL_TALENTS[id])
    .sort((a,b)=>a.rank-b.rank);
  // The original estimates still feed the six-attribute model for legacy cards.
  historical.attributeTags=historicalProfile(id)?null:
    (id===CHIANG_ID?talents.map(([i,rank,tier])=>({i,rank,tier})):
      famousTalents(id,birth,categoryIndex,FAMOUS_CRAFT[name]??historical.occupation,talents.map(([i,rank,tier])=>({i,rank,tier}))))
      .sort((a,b)=>a.rank-b.rank);
  return {id,name,birth,month,birthMonth,maxAge,life,region,place,female:!!female,profile,historical};
}
// Extra talents for famous people, drawn from what their field calls for; the most famous get more, and some rank among history's top ten.

export const famousOrder=id=>HISTORICAL_FAME_INDEX.get(id)??HISTORICAL_ROWS.length;
export function famousPool(categoryIndex,occupation){
  // Rulers, generals, ministers, philosophers and religious figures are defined by their role; everyone else by their occupation.
  const occ=occupation||'',byRole=categoryIndex>=1&&categoryIndex<=5&&!FAMOUS_CRAFT_NAMES.has(occ)?FAMOUS_TALENT_POOLS[HISTORICAL_CATEGORIES[categoryIndex]]:null;
  return ((byRole??(FAMOUS_OCCUPATION_POOLS as Array<[RegExp, string]>).find(([re])=>re.test(occ))?.[1]??FAMOUS_TALENT_POOLS[HISTORICAL_CATEGORIES[categoryIndex]]??'')+'/'+FAMOUS_FALLBACK)
    .split('/').map(name=>ABILITY_INDEX_BY_NAME.get(name)).filter(i=>i!==undefined);
}
// Signature talent rank: the most famous are among history's best at it.
// Fame is not ability. Each famous person's card rarity follows what they could actually do:
// the all-time greats of their field are UR; most accomplished figures SSR; those famous mainly for a post, a birth or notoriety SR or R.
const FAMOUS_MERIT_BY_NAME={"Pope John Paul II":3,"Pope Gregory I":3,"Pope Benedict XVI":3,"Pope Innocent III":3,"Pope Leo I":3,"Pope Sylvester II":3,"Lee Kuan Yew":3,"Otto von Bismarck":3,"Alfred the Great":3,"Chandragupta Maurya":3,"Abbas the Great":3,"Nader Shah":3,"Ivan III of Russia":3,"Yongle Emperor":3,"Emperor Wen of Sui":3,"Emperor Guangwu of Han":3,"Songtsen Gampo":3,"Pachacuti":3,"Shaka":3,"Sundiata Keita":3,"Jayavarman VII":3,"Bayinnaung":3,"Kamehameha I":3,"Nurhaci":3,"Sargon of Akkad":3,"Gustav I of Sweden":3,"Menelik II":3,"Toussaint Louverture":3,"José de San Martín":3,"Alexander Hamilton":3,"Jawaharlal Nehru":3,"Julius Nyerere":3,"Kwame Nkrumah":3,"Václav Havel":3,"Helmut Kohl":3,"Willy Brandt":3,"Charles X Gustav of Sweden":3,"Aurangzeb":3,"Shah Jahan":3,"Emperor Xuanzong of Tang":3,"Tipu Sultan":3,"Babur":3,"Anawrahta":3,"Osei Tutu I":3,"Emperor Gia Long":3,"Queen Nzinga":3,"Ismail I":3,"Simón Bolívar":3,"Mustafa Kemal Atatürk":3,"Charles de Gaulle":3,"Franklin D. Roosevelt":3,"Thomas Jefferson":3,"Elizabeth I of England":3,"Catherine the Great":3,"Kublai Khan":3,"Hongwu Emperor":3,"Kangxi Emperor":3,"Emperor Wu of Han":3,"Emperor Gaozu of Han":3,"Wu Zetian":3,"Ögedei Khan":3,"Möngke Khan":3,"Harun al-Rashid":3,"Justinian I":3,"Basil II":3,"Trajan":3,"Hadrian":3,"Marcus Aurelius":3,"Constantine the Great":3,"Frederick the Great":3,"Maria Theresa":3,"Gustavus Adolphus of Sweden":3,"Louis XIV of France":3,"Henry VIII":3,"Charles V, Holy Roman Emperor":3,"Philip II of Macedon":3,"Darius the Great":3,"Ramesses II":3,"Hammurabi":3,"Cleopatra":3,"Augustus":4,"Deng Xiaoping":3,"Alexander Suvorov":3,"Helmuth von Moltke the Elder":3,"Epaminondas":3,"Arthur Wellesley, 1st Duke of Wellington":3,"Võ Nguyên Giáp":3,"Konstantin Rokossovsky":3,"Saigō Takamori":3,"Louis-Nicolas Davout":3,"Narses":3,"Minamoto no Yoshitsune":3,"Takeda Shingen":3,"Uesugi Kenshin":3,"Zhang Fei":3,"Koxinga":3,"Aleksandr Vasilevsky":3,"Michiel de Ruyter":3,"Henri de La Tour d'Auvergne, Viscount of Turenne":3,"Louis, Grand Condé":3,"Maurice de Saxe":3,"Tōgō Heihachirō":3,"Trần Hưng Đạo":3,"Huo Qubing":3,"Wei Qing":3,"Li Jing (Tang dynasty)":3,"Guo Ziyi":3,"Xu Da":3,"Bai Qi":3,"Li Mu":3,"Han Shizhong":3,"Yu Qian":3,"John Churchill, 1st Duke of Marlborough":3,"Raimondo Montecuccoli":3,"Bertrand du Guesclin":3,"Eulji Mundeok":3,"Amr ibn al-As":3,"Sa'd ibn Abi Waqqas":3,"Tariq ibn Ziyad":3,"Muhammad bin Qasim":3,"Hamilcar Barca":3,"Stilicho":3,"Robert E. Lee":3,"Chester W. Nimitz":3,"Lian Po":3,"Tian Dan":3,"Li Guang":3,"Zhou Yu":3,"Lu Xun (Eastern Wu)":3,"Zhao Yun":3,"Ma Chao":3,"Zhang Liao":3,"Huang Zhong":3,"Meng Tian":3,"Ban Chao":3,"Wu Qi":3,"Sanada Yukimura":3,"Date Masamune":3,"Miyamoto Musashi":3,"Simo Häyhä":3,"Ahmad Shah Massoud":3,"Omar Mukhtar":3,"Abd el-Krim":3,"Crazy Horse":3,"Sitting Bull":3,"Geronimo":3,"Baji Rao I":3,"Jan Karol Chodkiewicz":3,"Pyotr Bagration":3,"Dragut":3,"Joseph Radetzky von Radetz":3,"Gebhard Leberecht von Blücher":3,"André Masséna":3,"Jean Lannes":3,"Michel Ney":3,"Zhang Juzheng":3,"Guan Zhong":3,"Shang Yang":3,"Li Si":3,"Xiao He":3,"Fang Xuanling":3,"Wei Zheng":3,"Di Renjie":3,"Yelü Chucai":3,"Zeng Guofan":3,"Zuo Zongtang":3,"Li Hongzhang":3,"Nizam al-Mulk":3,"Jean-Baptiste Colbert":3,"Klemens von Metternich":3,"Charles Maurice de Talleyrand-Périgord":3,"Sokollu Mehmed Pasha":3,"Köprülü Mehmed Pasha":3,"Pargalı Ibrahim Pasha":3,"Thomas Cromwell":3,"Camillo Benso":3,"Jean Monnet":3,"Ōkubo Toshimichi":3,"Kido Takayoshi":3,"Iwakura Tomomi":3,"Amir Kabir":3,"Pyotr Stolypin":3,"Sergei Witte":3,"Jeong Do-jeon":3,"Yi I":3,"Yao Chong":3,"Raja Todar Mal":3,"William Pitt the Younger":3,"Maximilien de Béthune, Duke of Sully":3,"Anne Robert Jacques Turgot":3,"Jacques Necker":3,"Joseph Fouché":3,"Henry Kissinger":3,"George Marshall":3,"Mutsu Munemitsu":3,"Sima Yi":3,"Cardinal Richelieu":3,"Jules Mazarin":3,"Benjamin Franklin":3,"Scipio Africanus":3,"Belisarius":3,"Khalid ibn al-Walid":3,"Georgy Zhukov":3,"Erich von Manstein":3,"Erwin Rommel":3,"Prince Eugene of Savoy":3,"Mikhail Kutuzov":3,"Khayr al-Din Barbarossa":3,"Yue Fei":3,"Qi Jiguang":3,"Yi Sun-sin":3,"Ulysses S. Grant":3,"Oda Nobunaga":3,"Tokugawa Ieyasu":3,"Toyotomi Hideyoshi":3,"Xiang Yu":3,"Cao Cao":3,"Guan Yu":3,"Zheng He":3,"Lü Bu":3,"Liu Bei":3,"Sun Quan":3,"Cao Pi":3,"Cao Zhi":3,"Queen Victoria":2,"Elizabeth II":2,"George VI":2,"Franz Joseph I of Austria":2,"Louis XVI of France":2,"Charles I of England":2,"James VI and I":2,"George III of the United Kingdom":2,"Charles II of England":2,"Wilhelm II, German Emperor":2,"Anne, Queen of Great Britain":2,"John, King of England":2,"Richard III of England":2,"Nicholas II of Russia":2,"Francis II, Holy Roman Emperor":2,"Napoleon III":2,"Hirohito":2,"Tiberius":2,"Claudius":2,"Bhumibol Adulyadej":2,"Mohammad Reza Pahlavi":2,"Kim Il-sung":2,"Saddam Hussein":2,"Muammar Gaddafi":2,"Nikita Khrushchev":2,"Boris Yeltsin":2,"Silvio Berlusconi":2,"Jimmy Carter":2,"George H. W. Bush":2,"John F. Kennedy":2,"Alain Delon":2,"Brigitte Bardot":2,"Marlene Dietrich":2,"Audrey Hepburn":2,"Marlon Brando":2,"Richard Harris":2,"James Stewart":2,"Richard Burton":2,"Jean-Paul Belmondo":2,"Patrick Swayze":2,"Louis de Funès":2,"Robin Williams":2,"Marilyn Monroe":2,"Claudia Cardinale":2,"Romy Schneider":2,"Gina Lollobrigida":2,"Debbie Reynolds":2,"Elizabeth Taylor":2,"Bud Spencer":2,"Paul Newman":2,"Charles Bronson":2,"Sean Connery":2,"Yul Brynner":2,"Gene Hackman":2,"Marcello Mastroianni":2,"Mary Pickford":2,"Sarah Bernhardt":2,"Humphrey Bogart":2,"Greta Garbo":2,"Ingrid Bergman":2,"James Dean":2,"Hedy Lamarr":2,"Andrew the Apostle":2,"Matthew the Apostle":2,"Saint Nicholas":2,"James, son of Zebedee":2,"Mark the Evangelist":2,"James, brother of Jesus":2,"Saint Stephen":2,"Thomas the Apostle":2,"Luke the Evangelist":2,"John the Baptist":2,"Saint Peter":2,"Martin of Tours":2,"Anthony of Padua":2,"Justin Martyr":2,"Pocahontas":2,"Anne Frank":2,"Edgar de Wahl":2,"Howard Carter":2,"Draco":2,"Deborah":2,"Roland":2,"Hattori Hanzō":2,"Charlotte Corday":2,"Erich Mielke":2,"Benedict Arnold":2,"Sejanus":2,"Hafizullah Amin":2,"Lon Nol":2,"Erich Honecker":2,"Walter Ulbricht":2,"Todor Zhivkov":2,"Lucrezia Borgia":2,"Marie de' Medici":2,"Margaret of Valois":2,"Axel von Fersen the Younger":2,"Eugène de Beauharnais":2,"Empress Matilda":2,"Edward VII":2,"Albert, Prince Consort":2,"Heshen":2,"Aristotle Onassis":2,"Joseph Goebbels":2,"Karl Dönitz":2,"Wilhelm Keitel":2,"Alfred Jodl":2,"Joachim von Ribbentrop":2,"Lavrentiy Beria":2,"Ernst Röhm":2,"Cesare Borgia":2,"Emperor Taishō":2,"Emperor Meiji":2,"Victor Emmanuel II of Italy":2,"Harald Bluetooth":2,"Leif Erikson":2,"Erik the Red":2,"Vercingetorix":2,"Spartacus":2,"William Wallace":2,"Giacomo Casanova":2,"Howard Hughes":2,"Ivan the Terrible":2,"Hatshepsut":2,"Musa I of Mali":2,"Haile Selassie":2,"Pope Francis":2,"Tutankhamun":1,"Caligula":1,"Commodus":1,"Nero":1,"Kim Jong-il":1,"Nicolae Ceaușescu":1,"Ferdinand Marcos":1,"Pol Pot":1,"Leonid Brezhnev":1,"Saparmurat Niyazov":1,"Ivana Trump":1,"Grace Kelly":1,"Mata Hari":1,"Bernie Madoff":1,"O. J. Simpson":1,"Alois Hitler":1,"Carlo Buonaparte":1,"Lady Jane Grey":1,"Marie Antoinette":1,"Prince Philip, Duke of Edinburgh":1,"Rudolf, Crown Prince of Austria":1,"Archduke Franz Ferdinand of Austria":1,"Harold Harefoot":1,"Princess Alice of Battenberg":1,"Alexandra Feodorovna":1,"Queen Elizabeth The Queen Mother":1,"Marie Thérèse of France":1,"Grand Duchess Anastasia Nikolaevna of Russia":1,"Princess Sophie of Bavaria":1,"Margot Honecker":1,"Nicu Ceaușescu":1,"Sophia of Prussia":1,"Jean-Bédel Bokassa":1,"Francisco Macías Nguema":1,"Ieng Thirith":1,"Ieng Sary":1,"Son Sen":1,"Ratko Mladić":1,"Alexandre de Beauharnais":1,"Liu Shan":1,"Toyotomi Hideyori":1,"Babrak Karmal":1,"Pope John Paul I":1,"Pope Urban VII":1,"Pope Leo XI":1,"Pope Pius III":1,"Pope Pius VIII":1,"Saint Timothy":1,"Jude the Apostle":1,"Matthias the Apostle":1,"Saint Lucy":1,"Saint Valentine":1,"Saint Lawrence":1,"Pope Linus":1,"Jesus":4,"Muhammad":4,"Gautama Buddha":4,"Confucius":4,"Napoleon":4,"Albert Einstein":4,"Isaac Newton":4,"Leonardo da Vinci":4,"William Shakespeare":4,"Alexander the Great":4,"Qin Shi Huang":4,"Genghis Khan":4,"Julius Caesar":4,"Karl Marx":4,"Aristotle":4,"Charles Darwin":4,"Plato":4,"Socrates":4,"Ludwig van Beethoven":4,"Wolfgang Amadeus Mozart":4,"Galileo Galilei":4,"Marie Curie":4,"Laozi":4,"Pablo Picasso":4,"Michelangelo":4,"Nikola Tesla":4,"Nicolaus Copernicus":4,"Li Bai":4,"Zhuge Liang":4,"Emperor Taizong of Tang":4,"Homer":4,"Archimedes":4,"Sun Tzu":4,"Sima Qian":4,"Du Fu":4,"Su Shi":4,"Johann Sebastian Bach":4,"Immanuel Kant":4,"Leo Tolstoy":4,"Dante Alighieri":4,"René Descartes":4,"Charlemagne":4,"Alan Turing":4,"Johann Wolfgang von Goethe":4,"Fyodor Dostoevsky":4,"Raphael":4,"Rembrandt":4,"Hannibal":4,"Cyrus the Great":4,"Euclid":4,"Wang Xizhi":4,"Gottfried Wilhelm Leibniz":4,"Carl Friedrich Gauss":4,"Johannes Kepler":4,"Leonhard Euler":4,"James Clerk Maxwell":4,"Michael Faraday":4,"Mahatma Gandhi":4,"Abraham Lincoln":4,"George Washington":4,"Thomas Aquinas":4,"Avicenna":4,"Max Planck":4,"Niels Bohr":4,"Ibn al-Haytham":4,"Al-Khwarizmi":4,"Miguel de Cervantes":4,"Peter the Great":4,"Akbar":4,"Ashoka":4,"Mehmed the Conqueror":4,"Suleiman the Magnificent":4,"Saladin":4,"Timur":4,"Antoine Lavoisier":4,"Louis Pasteur":4,"Dmitri Mendeleev":4,"Adam Smith":4,"Friedrich Nietzsche":4,"Georg Wilhelm Friedrich Hegel":4,"Bernhard Riemann":4,"Han Xin":4,"Henri Poincaré":4,"Pierre-Simon Laplace":4,"David Hilbert":4,"John von Neumann":4,"Srinivasa Ramanujan":4,"Kurt Gödel":4,"Richard Feynman":4,"Werner Heisenberg":4,"Erwin Schrödinger":4,"Paul Dirac":4,"Emmy Noether":4,"Sejong the Great":4,"Subutai":4,"Nelson Mandela":4,"Winston Churchill":4,"Martin Luther":4,"Sigmund Freud":4,"Vincent van Gogh":4,"Claude Monet":4,"Frédéric Chopin":4,"Victor Hugo":4,"Ernest Rutherford":4,"Enrico Fermi":4,"Joseph-Louis Lagrange":4};
const famousMeritCache=new Map<number, number>();
export function famousMerit(id){
  if(id===CHIANG_ID||id===BUFFETT_ID)return 4;
  if(famousMeritCache.has(id))return famousMeritCache.get(id);
  const row=historicalById.get(id),order=famousOrder(id);
  let m=row?FAMOUS_MERIT_BY_NAME[row[16]]:undefined;
  if(m===undefined&&row){const cat=row[2];m=/^Pope /.test(row[16])?2:cat===4?2:cat===2?(order<600?3:2):cat===3?(order<1000?3:2):3;}
  m??=3;famousMeritCache.set(id,m);return m;
}
// a person's two best talents sit inside their own rarity: a UR genius can be among history's top ten, an SR figure cannot
export const signatureRank=(id,order,k)=>{
  const m=famousMerit(id),h=id+k*7919;
  if(m>=4)return 1+h%(order<10?10:order<200?100:1000);
  return [0,1e7,1e5,1e3][m]+1+h%([0,9e8,9.9e6,9.9e4][m]);
};
export function famousTalents(id,birth,categoryIndex,occupation,existing){
  const order=famousOrder(id),merit=famousMerit(id),count=merit<4?[0,3,5,7][merit]:order<10?14:order<100?11:order<900?8:6;
  // below UR, only the two signature talents reach the card's own rarity; every other talent sits at least one rarity lower
  const below=merit<4?RARITIES[merit].threshold+1:0;
  const r=randomFor(id,0x7a1e57),out: any[]=[],taken=new Set<number>();
  const pool=famousPool(categoryIndex,occupation).filter(i=>(ABILITIES[i].since??-1e9)<=birth+30&&(ABILITIES[i].until??1e9)>birth);
  // the first pool entry is always the person's best talent, the second their next best
  const sig=[signatureRank(id,order,0),signatureRank(id,order,1)].sort((a,b)=>a-b);if(sig[1]===sig[0])sig[1]++;
  pool.slice(0,2).forEach((i,k)=>{const rank=sig[k];out.push({i,rank,tier:tierForRank(rank)});taken.add(i);});
  for(const tag of existing)if(!taken.has(tag.i)&&out.length<count){const rank=Math.max(tag.rank,sig[1]+1+tag.i,below);out.push({...tag,rank,tier:tierForRank(rank)});taken.add(tag.i);}
  // the rest spread across every rarity, rarest least often
  for(const i of pool.slice(2)){
    if(out.length>=count)break;if(taken.has(i))continue;taken.add(i);
    const roll=r(),rank=roll<.08?1+Math.floor(r()*1000):roll<.3?1001+Math.floor(r()*99000):roll<.65?100001+Math.floor(r()*9.8e6):2e7+Math.floor(r()*9.7e8);
    const kept=Math.max(rank,sig[1]+1+i,below);out.push({i,rank:kept,tier:tierForRank(kept)});
  }
  return out;
}
// Adult deaths follow a Gompertz law (mortality doubling roughly every 7 years), conditioned on reaching 15.

export function baseIdentityOf(id: number): Identity {
  const row=historicalById.get(id);
  if(row)return historicalIdentity(row);
  const rng=randomFor(id,0x243f6a88);
  const i=BIRTH_PERIODS.findIndex(period=>id<=(period.last as number));
  const {epoch}=BIRTH_PERIODS[i];
  const [,,,,,underFive,young,adultMean]=epoch;
  const birthMonth=monthOfBirth(id,i);
  const birth=Math.floor(birthMonth/12),month=birthMonth-birth*12;
  const region=weighted(REGIONAL_WEIGHTS[i].map((weight,index)=>[weight,REGIONS[index]]),rng);
  const profile=nationalProfile(culturalProfile(region,birth,rng),region,birth,randomFor(id,0x6e47a1c3));
  const female=rng()<.491;
  const name=profileName(profile,female,birth,rng,id);
  const roll=rng();
  let life;
  if(roll<underFive)life=1+Math.floor(59*rng()**2);
  else if(roll<underFive+young)life=60+Math.floor(120*rng()*(.8+.2*rng()));
  else life=clamp(Math.round(12*gompertzAge(adultMean+(female?1.8:-1.8),Math.max(1e-12,rng()))),180,122*12);
  const maxAge=Math.min(life-1,PRESENT_MONTH-birthMonth);
  return {id,name,birth,month,birthMonth,maxAge,life,region,place:profile.place,female,profile:profile.key,birthPeriod:i};
}
const CHIANG_ROLES=[[1906,'学生'],[1911,'军人'],[1924,'军校校长'],[1926,'统帅'],[1928,'国民政府主席'],[1937,'统帅'],[1943,'国民政府主席'],[1948,'总统']];

export function snapshot(identity: Identity,age: number): Person {
  const {id,birth,month,profile,life}=identity;
  const year=birth+Math.floor((month+age)/12);
  const historical=identity.historical;
  const datedRole=id===CHIANG_ID?(CHIANG_ROLES as Array<[number, string]>).findLast(([since])=>year>=since)?.[1]:historical?.qid==='Q9738'?(WU_ZETIAN_ROLES as Array<[number, string]>).findLast(([since])=>year>=since)?.[1]:null;
  const role=datedRole??(historical&&age>=216?historical.title:
    historical&&age>=168?'青少年':professionFor(profile,year,age,randomFor(id,0xc3194a51)));
  const aptitude=historical?null:aptitudeFor(identity);
  const tags=(historical?historical.tags:abilities(identity,age,year,aptitude)) ?? [];
  let career=professionContext(identity,year,age,role);
  const talent=historical?null:careerTalent(tags,year,age);
  if(talent&&!talent.fits.test(career.role)&&randomFor(id,0x2c1f6b3d)()<.4)career={...career,role:talent.job};
  const attributes: any=attributesFor(identity,age,year,career,tags,aptitude);
  const wish=wishFor(identity,age,year,attributes);
  const x=attributes.targetX??cardX(attributes,tags,life,!!historical),score=scoreForX(x),tier=tierForX(x);
  const art=year>=1950?'modern':PROFILES[profile][3];
  return specialSnapshot({...identity,nation:originOf(identity)[0],era:eraFor(identity),year,age,remaining:life===null?null:life-age,role:career.role,wish:wish?.text,wishKind:wish?.kind,wishId:wish?.id??0,attributes,tags,x,score,tier,art});
}
// A few hand-made cards: fixed age, rarity UR, chosen talents. Two of them are prehistoric people with oddly familiar names.

export function identityOf(id: number): Identity {
  const base=baseIdentityOf(id),sp=SPECIAL_PEOPLE[id];
  return sp?{...base,...(sp.name?{name:sp.name}:{}),...(sp.female!==undefined?{female:sp.female}:{}),life:sp.life,maxAge:sp.life}:base;
}
export function specialSnapshot(p){
  const sp=SPECIAL_PEOPLE[p.id];if(!sp)return p;
  const attributes=p.attributes.map((a,i)=>{const rank=rankForScore(sp.attr[i]);return {...a,score:sp.attr[i],rank,scoreRank:rank,tier:tierForRank(rank)};});
  const tags=sp.tags.map(([name,tier],k)=>({i:ABILITY_INDEX_BY_NAME.get(name),rank:Math.max(1,Math.floor(RARITIES[tier].threshold*(.3-k*.02))),tier}));
  const x=TIER_X[4]*.4; // just inside UR, like a famous person's card
  return {...p,role:sp.role,attributes,tags,x,score:scoreForX(x),tier:4};
}
export function drawSnapshot(identity){
  const value=crypto.getRandomValues(new Uint32Array(1))[0]/4294967296;
  const fixed=SPECIAL_PEOPLE[identity.id]?.age;
  return snapshot(identity,fixed??Math.floor(value*(identity.maxAge+1)));
}
export function drawPerson(id: number): Person {return drawSnapshot(identityOf(id));}
export const personKey=p=>p.id+':'+p.age;
export function loadPerson(key: string): Person {
  const [id,age]=key.split(':').map(Number);
  const identity=identityOf(id);
  return snapshot(identity,clamp(age,0,identity.maxAge));
}

export function aptitudeInputs(identity){
  const index=BigInt(identity.id-1);
  const ranks=ATTRIBUTES.map(attribute=>rankAt(attribute,index));
  const means=[PHYSICAL_INNATE,COGNITIVE_INNATE].map(group=>
    group.reduce((sum,ability)=>sum+percentileOfRank(rankAt(ability,index)),0)/group.length,
  );
  const lifeYears=identity.life===null?null:identity.life/12;
  const adultMean=identity.birthPeriod===undefined?63:BIRTH_PERIODS[identity.birthPeriod].epoch[7];
  const physicalLife=lifeYears===null?0:lifeYears<15?-7:clamp((lifeYears-adultMean)*.62,-12,19);
  const longevityFloor=lifeYears===null?0:
    lifeYears>=120?92:lifeYears>=110?79:lifeYears>=100?60:lifeYears>=90?43:lifeYears>=80?23:0;
  return {
    ranks,longevityFloor,
    physical:percentileOfRank(ranks[0])+physicalLife+(means[0]-50)*.38,
    cognitive:percentileOfRank(ranks[1])+(means[1]-50)*.62,
  };
}
export function aptitudeFor(identity){
  const inputs=aptitudeInputs(identity);
  return {
    ranks:inputs.ranks,
    fitness:Math.max(inputs.longevityFloor,Math.min(98.8,attributePercentile(0,inputs.physical))),
    thinking:Math.min(98.8,attributePercentile(1,inputs.cognitive)),
  };
}
export function traitFloor(tags,traits,skills,physical,seedRank=TOTAL/2){
  let pct=0;
  for(const tag of tags){
    const {name}=ABILITIES[tag.i],innate=traits.has(name);
    if(!innate&&!skills.has(name))continue;
    const direct=physical&&['耐力','爆发力','身体协调'].includes(name);
    const floor=(direct?[0,76,90,97,99.2]:innate?[0,69,84,94,97.5]:[0,62,77,88,95])[tag.tier];
    const variation=(Math.min(98.8,Math.max(0,99.6-floor)))*percentileOfRank(seedRank)*.003;
    pct=Math.max(pct,floor+variation);
  }
  return pct;
}


export const PUBLIC_ROLE=/作者|学者|官员|说书|艺人|演员|歌手|音乐|记者|编辑|运动员|创作者|教师|研究|医者|商人|商贩|行商|掌柜|店主|书吏|抄写/;
export const LARGE_AUDIENCE=/作者|记者|艺人|演员|歌手|音乐|运动员|创作者|官员/;
export const WRITTEN_CULTURES=new Set(['korea','eastafrica','turkish','russian','british','iberian','italian','french','brazil','vietnam','thai','filipino','southasiaMuslim','chinaEarly','chinaImperial','chinaModern','japan','india','tamil','iran','persian','west','westAncient','mediterranean','egypt','nileLate','europe','north','spanish','swahili','indoModern','southeast']);
export function professionContext(identity,year,age,originalRole){
  if(identity.historical)return {role:originalRole,urban:false};
  const rng=randomFor(identity.id,0x5279d8ef);
  const farming=AGRARIAN.test(originalRole);
  const urbanChance=year>=2000?.59:year>=1950?.44:year>=1850?.28:year>=1500?.17:year>=0?.10:year>=-3000?.065:0;
  const urban=rng()<urbanChance*(farming?.34:1);
  if(age<216||!urban||rng()>.43)return {role:originalRole,urban};
  const choices=year>=2005?jobTable('教师*5/小店店主*5/商人*4/工程师*3/公务员*3/会计*2/程序员*2/医师*1.5/研究人员*1.5/设计师*1.5/律师*1/记者*1/编辑*1/网络创作者*.8/音乐人*.5/演员*.4/运动员*.4'):
    year>=1920?jobTable('教师*5/店主*5/商人*4/职员*4/工程师*2/会计*2/医师*1.5/律师*1/记者*1/编辑*1/音乐人*.5/演员*.4/运动员*.4'):
    year>=1500?jobTable('商贩*5/商人*3/掌柜*3/医者*1.5/书吏*1.5/说书人*.6/学者*.8/印刷工*.6'):
    year>=-3000&&WRITTEN_CULTURES.has(identity.profile)?jobTable('市集商贩*5/手艺人*5/书吏*1.2/医者*1/抄写员*.8/行商*2/学者*.5'):
    jobTable('交换货物的行商/手艺人/搬运工');
  return {role:weighted(choices,rng),urban};
}
export function fameExposure(year,age,{role,urban},rank,looks=50){
  const time=year>=2005?40:year>=1995?33:year>=1950?23+(year-1950)*.19:
    year>=1800?10+(year-1800)*.08:year>=1450?6+(year-1450)*.01:year>=0?2+(year/1450)*4:year>=-3500?1:0;
  const publicRole=PUBLIC_ROLE.test(role),largeAudience=LARGE_AUDIENCE.test(role);
  const isolated=!urban&&AGRARIAN.test(role);
  const career=age<72?-11:age<216?-6:Math.min(9,(age-216)/75);
  const reach=urban?9:isolated?-9:0;
  const imageReach=year>=1920&&/演员|歌手|创作者/.test(role)?(looks-50)*.11:0;
  const occupation=(largeAudience?19:publicRole?12:0)+imageReach;
  return {score:percentileOfRank(rank)*.72+time+career+reach+occupation,publicRole,largeAudience,isolated};
}
export function ordinaryFameRank(rank,year,age,exposure){
  const historicalSSR=HISTORICAL_FAME_ORDER.length-HISTORICAL_FAME_UR;
  const urbanCareer=exposure.publicRole||exposure.score>=92;
  if(age>=180&&!(year<1450&&exposure.isolated)){
    const penalty=year>=1995?(urbanCareer?1:4):year>=1800?(urbanCareer?2:12):(urbanCareer?3:35);
    const tail=rank*penalty;
    if(tail<=RARITIES[1].threshold){
      return tail+HISTORICAL_FAME_UR+(tail>RARITIES[4].threshold-HISTORICAL_FAME_UR?historicalSSR:0);
    }
  }
  return rankForPercentile(Math.min(98.95,attributePercentile(2,exposure.score)));
}

export function historicalSkillIndex(historical){
  const name=historical.title.includes('武术家')?'武术':HISTORICAL_SKILLS[historical.occupation];
  return ABILITY_INDEX.get(name);
}
export function legacyHistoricalAbilities({id,historical},age,year){
  if(id===CHIANG_ID)return historical.attributeTags;
  const i=historicalSkillIndex(historical),ability=i!==undefined?ABILITIES[i]:undefined;
  if(!ability||year<(ability.since??-Infinity)||year>=(ability.until??Infinity)||age<(ability.minAge??0)+72||historical.attributeTags.some(tag=>tag.i===i))return historical.attributeTags;
  const order=famousOrder(id),rank=signatureRank(id,order,2)+(order<10?10:order<200?100:order<900?1000:5000);
  return historical.attributeTags.concat({i,rank,tier:tierForRank(rank)}).sort((a,b)=>a.rank-b.rank);
}

export function historicalAgeBoundaries({id,historical,birthMonth,maxAge}: any): number[] {
  const profile=historicalProfile(id);
  if(profile){
    const [,changes,talents,wishes]=profile;
    const points=[...changes.map(change=>change[0]),...talents.map(tag=>tag[2]),...wishes.map(wish=>wish[0])];
    return [0,...new Set(points.filter(age=>age>0&&age<=maxAge)),maxAge+1].sort((a,b)=>a-b);
  }
  const _si=historicalSkillIndex(historical);const skill=_si!==undefined?ABILITIES[_si]:undefined;
  const biography=HISTORICAL_CASES[historical.qid];
  const milestones: number[]=[];
  if(skill)milestones.push(Math.max((skill.minAge??0)+72,(skill.since??0)*12-birthMonth),(skill.until??Infinity)*12-birthMonth);
  if(Array.isArray(biography?.body))milestones.push(biography.body[0]*12);
  if(biography?.looks!==undefined)milestones.push(16*12);
  return [0,...new Set(milestones.filter(age=>age>0&&age<=maxAge).sort((a,b)=>a-b)),maxAge+1];
}

export function historicalCardTarget(id,merit){
  if(id===CHIANG_ID)return SCORE_A*SCORE_Q**6.2;
  if(id===BUFFETT_ID)return SCORE_A*SCORE_Q**6.9;
  if(id===88284372141||id===87801627524)return SCORE_A*SCORE_Q**6.2; // Adolf Hitler and Joseph Stalin, card score only.
  const count=HISTORICAL_FAME_ORDER.length,order=HISTORICAL_FAME_INDEX.get(id)??count;
  const [lo,hi]=[[0,0],[104,118],[121,138],[141,158],[161,174]][merit];
  const score=Math.min(hi,lo+(hi-lo)*(1-Math.log(order+1)/Math.log(count))+randomFor(id,0x5c0e)()*3);
  return SCORE_A*SCORE_Q**((score-100)/10);
}
export function historicalAttributes(identity,age){
  const profile=historicalProfile(identity.id);
  if(profile){
    const [base,changes,,,basis,source]=profile;
    const scores=base.slice();
    for(const [fromAge,axis,score] of changes){
      if(fromAge>age)break;
      if(axis!==0)scores[axis]=score;
    }
    const list: any=ATTRIBUTES.map(({name},i)=>{
      if(i===3){
        // Historically curated profiles share the original fame rankings.
        const rank=(identity.id===CHIANG_ID?rankForScore(169):historicalFame.get(identity.id)) ?? 1;
        return {name,rank,scoreRank:rank,score:scoreForRank(rank),tier:tierForRank(rank),
          basis:HISTORICAL_ATTRIBUTE_BASIS[i],source:null};
      }
      const rank=rankForScore(scores[i]);
      return {name,rank,scoreRank:rank,score:scores[i],tier:tierForRank(rank),basis,source};
    });
    list.targetX=historicalCardTarget(identity.id,famousMerit(identity.id));
    return list;
  }
  if(identity.id===CHIANG_ID){
    const values=[87,126,42,169,65,91];
    const notes=['参考军事训练与较长寿命，未设定为顶尖体能。','参考军政组织与权力协调能力，同时考虑重大决策的局限。','游戏估值：长期政治与战争压力，无法直接测量个人幸福。','参考其在二十世纪中国近现代史中的广泛知名度。','游戏估值，依据历史照片。','游戏估值：较长寿命与政治际遇，亦经历重大挫折。'];
    const list: any=ATTRIBUTES.map(({name},i)=>{const rank=rankForScore(values[i]);return {name,rank,scoreRank:rank,score:values[i],tier:tierForRank(rank),basis:notes[i],source:null};});
    list.targetX=SCORE_A*SCORE_Q**6.2;
    return list;
  }
  const {id,historical:{qid,occupation,categoryIndex,looksEstimate,happyEstimate},life,birth,birthMonth}=identity;
  const year=Math.floor((birthMonth+age)/12);
  const tags=legacyHistoricalAbilities(identity,age,year);
  const referenceAge=Math.min(30*12,identity.maxAge);
  const bodyTags=legacyHistoricalAbilities(identity,referenceAge,Math.floor((birthMonth+referenceAge)/12));
  const custom=HISTORICAL_CASES[qid]??{};
  const years=life===null?null:life/12;
  const sports=SPORTS_OCCUPATIONS.has(occupation);
  const active=sports||categoryIndex===3||['ASTRONAUT','EXPLORER','PILOT'].includes(occupation);
  const baselineBody=years===null?56:clamp(57+(years-60)*.49,42,96);
  // Commanders before the modern era rode and fought with their troops; the famous fighters among them were exceptional.
  const generalBody=categoryIndex!==3?0:FAMOUS_WARRIORS.has(identity.name)?128+randomFor(id,0x6b0d)()*12:birth<1800?100+randomFor(id,0x6b0d)()*14:84+randomFor(id,0x6b0d)()*10;
  const sportsBody=!sports?0:/RACING/.test(occupation)?96+randomFor(id,0x5b1d)()*8:(famousMerit(id)>=3?128:114)+randomFor(id,0x5b1d)()*12; // champions are among the fittest people who ever lived
  const trainedBody=Math.max(baselineBody,sports?sportsBody:active?76:0,generalBody,traitFloor(bodyTags,PHYSICAL_TRAITS,PHYSICAL_SKILLS,true));
  const body=typeof custom.body==='number'?custom.body:trainedBody;
  const merit=famousMerit(id),mindFloor=merit>=4?HISTORICAL_MIND[categoryIndex]:merit===3?HISTORICAL_MIND[categoryIndex]-8:merit===2?Math.min(HISTORICAL_MIND[categoryIndex]-18,70):56;
  const mind=Math.max(mindFloor,RESEARCH_OCCUPATIONS.has(occupation)?(merit>=3?101:84):0,
    ['CHESS PLAYER','INVENTOR','ENGINEER','PHILOSOPHER'].includes(occupation)?103:0,
    ['ARCHITECT','COMPOSER','WRITER','HISTORIAN','LAWYER','DIPLOMAT'].includes(occupation)?87:0,
    traitFloor(tags,COGNITIVE_TRAITS,COGNITIVE_SKILLS,false));
  const contemporaryLife=birth>=1900?69:birth>=1750?62:55;
  const luck=years===null?50:clamp(50+(years-contemporaryLife)*.52,22,90);
  // Looks and happiness come from recorded descriptions where they exist; otherwise from the life itself plus individual variation.
  const jitter=(salt,span)=>(randomFor(id,salt)()-.5)*span;
  const happy=happyEstimate??clamp(50+(years===null?0:(years-contemporaryLife)*.25)-(years!==null&&years<35?10:0)+jitter(0x4a17,24),15,85);
  const looks=looksEstimate??clamp(52+jitter(0x10c5,28)+(birth>=1900&&['ACTOR','SINGER','DANCER'].includes(occupation)?16:0),25,88);
  const scores=[body,custom.mind??mind,happy,0,age>=16*12?(custom.looks??looks):clamp(looks,30,70),Math.min(custom.luck??luck,luckCap(life))];
  const raw=scores.map((score,i)=>i===3?(historicalFame.get(id) ?? 1):rankForScore(Math.floor(score)));
  // Intellect and physique cannot sit far below the talents that depend on them.
  for(const [slot,set,material] of [[1,MIND_TALENTS,tags],[0,BODY_TALENTS,bodyTags]]){
    const ranks=material.filter(tag=>set.has(tag.i)&&tag.tier===4).map(tag=>tag.rank).sort((a,b)=>a-b);
    if(ranks.length>=2)raw[slot]=Math.min(raw[slot],ranks[1]*30);
    else if(ranks.length===1)raw[slot]=Math.min(raw[slot],ranks[0]*400);
  }
  const target=historicalCardTarget(id,merit);
  // The rarity is set by merit alone; the numbers shown are the person's own estimates, unscaled.
  const list: any=ATTRIBUTES.map(({name},i)=>{
    // Shown values are the historical estimates; the card score uses the pulled-up ranks so every famous card stays UR.
    // when the card is pulled down, what is shown comes down with it: no more brilliant numbers on a modest card
    const rank=raw[i],scoreRank=rank;
    const note=(i===4&&age<16*12)||(i===0&&Array.isArray(custom.body))?null:custom.why?.[i];
    return {name,rank,scoreRank,score:scoreForRank(rank),tier:tierForRank(rank),
      basis:note??HISTORICAL_ATTRIBUTE_BASIS[i],source:note?custom.source:null};
  });
  list.targetX=target;
  return list;
}
// Luck has to fit the whole life: above 50 nobody dies before 3, above 90 everyone passes 10, above 99 everyone passes 20.
export const luckCap=life=>life===null||life===undefined?Infinity:life<36?50:life<120?90:life<240?99:Infinity;
export const cappedLuck=(id,pct,cap)=>pct<=cap?pct:cap-randomFor(id,0x1ac7)()*cap*.3;
export function attributesFor(identity,age,year,career,tags,aptitude){
  if(identity.historical)return historicalAttributes(identity,age);
  const {ranks,fitness,thinking}=aptitude;
  // Base the physique bonuses on the person's birth era, independent of the drawn age.
  const index=BigInt(identity.id-1),bodyTags: Array<{i: number; tier: number}>=[];
  for(const i of PHYSICAL_ABILITY_INDICES){
    const {minAge,since,until}=ABILITIES[i];
    if(minAge&&(identity.birth<(since??-Infinity)||identity.birth>=(until??Infinity)))continue;
    const rank=rankAt(ABILITIES[i],index);
    if(rank<=RARITIES[1].threshold)bodyTags.push({i,tier:tierForRank(rank)});
  }
  const baseBodyPct=Math.max(fitness,traitFloor(bodyTags,PHYSICAL_TRAITS,PHYSICAL_SKILLS,true,ranks[0]));
  const bodyPct=Math.max(fitness,traitFloor(tags,PHYSICAL_TRAITS,PHYSICAL_SKILLS,true,ranks[0]));
  const mindPct=Math.max(thinking,traitFloor(tags,COGNITIVE_TRAITS,COGNITIVE_SKILLS,false,ranks[1]));
  const ageYears=age/12;
  const relativeLife=identity.life/12-BIRTH_PERIODS[identity.birthPeriod].epoch[7];
  const cap=luckCap(identity.life);
  const luckPct=cappedLuck(identity.id,clamp(percentileOfRank(ranks[5])+clamp(relativeLife*.17,-9,9),0,98.8),cap);
  const looksPct=clamp(percentileOfRank(ranks[4])+(bodyPct-50)*.075-clamp((ageYears-66)*.19,0,7),0,98.8);
  const happyBase=percentileOfRank(ranks[2]);
  const happyPct=clamp(happyBase+(bodyPct-50)*.13+(luckPct-50)*.10,0,98.8);
  const fame=ordinaryFameRank(ranks[3],year,age,fameExposure(year,age,career,ranks[3],looksPct));
  // A percentile clamped to zero would put everyone on the very last rank; spread them over the bottom 1% instead.
  const spread=(rank,axis)=>rank<TOTAL?rank:TOTAL-Math.floor(randomFor(identity.id,0x5b10+axis)()*(RARITIES[1].threshold-1));
  const preserveRare=(axis,pct)=>ranks[axis]<=RARITIES[1].threshold?ranks[axis]:rankForPercentile(pct);
  const linked=[
    Math.min(ranks[0]<=RARITIES[1].threshold?ranks[0]:TOTAL,rankForPercentile(baseBodyPct)),
    Math.min(ranks[1]<=RARITIES[1].threshold?ranks[1]:TOTAL,rankForPercentile(mindPct)),
    preserveRare(2,happyPct),fame,preserveRare(4,looksPct),cap<=99?rankForPercentile(luckPct):preserveRare(5,luckPct),
  ].map(spread);
  return ATTRIBUTES.map(({name},i)=>{
    const rank=linked[i];
    return {name,rank,score:scoreForRank(rank),tier:tierForRank(rank)};
  });
}
export function trainingAdjustment(ability,aptitude){
  const score=PHYSICAL_SKILLS.has(ability.name)?aptitude.fitness:
    COGNITIVE_SKILLS.has(ability.name)?aptitude.thinking:50;
  return Math.round((50-score)*.46);
}

export const HISTORICAL_TIERS: Array<Array<[number, { identity: Identity; start: number; span: number; score: number }]>> = Array.from({length:RARITIES.length},()=>[]);
for(const [id] of HISTORICAL_ROWS){
  const identity=identityOf(id),ages=historicalAgeBoundaries(identity);
  for(let i=1;i<ages.length;i++){
    const start=ages[i-1],span=ages[i]-start;
    const {tier,score}=snapshot(identity,start);
    HISTORICAL_TIERS[tier].push([span/(identity.maxAge+1),{identity,start,span,score}]);
  }
}

export const HISTORICAL_TIER_MASS=HISTORICAL_TIERS.map(pool=>pool.reduce((sum,[weight])=>sum+weight,0));
export function historicalStage(identity,age){
  let start=0;
  for(const boundary of historicalAgeBoundaries(identity))if(boundary<=age)start=boundary;
  return identity.id+':'+start;
}

export const FAMOUS_UR_SHARE=(()=>{const famous=new Set(HISTORICAL_TIERS[4].map(([,e])=>e.identity.id)).size,ordinary=GIFT_BLOCKS.filter(([t])=>t===4).reduce((s,b)=>s+b[2],0);return famous/(famous+ordinary);})();

export const ORDINARY_POPULATION=TOTAL-HISTORICAL_FAME_ORDER.length;
export const HISTORICAL_LIFETIMES=HISTORICAL_ROWS.flatMap(row=>row[7]===null?[]:[Math.max(1,row[7]-row[4])]);
export const HISTORICAL_SCORE_HISTOGRAM: number[] = [];
for(const [weight,{score}] of HISTORICAL_TIERS.flat()){
  HISTORICAL_SCORE_HISTOGRAM[score]=(HISTORICAL_SCORE_HISTOGRAM[score]??0)+weight;
}

export function scorePlacement(score){
  let above=0,below=0,tied=0;
  const length=Math.max(SCORE_HISTOGRAM.length,HISTORICAL_SCORE_HISTOGRAM.length);
  for(let i=0;i<length;i++){
    const people=(SCORE_HISTOGRAM[i]??0)*ORDINARY_POPULATION+(HISTORICAL_SCORE_HISTOGRAM[i]??0);
    if(i>score)above+=people;
    else if(i<score)below+=people;
    else tied=people;
  }
  return {above,below,tied,total:TOTAL};
}

export function lifespanPlacement(months){
  const longer=lifespanSurvival(months);
  const asLong=lifespanSurvival(months-1);
  let above=longer*ORDINARY_POPULATION;
  let below=(1-asLong)*ORDINARY_POPULATION;
  let tied=(asLong-longer)*ORDINARY_POPULATION;
  for(const life of HISTORICAL_LIFETIMES){
    if(life>months)above++;
    else if(life<months)below++;
    else tied++;
  }
  return {above,below:TOTAL-above-tied,tied,total:TOTAL};
}

export function formatAge(months){
  if(months<12)return `<strong>${months}</strong>个月`;
  const years=Math.floor(months/12),rest=months%12;
  return `<strong>${years}</strong>岁${rest?rest+'个月':''}`;
}
export function formatRemaining(months){
  if(months<12)return `<strong>${months}</strong>个月`;
  return `<strong>${Math.floor(months/12)}</strong>年${months%12?months%12+'个月':''}`;
}
export const safe=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export function birthplaceMarkup(p: Person): string {
  return `<bdi>出生于${safe(p.nation || p.place)}</bdi>`;
}
export function birthLabel(p){
  const hist=p.historical;
  if(!hist)return calendar(p.birth);
  return calendar(p.birth)+(hist.birthDetail?hist.birthDetail+'月'+(hist.birthDay?hist.birthDay+'日':''):'');
}
export const badge=tier=>tier?`<span class="rarity ${RARITIES[tier].key}">${RARITIES[tier].key}</span>`:'';
export function cardGrade({tier,score},key=''){
  const grade=RARITIES[tier].key;
  return `<button type="button" class="rarity card-grade ${grade}" data-score-rank="${key}" aria-label="${grade} ${score}，查看卡片排名">${grade}<strong>${score}</strong></button>`;
}
export const serial=p=>`<span class="serial">NO. ${String(p.id).padStart(11,'0')}</span>`;

export function validKey(key: unknown): key is string {
  if (typeof key !== 'string' || !/^\d{1,12}:\d{1,4}$/.test(key)) return false;
  const [id, age] = key.split(':').map(Number);
  return supportedPersonId(id) && age < 122 * 12 && !retiredHistoricalIds.has(id);
}

export function nameOf(p: Person, nameOverrides?: Record<string, string>): string {
  const LANG = getLang();
  if ((LANG === 'zh' || LANG === 'zh-Hant') && p.profile === 'japan' && !p.historical && p.name !== nameOverrides?.[personKey(p)]) {
    const [given, family] = p.name.split('·');
    if (family) return family + given;
  }
  return !LANG.startsWith('zh') && p.historical ? historicalById.get(p.id)?.[16] ?? p.name : p.name;
}
