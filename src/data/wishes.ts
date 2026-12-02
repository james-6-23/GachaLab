import type { WishEntry } from '@/types/game';
import { CHIANG_ID, pick, randomFor, tokens } from '@/core/rng';
import { historicalById } from '@/data/historical/rows';
import {
  DAVID_RICARDO_ID,
  EAST_ASIAN_EXAM_COUNTRIES,
  ELECTED_OFFICE_COUNTRIES,
  HISTORICAL_WISH_FIXES,
  HISTORICAL_WISH_REPLACEMENTS,
  ZHANG_QIAN_ID,
  historicalProfile,
} from '@/data/historical/editorial';
import { AGRARIAN_WORK } from '@/data/world';
import { PROFILES } from '@/data/names';

export function correctedHistoricalWish(id,historical,age,year,wish){
  const personal=HISTORICAL_WISH_FIXES[id]?.findLast(([fromAge])=>age>=fromAge);
  if(personal)return {text:personal[1],kind:'famous',id:0};
  if(!wish)return wish;

  const {occupation,country,categoryIndex}=historical;
  const text=wish.text;
  const rawTitle=historicalById.get(id)?.[3]??historical.title;
  const rulerWithElection=categoryIndex===2&&/(总统|首相|总理)/.test(rawTitle)&&
    (ELECTED_OFFICE_COUNTRIES.has(country)||country==='FR'&&year>=1870||country==='DE'&&year>=1949);
  const mathematician=occupation==='MATHEMATICIAN'||/数学家/.test(rawTitle);
  const officeExam=categoryIndex===4&&(!EAST_ASIAN_EXAM_COUNTRIES.has(country)&&year<1800||country==='CN'&&year<605);

  let correction;
  if(occupation==='ASTRONAUT'&&age>=14*12)correction=age<18*12?'training':'flight';
  else if(occupation==='ECONOMIST'&&categoryIndex===6&&id!==DAVID_RICARDO_ID&&/小买卖|橱窗|生意|起步的钱|合伙人|大买卖|公司|账面|产业/.test(text)){
    correction=age<18*12?'economyYouth':age<55*12?'economy':'economyElder';
  }else if(rulerWithElection&&text==='希望儿孙们别为了这把椅子反目')correction='elected';
  else if(year<1200&&text==='想把家里的钟拆开看看')correction='clock';
  else if(year<1400&&text==='希望能有一间自己的小实验室'&&(mathematician||occupation==='LINGUIST'||occupation==='PHILOSOPHER'))correction='earlyStudy';
  else if(year<1450&&text==='希望研究的钱能批下来')correction='earlySupport';
  else if(text==='希望明天观测是个晴天'){
    if(mathematician||occupation==='COMPUTER SCIENTIST'||occupation==='LINGUIST')correction='computation';
    else if(occupation==='CHEMIST')correction='laboratory';
  }else if(year<1200&&mathematician&&text==='希望这个实验能成功')correction='proof';
  else if(year<1500&&text==='希望这次稿子别被退回来')correction='manuscript';
  else if(year<500&&text==='希望第一本书能出版')correction='scholarship';
  else if(officeExam&&text==='希望这次考试能中')correction='official';
  else if(officeExam&&text==='希望能考个好名次让家里高兴')correction='childhoodReading';
  else if(occupation==='DANCER'&&/练琴|嗓子|没写完的曲子|写出一首/.test(text))correction=age>=55*12?'danceLate':'dance';
  else if(occupation==='SCULPTOR'&&text==='希望能画出心里那种颜色')correction='marble';
  else if(id===ZHANG_QIAN_ID&&text==='想知道海的那边是什么')correction='overland';
  return correction?{text:HISTORICAL_WISH_REPLACEMENTS[correction][0],kind:'famous',id:0}:wish;
}

// The complete list of historical talents, keyed by card identity.

