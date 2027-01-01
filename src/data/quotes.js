import { fetchWithTimeout } from '../utils/fetchTimeout.js'

export const quotesList = [
  // { text: '', source: '' },
  { text: '学习25分钟，休息5分钟的番茄工作法有利于保持注意力集中呢', source: '松灰酸' },
  { text: '一言也可以投稿哦，投稿邮箱shshouse@mikumod.com', source: '松灰酸' },
  { text: '世界以痛吻我，我却报之以歌', source: '泰戈尔' },//松灰酸
  { text: '品味当下，笑一笑吧', source: '兽娘红茶馆' },
  { text: '幸福一旦退去，哀伤便一览无余', source: '兽娘红茶馆' },
  { text: '在这里，不存在由人类发明的匆忙，时间只会以它最古老的方式平和地流淌', source: '兽娘红茶馆' },
  { text: '对生活不失希望，微笑面对困境与磨难，心怀梦想，即使遥远', source: '江江！' },
  { text: '窝想待在你身边，就像阳光总得配上沙滩', source: '江江！' },

  { text: '醉云间，听雨眠', source: 'by 清辞慕染' },//by 清辞慕染
  { text: '寐雨稠謀声作曲，悠悠我心潇自在', source: 'by 清辞慕染' },//by 清辞慕染
  { text: '行客不知春欲尽，笑听流水数新舟', source: 'by 清辞慕染' },//by 清辞慕染
  { text: '杨柳岸，晓风残月', source: 'by 清辞慕染' },//by 清辞慕染
  { text: '可择一隅，静听碎玉', source: 'by 清辞慕染' },//by 清辞慕染
  { text: '闲庭信步笑浮生，醉倚东篱邀月同欢', source: 'by 清辞慕染' },//by 清辞慕染
  { text: '风引松涛谐古韵，神游云岫忘尘寰', source: 'by 清辞慕染' },//by 清辞慕染
  { text: '少年听雨歌楼上，红烛昏罗帐', source: 'by 清辞慕染' },//by 清辞慕染
  { text: '春风得意马蹄疾，一日看尽长安花', source: 'by 清辞慕染' },//by 清辞慕染
  { text: '今人不见古时月，今月曾经照古人', source: 'by 清辞慕染' },//by 清辞慕染
  { text: '古有长相难厮守，水兴华举湖揽舟', source: 'by 清辞慕染' },//by 清辞慕染
  { text: '遇到难题了吗，不知道如何前进的话，先迈出第一步吧！', source: '原神' },//by Siada.
  { text: '我想要的是一种轻盈的生活，一种能被阳光穿透的生活', source: '弗吉尼亚·伍尔芙' },//by 十字斛科
  { text: '我可以告诉你当年我也一样郁闷吗', source: '马晨/舒欢' },//by spring
  { text: '梦想还是要有的，不然哪天喝多了你跟人聊啥', source: 'チョウモ' },//by チョウモ
  { text: '在隆冬，我终于知道，我身上有一个不可战胜的夏天', source: '加缪' },//by 克鲁尼
  { text: '为学日益，为道日损', source: '老子' },//by 克鲁尼
  { text: '人生而自由,却无不在枷锁之中', source: '卢梭' },//by 克鲁尼
  { text: '我一点一点的开垦着将我困住的沼泽,我无穷无尽地裂变自己', source: '加缪' },//by 克鲁尼
  { text: '破山中贼易, 破心中贼难', source: '加缪' },//by 克鲁尼
  { text: '悟此世之泡幻，藏千里与一斑', source: '苏轼' },//by 某科学的超电磁炮
  { text: '年年欲惜春，春去不容惜', source: '苏轼' },//by 某科学的超电磁炮
  { text: '天高地迥，觉宇宙之无穷；兴尽悲来，识盈虚之有数', source: '王勃' },//by 某科学的超电磁炮
  { text: '神不足惧，死不足忧，祸苦易忍，福乐易求', source: '伊壁鸠鲁' },//by 某科学的超电磁炮
  { text: '纵使希望渺茫，仍有点点星光', source: '洛星希' },//by 洛星希
  { text: '永不假设,永不强求，顺其自然', source: '愧安乌桃' },//by 愧安乌桃
  { text: '因为有愧,所以披星戴月.因为有梦,所以奋不顾身', source: '狐十一狸' },//by 狐十一狸
  { text: '清蒙远眺云归处,淅雨入眼钟不闻', source: 'Embers' },//by Embers
  { text: '漆夜流动着月,穿过胸膛,衔去了褐,带来了污垢与清冷', source: 'Embers' },//by Embers
  { text: '纯黑的背景里,燃着火焰.在无尽中,逝成着余温', source: 'Embers' },//by Embers
  { text: '把希望寄托在自己其他可能性这种不靠谱的东西上才是万恶之源，你必须要承认，除了现在在这里的你以外，你无法成为其他任何人。', source: '四叠半神话大系' },//by Mr.沈
  { text: '窗外有风景，笔下有前途：低头是题海，抬头即未来', source: '梦胡薛' },//by 梦胡薛
  { text: '你所热爱的，就是你的生活', source: '叔叔' },//by 梦胡薛
  { text: '这世上没有偶然,有的只是必然', source: '四月一日灵异事件簿' },//by 379***    好像是QQ号？不打全
  { text: '如果成不了药,便要成为毒,否则你就只是普通的水而已', source: '终物语' },//by qwq133****   好像是手机号,还是不打全了┭┮﹏┭┮
  { text: '若要知水何长,先寻其径', source: '《云山尽处》' },//by 秦扶赢
  { text: '不知道说什么的时候,可以选择不说,但不知道吃什么的时候,还是要吃的', source: '我叫苏苏的苦力怕' },//by 我叫苏苏的苦力怕
  { text: '留在港口的船最安全,但是,亲爱的,那不是造船的目的', source: 'Aurora' },//by Aurora
  { text: 'There are the pursued,the pursuing,the busy,and the tired', source: '立身处世,要么被人追求,要么追求别人,要么忙忙碌碌,要么劳累不堪' },//by Yasmin
  { text: '水洼间轻盈跃动,有如水黾般自如', source: '《夜の踊り子》' }, //by 可爱的1208
  { text: '大家真的都有坏故事的过去,所以我们更要期待好故事的未来!', source: '爱吃葱末' },//by 可爱的葱末！
  { text: '于困境中撕裂,于挫折中支离,于成长中重塑', source: '《所以我伸出了手》' },//by winverx！
  { text: '每一步都值得被铭记,哪怕走得慢,也在靠近自己想要成为的样子', source: '江江！' },//by 江江！
  { text: '瞳孔和戒指一样是圆的,你只需要望着我就行了,我会说我愿意的', source: '江江！' },//by 江江！


  // { text: '与其临渊羡鱼，不如退而结网', source: '《汉书》' },
  // { text: '学习是唯一一件，投入越多回报越确定的事情', source: '' },
  // { text: '在这个浮躁的世界里，沉下心来学习吧', source: '' },
  // { text: '你读过的书，走过的路，都会成为你的气质', source: '' },
  // { text: '梦想不会发光，发光的是追逐梦想的你', source: '' },
  // { text: '所有的横空出世，都是蓄谋已久', source: '' },
  // { text: '你若盛开，清风自来', source: '' },
  // { text: '学习是一场马拉松，不是百米冲刺', source: '' },
  // { text: '愿你以渺小启程，以伟大结束', source: '' },
]

export const getRandomQuote = () => {
  const index = Math.floor(Math.random() * quotesList.length)
  return quotesList[index]
}

//一言api，50%概率
const HITOKOTO_API = 'https://v1.hitokoto.cn/?c=a&c=d&c=i&c=k'
export const getRandomHitokotoFromApi = async () => {
  try {
    const response = await fetchWithTimeout(HITOKOTO_API, {}, 5000)
    if (!response.ok) return null
    const data = await response.json()
    if (!data.hitokoto) return null
    const source = [data.from_who, data.from && `《${data.from}》`].filter(Boolean).join(' ')
    return { text: data.hitokoto, source }
  } catch {
    return null
  }
}