export const WISH_GROUPS = new Map<string, WishEntry[]>();
export const WISH_CATALOG = new Map<string, WishEntry>();
export function catalogWish(text,kind){
  let item=WISH_CATALOG.get(text);
  if(!item){
    const goal=text.replace(/^(?:希望自己能|但愿能|希望能|盼着|只想|就想|愿能|希望|想)/,'');
    item={text,kind,goal,id:WISH_CATALOG.size+1};
    WISH_CATALOG.set(text,item);
  }
  return item;
}
export const WISH_CALLS: Array<[string, string[]]> = [];
export function wishLines(group,kind,pattern,...options){
  WISH_CALLS.push([pattern,options]);
  let entries=[pattern];
  for(const choices of options){
    entries=entries.flatMap(line=>tokens(choices).map(choice=>line.replace('{}',choice)));
  }
  let pool=WISH_GROUPS.get(group);
  if(!pool){pool=[];WISH_GROUPS.set(group,pool);}
  for(const text of new Set(entries)){
    const item=catalogWish(text,kind);
    if(!pool.includes(item))pool.push(item);
  }
}
const illness='咳嗽/发烧/腿疼/头疼/腹痛/胸闷/牙疼/伤口发炎/夜里喘不上气的毛病/头晕/背痛/手腕疼/耳朵嗡嗡响的毛病/眼睛干疼/吃不下东西的毛病/动不动就累的毛病';
const recovery='走到门口晒会儿太阳/睡一个安稳觉/不扶墙也能站起来/像以前那样散步/一口气走完门前那条路/吃得下一顿完整的饭/不用家人整夜守着/自己洗衣吃饭/和家里人出趟门/做一会儿手上的活/把落下的事情一点点补上/去看看惦记的人/有力气帮家里做点事/再出去吹一会儿风/笑的时候不觉得疼/起床后有力气打理自己';
wishLines('health','heal','希望身上的{}早点过去，能{}',illness,recovery);
wishLines('health','heal','希望{}别再耽误我{}',illness,'一觉睡到天亮/出门见家人/好好吃饭/慢慢走远一点/做完手里的活/给家人帮忙/想事情/说话');
wishLines('health','heal','但愿哪天醒来，{}已经轻一些，我就能{}',illness,'出门活动一会儿/和人好好说话/把吃不完的饭吃完/少麻烦家里人/再试着做一点事/去门外坐坐');
wishLines('care','care','希望{}的时候，{}也够看一次病','突然发病/伤口没好/夜里烧得厉害/病了好几天/旧病又犯/疼得站不稳/总是咳嗽/身体实在撑不住/卧床起不来/眼睛越来越看不清','手头留下的钱/这几天挣到的钱/家里攒下的钱/平时省下的那点钱/攒了很久的积蓄/亲友凑出来的钱/我自己想办法挣的钱/还没花完的工钱');
wishLines('care','care','想给{}找个能放心的医生，{}','自己/母亲/父亲/孩子/家里老人/爱人/一直照顾我的人/身体不好的亲人','最好走得过去/付得起诊费就好/想把病根一次问清楚/希望开得起药/最好这次能治好/不用来回折腾家里人/能早一点看上就好/想去一趟就知道该怎么办');
wishLines('healChild','heal','希望{}赶紧好，好让我{}','咳嗽/发烧/肚子疼/腿疼/牙疼/耳朵疼/头晕/手上的伤/胸口闷/喉咙疼','能跑着出门/可以好好睡觉/再和朋友玩/能吃完一整碗饭/跟家人出去走走/不用一直躺着/不用天天吃苦东西/能坐到门口晒太阳/自己走到喜欢的地方/还能做手上的小东西/可以笑大声一点/能在外面待久一点');
const family='母亲/父亲/父母/爱人/家里老人/几个孩子/一路陪我的人/最小的孩子/从小照顾我的人/在外的亲人';
const together='吃许多顿家常饭/再一起走走旧路/一起看很多次日落/把家里那件事做完/在想见的时候就见得到/不慌不忙地说几句话/记得从前讲过的话/过完几个安安稳稳的年头/有机会结伴去看想看的地方/把各自的烦心事慢慢讲完/再过一些寻常日子/一起坐着等天亮/等到一家人都聚齐/在同一个屋檐下醒来/听彼此讲年轻时的事/看着下一代慢慢长大';
wishLines('cherish','stayTogether','想和{}再{}',family,together);
wishLines('cherish','familyLives','希望{}一直平安，至少能{}',family,together);
wishLines('cherish','familyLives','愿{}都活得比我久，还能{}','父母/我养大的孩子/一直帮衬我的人/从小一起长大的人/家里的后辈/爱人/走远了的亲人/家里的姐妹/家里的兄弟',together);
wishLines('cherish','longLife','希望自己能多活许多年，亲眼等到{}','孩子们能照顾好自己/家里人重新团聚/在外的人都回到家/最小的孩子成家/亲人熬过眼前的难关/我们有一处安稳的家/从前的荒地重新有收成/老朋友回来见我/家里的小孩长大/失散的人被找回来/我亲手留下的东西被人用上/晚辈能过得比我轻松/有人把我的手艺接过去/手里没做完的事有结果/我们还可以一起过个好年/孩子不用再担心温饱/最要紧的人回到身边/我惦记的事都了结');
wishLines('cherish','longLife','希望能一直活下去，{}也一直{}','爱人/家里人/我牵挂的人/我的孩子/父母/那些陪我长大的人','健健康康/和我在一起/有时间来看看我/能吃得下睡得着/过得顺心/住得离我近一点/还愿意听我说话/有事愿意告诉我');
wishLines('childCherish','familyLives','希望{}永远在我身边，还能陪我{}','妈妈/爸爸/爷爷奶奶/家里人/我的好朋友/家里最疼我的人','玩一会儿/走到河边看看/听很久的故事/看星星/吃家里做的饭/认那些我还不会认的东西/过生日/看我长大/在路上说说话/坐在门口看天/在外面再待一会儿/做一个小玩意');
const foods='热饭/粥/烤熟的食物/能填饱肚子的东西/一顿扎实的饭/能带走的干粮/可以留到明天的食物/家里人做的饭/干净的水和热乎的吃食/不用分成小口的食物';
const days='天气变冷之前/太阳下山之前/饿得没力气之前/家人都回到住处的时候/开始下一天的活以前/走下一段路之前/晚上睡觉以前/明天醒来以前/天刚亮的时候/大家还聚在一起的时候';
wishLines('food','food','希望{}，家里每个人都能吃上{}',days,foods);
wishLines('food','food','想留一点{}，好让{}也能吃饱','食物/能保存的东西/干粮/家里剩下的粮/今天多出来的吃食/自己舍不得吃的那份','家里老人/小孩子/生病的人/一起干活的人/走远了才回来的人/照顾我的人/赶了一天路的人/忙得顾不上吃饭的人/最小的孩子/睡醒以后才吃东西的人');
wishLines('forage','shelter','希望在{}之前，能找到{}','天气越来越冷/雨下大/河水涨高/天彻底黑了/队伍继续往前走/大风刮起来/家里人没力气走/手里的食物吃完/积雪盖住地面/下一次出发','挡风的地方/干燥的落脚处/一处能生火的地方/能休息一晚的住处/离干净水源近的营地/可以和家人待在一起的地方/不会积水的一块地/有遮蔽的山坡/熟悉的归路/一起走失的人/还能采到食物的地方/有树荫可以休息的地方');
wishLines('forage','seeFuture','想去看看{}，回来以后把见到的东西讲给{}听','水流的源头/那座高山的另一边/队伍很少去的山谷/天边那片树林/候鸟离开的方向/看得见却从没走到的地方/脚印消失的地方/水位退下去后的河湾/从前落脚的那块地/前人说过的石壁','孩子/母亲/父亲/家里人/和我一起长大的人/同伴/后辈/一直守在住处的人/在路上相互照应的人/留在营地的人');
const fieldWork='播种/收割/修好水渠/整理粮仓/把种子留过冬/给地里除草/把地里干了的地方浇透/照顾好家里的牲口/把干粮装好/把来年的土地分配好/在田边留下种子/在旧地里重新种出东西';
wishLines('farm','food','希望{}赶得上，到了{}家里还有粮','雨季/需要的那场雨/轮到我们用水的时候/暖起来的时候/种子发芽的日子/从外面换粮的人/收成最要紧的日子/家里人回来帮忙的时候/好天气/地里退水的时候','冬天/下一次播种前/最难熬的一个月/来年开春/一家人团圆那天/孩子最能吃的时候/搬回旧住处的那天/大家最忙的时候');
wishLines('farm','food','想在{}之前做完{}，今年能多留一份吃的','天变冷/雨停/地里的水退完/太阳落山/家里老人累倒/换粮的人走远/一家人决定搬走/孩子都回到家/借来的东西得还/来年开春',fieldWork);
const earning='把欠下的钱还上/修好一家人的住处/让孩子学门手艺/帮家里人把病看好/让父母过得轻松一点/把生活里的旧东西换一换/攒一点真正能留住的积蓄/从欠账的日子里缓过来/给自己留几天休息时间/买下做活需要的东西/把远方的亲人接过来/给家人买一顿好饭/以后能选自己想做的活/家里遇上急事时有钱应付/让家人不再为小钱争吵/去一趟很想去的地方';
const income='多接几份活/把这几天的活做仔细/换个更有盼头的营生/把做出来的东西卖出去/省下平日零碎的开销/趁自己还有力气多干些活/学会一门能养活自己的手艺/去更容易找到活的地方/把能做的事情一样样做完/等来一个靠谱的买家/用积蓄把活做得更好一点/攒下一笔大钱/把这些年学会的本事用上/做点能留下收入的事';
wishLines('money','money','想{}，这样就能{}',income,earning);
wishLines('money','money','希望手头宽裕一点。要真攒到了钱，第一件事是{}','把欠账结清/给家里人买吃的/补好房顶/把家里最破的一件东西换掉/让亲人去看病/买齐做活用的东西/让孩子安心学点东西/去见一个惦记很久的人/攒起来等急用/请家里人吃顿饭/换个暖和一点的住处/把手上的活做成一门营生');
wishLines('work','skill','想把{}练得更熟，做到{}','修东西/把东西做齐整/认路/记账/安排一天的活/手上最难的一步/照看家人/保存吃的/讲清楚一件事/家里一直传下来的手艺/自己靠来吃饭的那门本事/分辨好坏/和别人一起做活/把剩下的材料利用起来/把容易出错的一道工序做好','别人来问时说得明白/手上做起来省一点力气/赶时间也能做好/少一点白费工夫/自己能把整件事做完/也能教会小孩子/下次遇到麻烦时有个办法/能给家里帮更多的忙/不把事情留给后来的人/遇上急事也不慌/自己做出来能放心用/在换个地方生活时也能用得上');
wishLines('strength','strength','想靠自己的力气{}，以后{}','把家里的重活做完/走完那条远路/把担子挑回家/从水里把东西捞上来/扛起从前拿不动的东西/完成一天完整的活/帮同伴把东西搬到地方/把一整件事撑过去/攒够路上用的吃食/把需要帮忙的人扶起来','就能少麻烦别人/也能带家里人一起去/就有底气去更远的地方/能自己养活自己/能去帮一个需要我的人/遇到难事时不用先退一步/不再总让家里人替我担心/还能有精力多做一点事/可以参加以前只能看着的活动');
const places='小时候住过的地方/家人离开的那个路口/以前一起干活的地方/第一次离家时走过的路/家里老人常提起的地方/很多年没回去的老家/以前能碰到老朋友的地方/从前一家人吃饭的地方/我最熟悉的那段路/那些人曾经聚在一起的地方/离开时说过还会回去的地方/离家最近的河湾/自己第一次能走到的远处';
const reunions='再见一见还在那里的人/坐下来看看周围变成什么样了/把没说完的话说完/问清从前一直没问的事/找找自己还认得的东西/把曾经借过的东西还回去/把孩子也带过去看看/给很久不见的人带点吃的/和留下来的人聊聊天/听听当年留下的人的消息/再走一遍从前的路/把这几年发生的事讲给熟人听';
wishLines('memory','returnHome','想回{}，{}',places,reunions);
wishLines('memory','returnHome','希望还有机会回一趟{}，这次能{}',places,reunions);
wishLines('travel','seeFuture','想去{}，{}','河的另一头/远处的山脚/从来没走过的路/亲人搬去的地方/能看到开阔天空的地方/家附近最高的地方/旧路尽头的地方/走出去才能看见的田野/以前只听说过的聚落/从来没靠近过的树林','最好能带上一个认识的人/希望走累了还能继续往前/想亲眼看看那里的人怎么过日子/回来以后能讲点新鲜的事/有机会就在那里住几天/想弄清那边是不是真的和这里不一样/想带上家里从没出过远门的人/到那儿先坐一会儿再说/想找到点可以带回家的东西/我想自己选什么时候回来');
const learning='认字/算账/写清楚想说的话/把别人的话记牢/把学到的东西讲明白/做一件以前不会做的事/读懂手头的书/记下自己的经历/说一门外地话/看懂那些看不懂的记号/把漏掉的功课赶上/把一件难事拆开慢慢弄清楚/把见过的地方画出来/学会问清楚不明白的事/把教我的人说过的话记住';
wishLines('learn','learn','想学会{}，以后就能{}',learning,'独自把事情办好/教给想学的人/去陌生的地方少一些害怕/帮家里把事情弄清楚/给后来的人留下些什么/换一个能学更多本事的营生/听懂外地来的人在说什么/不再每回都请别人代劳/做成一直没做成的事/跟懂行的人请教难题/让一个家人少操一点心/明白从前总想不通的事/用在自己以后要做的事情上/告诉别人我是怎么学会的');
wishLines('learn','recognition','希望有人看见我在{}上的本事，至少让我{}','手艺/算账/把人带到地方/做出有用的东西/把复杂的话讲清楚/教别人做事/处理眼前的难题/记住各种细节/照顾人/分辨东西的好坏/领着人干活/把手头的小活做完整','试着做一次最难的那一步/带一次真正要紧的活/用这门本事养活自己/帮上我想帮的人/把自己做过的事说给别人听/留下自己的名字/得一次和别人同样的机会/让家里人知道我在忙什么/用它做好一件值得记住的事');
wishLines('quiet','quiet','想在{}以后，过上{}的日子','手上的事都做完/忙完眼前这一阵/家里人能自立/搬回熟悉的地方/在外的家人都回来/那件大家都在争的事过去/身体能休息一阵/家里欠的东西都还清/把本事教给下一个人/不用再每天赶着出门/处理掉一堆没做完的事/有了自己的小住处','没人盯着我的/不需要被人认识的/能早早回家的/能睡个安稳觉的/每天都有一点自己的时间的/跟熟人散散步的/关起门就能好好吃饭的/醒来先发一会儿呆的/不用经常离家的/偶尔有人上门说话的/只操心一家人的/不必争强好胜的');
wishLines('child','growUp','想快点长大，好{}，也能{}','自己决定去哪里/和大人一样把东西带回家/一个人走一段熟悉的路/有力气照顾家里人/看懂大人的事/自己挑一天做什么/把喜欢的东西做出来/知道那些地方在哪儿/和认识的人一起出远门/学会家里大人会做的事/听懂大人经常说的话/不用什么事都请大人帮忙','把学会的事情教给朋友/看看家外面的地方/帮上一点忙/给家里人做个东西/少让大人担心/说清楚我想要什么/和家里人换着做活/照顾年纪更小的孩子/把今天没做完的事做完/跑到平时去不了的地方');
wishLines('child','play','想和{}一起{}，最好不用马上回家','好朋友/家里年纪差不多的人/那个总在门外等我的人/邻居家的孩子/愿意听我说话的朋友/家里大一点的孩子/很久没一起出去的人/前两天新认识的孩子','找一些没见过的小东西/在屋外玩到累/比一比谁走得更远/试着做个能玩的东西/看一会儿天上的云/看看水边有什么/把我知道的路走一遍/爬到能望远的地方/听完一个长故事/把昨天的游戏接着玩/想个新玩法/学会一件有意思的小事');
wishLines('modern','skill','想把{}学明白，再试着{}','用工具把东西修好/把照片拍清楚/写一封合适的信/把账算得清清楚楚/自己做点小发明/把计划画在纸上/说另一门语言/弄懂一台常用的机器/记住来回的路线/把自己会的手艺教给别人/把一天的时间用得好一点/把一次谈话讲明白/把零散的东西整理成册/把该考的那门试准备好','做一件能真的用上的东西/给孩子当一次帮手/去试试一直想做的工作/把成果送给一直帮我的人/在家里腾出一点时间/带家人去看点不同的东西/帮朋友把麻烦解开/让家里人用得方便些/换个地方也能继续学/给自己找一个能长久做下去的活/做点曾经觉得太难的事/把原来没做好的东西重做一遍/给家人留下一份记录/照顾自己的生活');
wishLines('modern','seeFuture','想亲眼看到{}，那时候我想{}','孩子拿到第一份工钱/全家拍成一张合照/在外的人回到同一张饭桌/最早的那位朋友来做客/家里的小孩能自己做主/攒的钱终于够用/终于住进一直想要的家/自己做的小东西被人用上/从前见过的路变得好走/孩子能上自己想去的学校/家里的债全部还掉/家人不用挤在一处住','请家里人吃顿好饭/把这事告诉老朋友/好好休息一天/给自己放个假/把这些年的事记录下来/回老家看看/把曾经想说的话说出来/带上家里人去一次远一点的地方/告诉孩子我也等了很久/把这一天过得普通一点/留一件能记住它的东西');
wishLines('elder','seeFuture','趁还有力气，想{}，再{}','把旧住处认一遍/见见多年没见的朋友/回一趟小时候的地方/把手上没收尾的东西做好/给家人说说从前的事/告诉孩子东西都放在哪里/给爱人认真做一次饭/教会一个愿意接过这门手艺的人/把家里的事理清楚/独自走完一段熟悉的路/把没说过的事讲出来/试着做一件年轻时想做的事','和家里人吃顿平常的饭/坐一会儿晒太阳/告诉亲人不用替我担心/把该留的东西交给后辈/去一个惦记很久的地方/把以前讲到一半的故事讲完/看看还记得我的是谁/回到自己习惯的住处/在熟人身边坐一坐/等家里最小的孩子再大一点/睡个安稳觉');
const COMMON_WISHES_BY_GROUP={
  food:['希望能吃饱饭','希望家里人都能吃饱饭','希望明天也有饭吃','想好好吃一顿热饭'],
  money:['希望能赚大钱','想攒够钱，让家里人过得好一点','希望手头别再缺钱','想还清欠的钱'],
  health:['希望自己的病能早点好','希望生病时看得起病','希望身体能好起来','希望下次生病也买得起药'],
  cherish:['想一直和爱人在一起','希望父母长命百岁','希望孩子别死在我前面','希望自己能长生不老','希望家人一直平安'],
  child:['想再玩一会儿才回家','想快点长大','希望明天还能和朋友一起玩'],
};
const COMMON_WISH_KINDS={food:['food'],money:['money'],health:['heal','care','heal','care'],cherish:['stayTogether','familyLives','familyLives','longLife','familyLives'],child:['play','growUp','play']};
const DIRECT_WISHES={
  heal:'希望身体早点好/希望头别再疼/想睡一晚不咳嗽/希望伤口早点长好/想好好睡一觉',
  care:'希望看得起病/希望能买得起药/想找个大夫看病/希望家里人看得起病',
  stayTogether:'想和家里人一直在一起/想和家人多见几面/想和家里人吃顿饭/想天天都能见到家人',
  familyLives:'希望父母一直平安/希望家里人都好好的/希望家里人少生病/希望家人都长寿',
  longLife:'希望自己能多活几年/还想多看几年家里人/希望自己活得久一点/还想多过几个年头',
  food:'想吃饱饭/想吃一顿热饭/希望家里别挨饿/希望天天有饭吃/想给家里人留点吃的',
  shelter:'想找个避雨的地方/想有个能睡觉的地方/想住得暖和一点/希望屋里别漏雨/想找个挡风的地方',
  seeFuture:'想去看看山的那一边/想再看看日出/想去河边走一趟/想看看从没去过的地方/想见见许久没见的人',
  money:'想多挣点钱/想还清家里的欠账/希望能攒下一点钱/想花钱买些好吃的',
  skill:'想把手里的活做熟/想学会做一件东西/想学会修东西/想学一门好用的手艺',
  strength:'想跑得快一点/想身上更有力气/想走远些也不累/想搬得动家里的重东西',
  returnHome:'想早点回家/想回去看看老家/想回去见见家里人/想再走一遍回家的路',
  learn:'想把眼前这件事弄懂/想记住今天学的东西/想学会写自己的名字/想有人教我一件新事',
  recognition:'希望有人夸我做得好/想让家里人为我高兴/希望别人记得我的名字/想让人看看我做的东西',
  quiet:'想清静一会儿/想过几天安稳日子/希望家里能安静些/想歇一歇',
  growUp:'想快点长高/希望自己早点长大/想长到和家里人一样高/想快些长成大人',
  play:'想和朋友再玩一会儿/想明天还出去玩/想在外面多待一会儿/想再听一个故事',
};
for(const [kind,choices] of Object.entries(DIRECT_WISHES))wishLines('direct-'+kind,kind,'{}',choices);

const COMMON_WISH_ITEMS=Object.fromEntries(Object.entries(COMMON_WISHES_BY_GROUP).map(([group,values])=>[
  group,values.map((text,index)=>({...catalogWish(text,COMMON_WISH_KINDS[group][index]??COMMON_WISH_KINDS[group][0]),common:true})),
]));
const WISH_VARIANT_GOALS={
  heal:'退烧/少咳几声/睡一整晚/不再头疼/让伤口长好/吃得下饭/不再胸闷/自己走出门/缓过这场病/歇到不难受/早一点痊愈/少疼一会儿/睡醒有力气/早点好起来/不再肚子疼/吃饭不用忍疼/自己下床/少受些病痛',
  care:'买得起药/早些看上病/攒够看病钱/请到一位大夫/买齐要吃的药/带家人去看病/让大夫看看伤口/把诊费攒齐/找到能看病的人/弄明白哪里疼/请人来看一眼/让大夫看看发烧/让大夫检查腿伤/求到能止疼的药/请人帮忙包扎/多攒一次药钱/问到治病的办法/少为药钱发愁',
  stayTogether:'跟家人一起吃饭/陪亲人晒太阳/和家人多说会儿话/常跟家人见面/和爱人多待一会儿/和亲人走同一条路/和亲人住得近一些/跟家人一起看日落/陪家人吃顿晚饭/每天都见到家人/多陪家里老人/和爱人坐一会儿/和家人再走一段路/跟家人听一场雨/和亲人多聚几回/和家里人过冬/陪着家人醒来/留在家人身边',
  familyLives:'看见父母健健康康/让家里人少生病/等到母亲身体好转/看着家里人平安/让父亲少受点苦/听到亲人平安的消息/看见家人精神好些/知道亲人每天都好/等到家人身体好起来/见到父母长寿/看见亲人一直好好的/等到祖辈身体好些/让家人出门都平安/知道在外的亲人无事/看家里老人多活几年/让亲人睡得安稳些/看家里人少病几回/知道家里一切都好',
  longLife:'多活几个年头/多看几次花开/多过几个春天/再活一个冬天/多在世上待几年/活到下次家里团聚/长久陪着家里人/再看几年日出/再看看以后会怎样/活得久一点/在世上多留一阵子/再过一次生日/活到来年暖和/再过几轮寒暑/看到晚辈变老/多陪家人几年/再熬过几场寒冬/多活些日子',
  food:'天天有热饭吃/吃到一口热汤/给家里留点吃的/吃一顿饱饭/晚上少挨些饿/留下明天的干粮/让家人吃饱一点/分到一碗吃的/早上有东西吃/吃饱再去干活/多留一点吃食/吃一口刚做好的饭/少有几天饿肚子/给亲人留半碗饭/找到能果腹的东西/让家里都有饭吃/留下一顿饭的粮/喝到一碗热粥',
  shelter:'找个地方挡风/找到干燥的住处/把漏雨处补上/住在不积水的地方/找到暖和的落脚处/找个地方躲雨/有个挡雪的屋顶/睡在背风的角落/找到安稳的住处/住到能生火的地方/晚上有个避寒的地方/找到不淋雨的住处/住得离水近一些/有一处能歇脚的地方/搭起一间不漏雨的屋/给家里找个新住处/今晚有地方睡觉/在暖和的屋里过夜',
  seeFuture:'再看一场日落/去山脚走一趟/看看山的那头/再看看河水涨起/见见久未见的人/到河对岸看看/看一回满天星/走到林子尽头/去水边坐坐/去看一次下雪/看看没见过的地方/看看河流到哪里/走到远处的山口/在天亮前看星星/看看远处的灯火/去看看第一次见的海/跟着候鸟走一段/去看春天的花',
  money:'攒下几枚钱/还上一笔欠账/多挣些钱/少为钱发愁/存下一点余钱/挣够一顿饭的钱/给家里添些钱/攒够修屋的钱/挣到买衣服的钱/卖掉手里的货/挣够看病的钱/手上能留些钱/把借来的钱还清/攒点回家的钱/挣些买粮的钱/凑够买工具的钱/攒些钱留着急用/多挣一份工钱',
  skill:'学会修小东西/把手里的活做熟/把针线活做好/学会照顾家人/做出结实的物件/学会把东西收好/做一件像样的东西/把这门手艺练好/把做坏的地方修好/学会补破衣服/把天天做的活做好/把手上的东西做完/把活做得整齐些/学会做几样饭菜/做出能用很久的东西/少在干活时出错/记住做活的窍门/学到一门手艺',
  strength:'搬动家里的重物/比昨天多走一段/走完坡路也不累/跑起来轻快些/干活时更有力气/爬到坡顶/自己提动水桶/走远一点不歇脚/走到河边不喘气/抬得动手边的东西/走路更稳当些/多跑几步也不累/把东西扛回家/站得久一点/走得比从前远/跑完门前那条路/帮家里搬重物/比从前更有力气',
  returnHome:'回老家看看/再走一次回家的路/见到在家等我的人/回去看看旧住处/回到小时候的地方/早点回到家里/找到回家的路/走到家门口/回家见见家人/回到以前住的地方/回去坐在老家门口/在旧住处睡一晚/回家看看门前的路/走回熟悉的路口/回去看看老屋/回家吃一顿晚饭/回去看看从前的邻居/到家里歇一歇',
  learn:'弄懂眼前的事/记住今天学的事/有人教我写字/学会认自己的名字/学会算一笔小账/把不懂的地方问清/弄明白一条新规矩/看懂眼前的字/学会写几句话/听懂别人讲的话/记住一段新故事/看懂一封信/学会自己记事/知道这件事怎么办/学会读一个新字/把事情想清楚/看懂手里的书/学会写自己的名字',
  recognition:'听人夸我两句/让家里人为我高兴/把做好的东西给人看/让人记住我的名字/让别人看看我做的活/听到一句做得好/让人知道我能做好/让家人夸我一句/让身边的人看得起我/有人来看我做的东西/让别人相信我的本事/让人听我说几句/让自己的作品被人看见/把做的东西送给熟人/有个人记得我/让家人知道我做成了/让同伴认可我/有人愿意听我的故事',
  quiet:'清静一小会儿/安稳地歇几天/少听几句争吵/睡个踏实觉/找个安静处坐坐/安安静静吃顿饭/少受一点打扰/安静坐一会儿/过个安静的晚上/在门口晒晒太阳/安稳地过几天/歇到心里踏实/独自在外面坐坐/在没有吵闹的地方睡觉/让家里安静些/好好过一天/在安静处待一会儿/歇一口气',
  growUp:'长高一点/早点长大/长到够得着门框/长到和家人一样高/长大些帮家里干活/长高到看见窗外/早点穿上大人的衣服/长得比现在高/长到自己能搬东西/明年再高一点/快些长成大人/长高到够得着树枝/长大了自己出门/长到能照顾家里人/再长高一截/长得像哥哥一样高/长高到看见墙外/长到能干大人的活',
  play:'和朋友多玩一会儿/再听一个故事/多在外头待一会儿/明天出去玩/在屋外再跑一圈/和同伴去河边玩/跟朋友看星星/玩到天快黑/捡几块好看的石头/和朋友一起跑/去树下玩一会儿/做一个小玩意/听家里人讲故事/再玩一次刚才的游戏/和朋友躲一场小雨/去找朋友一起玩/和同伴去看小鸟/在门外玩到吃饭',
};
for(const [kind,goals] of Object.entries(WISH_VARIANT_GOALS)){
  wishLines('variant-'+kind,kind,'{}{}','想/盼着/希望能/只想/就想/愿能/但愿能',goals);
}
// Famous people's wishes: everyday, fitting their role and stage of life, never naming a rival.
wishLines('famous-ruler-0','famous','{}','希望长大以后不用再被人管着/想骑一匹最快的马跑到很远的地方/希望父亲能多看我一眼/想知道城墙外面是什么样子');
wishLines('famous-ruler-1','famous','{}','希望身边的人都是真心跟着我的/希望第一次做的大决定不会错/想证明自己配得上这个位置/希望能睡一个不用提防人的觉');
wishLines('famous-ruler-2','famous','{}','希望这几年风调雨顺，粮仓都是满的/希望打下的基业能稳稳传下去/希望国库别再亏空了/希望边境能安静几年/希望这一仗能赢');
wishLines('famous-ruler-3','famous','{}','希望继承的人比我做得好/希望史书上别把我写得太坏/想在闭眼前看到天下太平/希望儿孙们别为了这把椅子反目');
wishLines('famous-general-0','famous','{}','想有一把真正的剑/希望长大后跑得比所有人都快/想学会骑马射箭/希望能像故事里的英雄一样');
wishLines('famous-general-1','famous','{}','希望第一次上阵能活着回来/希望能遇到一个肯重用我的人/想带一支真正属于自己的兵/希望这次的功劳别被别人抢走');
wishLines('famous-general-2','famous','{}','希望这场战争能胜利/希望跟着我的兄弟们都能活着回家/希望粮草能按时送到/希望天气别坏了这次行军');
wishLines('famous-general-3','famous','{}','希望以后不要再打仗了/想回老家种几亩地/希望我带过的兵都有个好结局/想睡一个不被号角吵醒的觉');
wishLines('famous-minister-0','famous','{}','希望先生明天别抽查背书/想把家里的书都读完/希望能考个好名次让家里高兴');
wishLines('famous-minister-1','famous','{}','希望这次考试能中/希望有人能看懂我写的文章/想找到一个值得辅佐的人/希望能留在都城做事');
wishLines('famous-minister-2','famous','{}','希望上面能听进去我的建议/希望这项新法能推行下去/希望把手头这堆事办妥再休息/希望百姓今年的日子好过一点');
wishLines('famous-minister-3','famous','{}','希望能告老还乡，安安静静过几年/希望后来的人别把我的心血推翻/希望我辅佐的人能善终');
wishLines('famous-religious-0','famous','{}','想知道人死了以后会去哪里/希望村里生病的人都能好起来/想知道天上到底有什么');
wishLines('famous-religious-1','famous','{}','希望能找到心里那个问题的答案/希望有人愿意听我说话/希望自己的心能再静一点/想离开家去找真正的道理');
wishLines('famous-religious-2','famous','{}','希望追随我的人不要因为我受苦/希望世上少一些仇恨/希望我说的道理能传得更远/希望今天能多帮几个人');
wishLines('famous-religious-3','famous','{}','希望我走后，大家还能彼此善待/希望这些年说的话没有被误解/想平静地走完最后一段路');
wishLines('famous-scientist-0','famous','{}','想知道星星为什么不会掉下来/希望能有一间自己的小实验室/想把家里的钟拆开看看/希望有人能回答我所有的为什么');
wishLines('famous-scientist-1','famous','{}','希望这次的计算没有出错/希望能找到一个肯带我的老师/希望研究的钱能批下来/希望能进最好的学校');
wishLines('famous-scientist-2','famous','{}','希望这个实验能成功/希望有人能理解我的理论/希望再多给我几年，把这个问题想清楚/希望明天观测是个晴天');
wishLines('famous-scientist-3','famous','{}','希望学生们能接着做下去/希望后人能证明我是对的/想在走之前看到那个问题的答案');
wishLines('famous-philosopher-0','famous','{}','想知道为什么大人总说不出道理/希望有人能回答我所有的问题/想知道世界最开始是什么样子');
wishLines('famous-philosopher-1','famous','{}','希望能想通那个困扰我很久的问题/希望遇到一个能辩论到天亮的人/想把心里的想法都写下来');
wishLines('famous-philosopher-2','famous','{}','希望学生们学会自己思考，而不是只会背/希望我的书能有人读懂/希望能安安静静地想事情，没人打扰');
wishLines('famous-philosopher-3','famous','{}','希望我留下的东西对后人有用/想再和老朋友争论一次/希望死亡没有我想的那么可怕');
wishLines('famous-artist-0','famous','{}','想要一盒颜色更多的颜料/希望大人别再说画画没出息/想把看到的东西都画下来');
wishLines('famous-artist-1','famous','{}','希望能卖出第一件作品/希望有人能看懂我画的东西/想住到一个光线更好的地方/希望房租能晚几天交');
wishLines('famous-artist-2','famous','{}','希望这件作品能按时完成/希望能画出心里那种颜色/希望别再被人催着交活了/希望能有一间宽敞的工作室');
wishLines('famous-artist-3','famous','{}','希望手还能再稳几年/希望我的作品能被好好保存/想再完成最后一件作品');
wishLines('famous-musician-0','famous','{}','想要一件属于自己的乐器/希望练琴的时候没人叫我去干活/想在很多人面前表演一次');
wishLines('famous-musician-1','famous','{}','希望第一次登台不要出错/希望能写出一首大家都会哼的曲子/希望能被一个好剧院看中');
wishLines('famous-musician-2','famous','{}','希望今晚的演出座无虚席/希望耳朵和嗓子能一直这么好/希望这首新作能顺利完成/希望能有一段不用赶场的日子');
wishLines('famous-musician-3','famous','{}','希望还能再登台一次/希望年轻人还愿意听我的音乐/想把没写完的曲子写完');
wishLines('famous-writer-0','famous','{}','想把所有的书都读一遍/希望能写出一个大家都爱听的故事/想有一支好用的笔');
wishLines('famous-writer-1','famous','{}','希望第一本书能出版/希望这次稿子别被退回来/希望能靠写字养活自己');
wishLines('famous-writer-2','famous','{}','希望这本书能顺利写完/希望读者能读懂我真正想说的/希望能找到一个安静的地方写作/希望今天能写满十页');
wishLines('famous-writer-3','famous','{}','希望最后这本书能写完/希望我的书以后还会有人读/想把这一生的经历都写下来');
wishLines('famous-athlete-0','famous','{}','想要一双真正的运动鞋/希望每天都能玩到天黑再回家/希望长大能进最好的队伍/想跑得比所有人都快');
wishLines('famous-athlete-1','famous','{}','希望能被选进国家队/希望这次比赛能拿冠军/希望千万别受伤');
wishLines('famous-athlete-2','famous','{}','希望这次比赛能拿冠军/希望伤能快点好/希望状态再保持几年/希望能打破那个纪录');
wishLines('famous-athlete-3','famous','{}','希望膝盖别再疼了/希望我的纪录能多保持几年/想教孩子们运动');
wishLines('famous-actor-0','famous','{}','想在镜子前演给全家人看/希望长大能上电影/想去城里看一场真正的演出');
wishLines('famous-actor-1','famous','{}','希望能拿到第一个角色/希望这次试镜能通过/希望导演能记住我的名字');
wishLines('famous-actor-2','famous','{}','希望这部电影能大卖/希望能演一个真正有分量的角色/希望能休息一阵子，走在街上没人认出我/希望别人记住的是角色而不是我的花边新闻');
wishLines('famous-actor-3','famous','{}','希望观众还记得我/想再演一次自己真正喜欢的角色/希望能安静地生活，不被打扰');
wishLines('famous-explorer-0','famous','{}','想知道海的那边是什么/希望有一天能离开这个小地方/想要一张世界地图');
wishLines('famous-explorer-1','famous','{}','希望能找到愿意资助我的人/希望这次出发天气晴朗/希望能去一个还没人去过的地方');
wishLines('famous-explorer-2','famous','{}','希望这次能平安回来/希望补给能撑到目的地/希望能找到那条传说中的路/希望同伴们别失去信心');
wishLines('famous-explorer-3','famous','{}','希望还能再出发一次/想把走过的路都画成地图留下/希望家人原谅我常年不在家');
wishLines('famous-business-0','famous','{}','想攒够钱买下橱窗里那样东西/希望家里不用再为钱发愁/想自己做点小买卖');
wishLines('famous-business-1','famous','{}','希望第一笔生意能赚钱/希望能借到起步的钱/希望合伙人靠得住');
wishLines('famous-business-2','famous','{}','希望这笔大买卖能谈成/希望公司能撑过这一年/希望能多点时间陪家人/希望下一季的账面好看一点');
wishLines('famous-business-3','famous','{}','希望留下的产业别被败光/想把钱花在真正有用的地方/希望儿女们不只惦记着我的钱');
wishLines('famous-other-0','famous','{}','想快点长大/希望每天都有好吃的/希望明天是个晴天');
wishLines('famous-other-1','famous','{}','希望能找到自己真正想做的事/希望有人相信我/希望这次能成功');
wishLines('famous-other-2','famous','{}','希望手头的事能顺利完成/希望家人平安/希望能被更多人记住');
wishLines('famous-other-3','famous','{}','希望能活得再久一点/希望这一生没有白过/想回小时候住的地方看看');
wishLines('famous-director-0','famous','{}','想把看过的电影再看一遍/想知道银幕上的人是怎么动起来的/想把脑子里的故事演给大家看');
wishLines('famous-director-1','famous','{}','希望能进片场当上助理/希望有人肯让我拍第一部片子/希望写的剧本能被看中');
wishLines('famous-director-2','famous','{}','希望这部片子能按我想的样子拍完/希望投资方别再改我的剧本/希望明天的天气适合拍外景/希望观众能看懂这部电影');
wishLines('famous-director-3','famous','{}','希望还能再拍一部/希望我的电影以后还有人看/想把脑子里最后那个故事拍出来');
wishLines('famous-painter-youth','famous','{}','想成为一名画家/希望自己的画能入选展览/希望能靠画画养活自己');
// the best-known people each have wishes of their own, one for each stage of life (added after every other wish, so saved wish numbers keep their meaning)
export const FAMOUS_OWN_WISHES: Record<string | number, string[]> ={"80110003081": ["想做一个风一吹就会转的小风车", "希望瘟疫快点过去，学校能早点重新开门", "希望别人别再说那是他们先想到的", "希望造币厂的账目一笔都不出错"], "87764628863": ["想知道指南针里的针为什么总指着一个方向", "希望能找到一份工作，哪怕只是在办公室里审文件", "希望能在湖上安安静静划一下午船", "希望世上的人别再造那种可怕的武器"], "85150771076": ["希望父亲下次还给我讲那些长长的故事", "希望报纸别再被禁，文章能登出来", "希望这个月的房租和药钱都能凑齐", "希望那本书的后面几卷能写完"], "37041506715": ["想把祭祀的礼器摆得和大人一样整齐", "希望能把管仓库的差事做得一丝不差", "希望有一位国君愿意真的用我的主张", "希望学生们把这些话记下来，传下去"], "56415250727": ["希望能一直跟着叔叔的商队出远门", "希望做买卖时人人都守信用", "希望能找个安静的地方，好好想清楚一些事", "希望族人之间不再互相仇杀"], "41881359021": ["想快点离开这座城，回到自己的国家", "希望能亲手把权力拿回自己手里", "希望能找到让人长生不老的药", ""], "46744181390": ["想帮父亲把这张桌子做完", "希望湖上的渔民今天都能满载而归", "希望人们愿意原谅彼此", ""], "38152896332": ["想知道宫墙外面的人过着怎样的日子", "希望能找到让人不再受苦的办法", "希望今天走过的村子里，有人能听进去", "希望弟子们不必再依赖我"], "83538251081": ["希望军校里的同学别再笑话我的口音", "希望下一次炮兵阵地能由我来布置", "希望这部法典能比我活得更久", ""], "75374688100": ["想看清楚鸟到底是怎么飞起来的", "希望老师能让我画那幅画里的一个天使", "希望这次能把手上的画真正画完", "希望笔记本里的那些想法有人能看懂"], "78128519794": ["想看完城里来的那个戏班子的全部演出", "希望伦敦的剧场别再因为瘟疫关门", "希望新戏明天能演满场", ""], "40194117777": ["想驯服那匹谁都不敢骑的马", "希望能看见世界的尽头", "希望士兵们愿意再跟我往东走一程", ""], "68561929641": ["希望一家人能熬过这个冬天", "希望能找回被抢走的妻子", "希望草原上的部落不再互相争斗", "希望儿子们不要为了位子反目"], "44841251513": ["希望能像姑父马略那样被人记住", "希望海盗快点收到赎金，放我回去", "希望能顺利渡过那条河", "希望三月这几天平平安安"], "39723547474": ["想知道海边那些小动物身体里长什么样", "希望老师能多讲一点，哪怕我们意见不同", "希望那个学生将来别忘了我教他的东西", "希望学园里的书能保存下去"], "84816746412": ["想把收集的甲虫全部认出来", "希望这次出海不要晕船", "希望能把这本书写得让人挑不出毛病", "希望花园里的蚯蚓实验能做完"], "38991290400": ["希望能在摔跤比赛里赢一次", "希望老师能平安无事", "希望学园能一直办下去", "希望能写完最后那篇对话"], "38313557718": ["想跟父亲学好雕石头", "希望能在战场上把战友带回来", "希望今天在集市上能遇到一个愿意和我辩到底的人", "希望我走以后，朋友们别太难过"], "83577773326": ["希望父亲今晚别再逼我练琴到天亮", "希望能去维也纳，见见那位大师", "希望耳朵能再听清楚一点", "希望新写的这首曲子，有人能听得懂"], "83150908241": ["希望下一站的宫廷里也有人喜欢我弹琴", "希望大主教能放我走", "希望这首委托的曲子能按时写完", ""], "78123519997": ["希望能像父亲一样弹好琉特琴", "希望教堂里那盏吊灯再多摆一会儿", "希望明晚天晴，能再看看木星", "希望眼睛还能再看清楚一点"], "87213451893": ["希望能偷偷上完那门不让女孩上的课", "希望能攒够钱去巴黎读书", "希望那间漏雨的棚屋里的实验能有结果", "希望战场上的伤员能更快被查出伤在哪里"], "36732476290": ["想知道水为什么总是往低处流", "希望书库里的书能都读一遍", "希望少些人为了名声争来争去", "希望出了这道关就能清清静静地走"], "87896429107": ["希望父亲能把画笔交给我", "希望下个月能付得起画室的房租", "希望这幅画能让人看见那座城发生了什么", "希望还能每天画画，一直画下去"], "86696014945": ["希望家里那只猫的背上再冒一次火花", "希望能去美国，见到那位发明家", "希望能把电送到每一户人家", "希望窗台上的鸽子今天也来"], "58897792085": ["想学会舞剑，像侠客一样", "希望能走遍天下的名山", "希望能有人陪我喝酒看月亮", "希望能再一次被召回长安"], "84816783859": ["希望能借到更多的书，晚上就着火光读", "希望能在法庭上为人说句公道话", "希望这个国家不要分成两半", "希望战争结束后，大家能放下仇恨"], "87303500653": ["希望不再说谎，也不怕黑", "希望坐火车时不会再被赶下车", "希望人们不用武器也能争回公道", "希望这片土地不要因为信仰分裂"]};
for(const [id,list] of Object.entries(FAMOUS_OWN_WISHES))list.forEach((text,stage)=>{if(text)wishLines(`own-${id}-${stage}`,'famous','{}',text);});
// a few lives took a turn: [from month, to month, wish group]
export const FAMOUS_WISH_SPECIAL: Record<number, Array<[number, number, string]>> ={89369473026:[[14*12,26*12,'famous-painter-youth']]};
export const FAMOUS_WISH_ROLES: Array<[RegExp, string]> =[[/SOCCER|BASKETBALL|TENNIS|BOXER|MARTIAL|SWIMMER|ATHLETE|CRICKETER|RACING|SKATER|WRESTLER|GYMNAST|CYCLIST|GOLFER/,'athlete'],
  [/PAINTER|SCULPTOR|ARCHITECT|DESIGNER|COMIC ARTIST|PHOTOGRAPHER/,'artist'],[/COMPOSER|MUSICIAN|SINGER|DANCER|CONDUCTOR/,'musician'],
  [/WRITER|JOURNALIST|POET/,'writer'],[/FILM DIRECTOR|PRODUCER/,'director'],[/ACTOR|COMEDIAN/,'actor'],[/EXPLORER|PILOT|ASTRONAUT|PIRATE/,'explorer'],
  [/BUSINESS|ECONOMIST/,'business'],[/MATHEMATICIAN|PHYSICIST|ASTRONOMER|CHEMIST|BIOLOGIST|GEOLOGIST|INVENTOR|ENGINEER|PHYSICIAN|COMPUTER/,'scientist']];
export const FAMOUS_WISH_BY_CATEGORY=['scientist','philosopher','ruler','general','minister','religious',null];
// Append this wish after the existing entries to keep old save and gift IDs stable.
export const WU_ZETIAN_EMPRESS_WISH=catalogWish('想等陛下身子好些，一家人安安稳稳吃顿饭','famous');
export const CHIANG_WISHES=["希望母亲少为家里的事操心", "想把军事课程学好，早日回国", "希望自己能带好手下的队伍", "希望手下那些将领能真正听从我的调遣", "希望今晚能少收到几封战事失利的电报", "想知道自己究竟是从哪一步开始走错的", "希望手头的事情能一件件安排妥当", "希望有一天还能回故乡看看"].map(text=>catalogWish(text,'famous'));
export function famousWish({id,historical},age,year){
  const profile=historicalProfile(id);
  if(profile){
    const stage=profile[3].findLast(([fromAge])=>age>=fromAge);
    // The age and person already determine this wish, so gift codes do not need a new wish ID.
    return stage?{text:stage[1],kind:'famous',id:0}:null;
  }
  if(id===CHIANG_ID){const a=age/12;return CHIANG_WISHES[a<14?0:a<24?1:a<37?2:a<49?3:a<61?4:a<68?5:a<81?6:7];}
  if(historical.qid==='Q9738'&&year>=655&&year<684)return WU_ZETIAN_EMPRESS_WISH;
  const role=FAMOUS_WISH_BY_CATEGORY[historical.categoryIndex]??FAMOUS_WISH_ROLES.find(([re])=>re.test(historical.occupation||''))?.[1]??'other';
  const stage=age<14*12?0:age<30*12?1:age<55*12?2:3,special=FAMOUS_WISH_SPECIAL[id]?.find(([from,to])=>age>=from&&age<to);
  const group=special?.[2]??(FAMOUS_OWN_WISHES[id]?.[stage]?`own-${id}-${stage}`:`famous-${role}-${stage}`);
  const wish=wishChoice(group,randomFor(id,0x3a11c5^Math.imul(age,0x9e3779b9)));
  return correctedHistoricalWish(id,historical,age,year,wish);
}
export const WISH_BY_ID: Array<WishEntry | null> =[null,...WISH_CATALOG.values()];
export const RECENT_WISH_LIMIT=99;
export function rememberWish(history,id){
  return [...history.slice(-(RECENT_WISH_LIMIT-1)),id||0];
}
export function applyWish(person,id){
  // Replace the old wish on this version of the card even if a gift supplied it explicitly.
  if(historicalProfile(person.id)||person.id===CHIANG_ID||person.wishId===WU_ZETIAN_EMPRESS_WISH.id)return person;
  const wish=WISH_BY_ID[id];
  if(!wish||wish.kind!==person.wishKind)return person;
  const next=person.historical&&wish.kind==='famous'
    ? correctedHistoricalWish(person.id,person.historical,person.age,person.year,wish)
    : wish;
  return {...person,wish:next.text,wishId:next.id};
}
export function availableWish(person,seen){
  if(!person.wishId||person.wishKind==='famous')return person;
  const recentGoals=new Set([...seen].map(id=>WISH_BY_ID[id]?.goal));
  if(!seen.has(person.wishId)&&!recentGoals.has(WISH_BY_ID[person.wishId]!.goal))return person;
  const pool=WISH_GROUPS.get('variant-'+person.wishKind)!;
  const rng=randomFor(person.id,0x275694a1^Math.imul(person.age,0x7feb352d));
  const start=Math.floor(rng()*pool.length);
  let fallback=seen.has(person.wishId)?0:person.wishId;
  for(let i=0;i<pool.length;i++){
    const wish=pool[(start+i)%pool.length];
    if(seen.has(wish.id))continue;
    if(!recentGoals.has(wish.goal))return applyWish(person,wish.id);
    fallback ||= wish.id;
  }
  return applyWish(person,fallback);
}

export function wishChoice(group,rng){
  return pick(WISH_GROUPS.get(group)!,rng);
}
export function commonWish(group,rng){
  return pick(COMMON_WISH_ITEMS[group],rng);
}
export function wishFor(identity,age,year,attributes){
  if(age<72)return null;
  if(identity.historical)return famousWish(identity,age,year);
  const rng=randomFor(identity.id,0x51d729a3^Math.imul(age,0x9e3779b9));
  const wish=pickWish(identity,age,year,attributes,rng);
  if(attributes[1].score>=25||wish.common&&!/[，。]/.test(wish.text))return wish;
  return wishChoice((rng()<.2?'direct-':'variant-')+wish.kind,rng);
}
function pickWish(identity,age,year,attributes,rng){
  const [body,intellect,happiness,fame,,luck]=attributes.map(attribute=>attribute.score);
  const child=age<168,elder=age>=720,forage=year<-8000,modern=year>=1880,money=year>=-500&&(modern||!['tribal','woven'].includes(PROFILES[identity.profile][3]));
  const healthChance=body<=20?.40-body*.01:body<=40?.10:.027;
  if(rng()<healthChance){
    if(!child&&money&&rng()<.22)return commonWish('health',rng);
    return wishChoice(child?'healChild':money&&rng()<.38?'care':'health',rng);
  }
  const cherishChance=happiness>=80?.28+Math.min(.12,(happiness-80)*.006):.065;
  if(rng()<cherishChance){
    if(!child&&rng()<.20)return commonWish('cherish',rng);
    return wishChoice(child?'childCherish':'cherish',rng);
  }
  if(child){
    if(rng()<.16)return commonWish('child',rng);
    if(rng()<(forage?.24:.09))return rng()<.50?commonWish('food',rng):wishChoice('food',rng);
    return wishChoice('child',rng);
  }
  if(!modern&&rng()<(forage?.24:.17)){
    return rng()<.52?commonWish('food',rng):wishChoice(forage?'food':'farm',rng);
  }
  if(money&&rng()<(modern?.18:.11))return rng()<.48?commonWish('money',rng):wishChoice('money',rng);
  if(elder&&rng()<.27)return wishChoice('elder',rng);
  if(luck<=16&&rng()<.13)return wishChoice('quiet',rng);
  if(fame>=85&&rng()<.22)return wishChoice('quiet',rng);
  if(intellect>=80&&rng()<.15&&year>=-2500)return wishChoice('learn',rng);
  if(forage)return wishChoice(pick(['forage','strength','food','travel'],rng),rng);
  const choices=modern?['work','memory','travel','learn','strength','quiet','modern','modern']:
    ['farm','work','memory','travel','strength','quiet'].concat(year>=-2500?['learn']:[]);
  return wishChoice(pick(choices,rng),rng);
}
