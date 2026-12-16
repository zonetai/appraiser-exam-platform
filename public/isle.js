// 價值島連動：讀取事務所「價值島」的每日觀測資料，並把每則快訊對應到本站的考點。
// 價值島改成 Next.js 後不再提供 assets/daily.js，資料改放在 repo 的 data/daily.ts（每日排程只改這個檔），
// 所以這裡直接讀原始檔，再用下面的 parseLiteral 把物件字面值讀成資料。只認資料語法，不執行任何程式。
(function (root) {
  'use strict';

  function parseLiteral(src, start) {
    let i = start || 0;
    const err = (m) => { throw new Error(`${m}（位置 ${i}）`); };
    const ws = () => {
      for (;;) {
        const c = src[i];
        if (c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '﻿') i++;
        else if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) i = src.length; }
        else if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); if (e < 0) err('註解沒有結尾'); i = e + 2; }
        else return;
      }
    };
    const str = () => {
      const q = src[i++]; let out = '';
      for (;;) {
        const c = src[i++];
        if (c === undefined) err('字串沒有結尾');
        if (c === q) return out;
        if (c === '\\') {
          const n = src[i++];
          if (n === 'n') out += '\n'; else if (n === 't') out += '\t'; else if (n === 'r') out += '\r';
          else if (n === 'u') { out += String.fromCharCode(parseInt(src.substr(i, 4), 16)); i += 4; }
          else if (n !== '\n') out += n;
        } else if (q === '`' && c === '$' && src[i] === '{') err('不支援樣板字串內插');
        else out += c;
      }
    };
    const value = () => {
      ws();
      const c = src[i];
      if (c === '{') {
        i++; const o = {};
        for (;;) {
          ws(); if (src[i] === '}') { i++; return o; }
          let k;
          if (src[i] === '"' || src[i] === "'") k = str();
          else { const m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i, i + 80)); if (!m) err('鍵名格式不符'); k = m[0]; i += k.length; }
          ws(); if (src[i++] !== ':') err('缺少冒號');
          const v = value(); if (k !== '__proto__') o[k] = v;
          ws(); if (src[i] === ',') i++; else if (src[i] !== '}') err('缺少逗號');
        }
      }
      if (c === '[') {
        i++; const a = [];
        for (;;) { ws(); if (src[i] === ']') { i++; return a; } a.push(value()); ws(); if (src[i] === ',') i++; else if (src[i] !== ']') err('缺少逗號'); }
      }
      if (c === '"' || c === "'" || c === '`') return str();
      const m = /^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(src.slice(i, i + 40));
      if (!m) err('不認得的內容');
      i += m[0].length;
      return m[0] === 'true' ? true : m[0] === 'false' ? false : m[0] === 'null' ? null : Number(m[0]);
    };
    return value();
  }

  // data/daily.ts 的內容是「export const DAILY: DailyData = { … };」
  function parseDaily(src) {
    const m = /export\s+const\s+DAILY\b[^=]*=\s*/.exec(src);
    if (!m) throw new Error('找不到 DAILY 資料');
    const d = parseLiteral(src, m.index + m[0].length);
    if (!d || !Array.isArray(d.briefs)) throw new Error('DAILY 沒有 briefs');
    const text = (v) => (typeof v === 'string' ? v : '');
    d.updated = text(d.updated);
    d.briefs = d.briefs.filter((b) => b && typeof b.d === 'string' && typeof b.t === 'string')
      .map((b) => ({ d: b.d, layer: text(b.layer), tag: text(b.tag), t: b.t, s: text(b.s), i: text(b.i), src: text(b.src), url: text(b.url) }))
      .sort((a, b) => b.d.localeCompare(a.d));
    d.topics = Array.isArray(d.topics) ? d.topics.filter((t) => t && typeof t.title === 'string') : [];
    return d;
  }

  // ---------- 快訊 → 考點 ----------
  // 時事用語與考點用語不同（新聞寫「升息」「囤房稅」，考點叫「不動產金融與貨幣政策」「不動產稅制之經濟效果」），
  // 所以除了考點本身的關鍵字，另外補一份時事用語對照。只比對標題、標籤與事實摘要，
  // 不比對「對估價的影響」：那一欄每則都會寫到區域因素、比較法，拿來比對會每則都中。
  const NEWS_TERMS = {
    不動產金融與貨幣政策: ['央行', '理監事', '升息', '降息', '重貼現率', '信用管制', '貸款成數', '房貸', '新青安', '青安', '聯準會', '利率', '土建融', '放款', '不動產貸款', '集中度'],
    總體環境與市場週期: ['CPI', '通膨', '物價', 'GDP', '經濟成長', '出口', '景氣', '聯準會', '關稅', '匯率', '油價'],
    不動產景氣循環與泡沫: ['買賣移轉', '移轉棟數', '交易量', '成交量', '房價指數', '住宅價格指數', '量縮', '價跌', '讓利', '餘屋', '推案', '預售', '去化'],
    不動產市場特性與供需: ['餘屋', '建照', '使照', '展期開工', '住宅開工', '推案量', '供給量', '新增供給', '空置率', '去化'],
    住宅市場與住宅政策: ['社會住宅', '社宅', '租金補貼', '包租代管', '房價所得比', '居住正義', '租屋', '空屋'],
    不動產稅制之經濟效果: ['囤房稅', '房屋稅', '地價稅', '土地增值稅', '土增稅', '房地合一', '公告地價', '公告現值', '持有稅', '稅基'],
    規定地價與土地稅: ['公告地價', '公告土地現值', '公告現值', '地價稅', '土地增值稅', '土增稅', '地價評議'],
    平均地權條例: ['平均地權', '預售屋換約', '預售解約', '私法人購屋', '打炒房', '紅單'],
    不動產實價登錄制度: ['實價登錄', '實登', '揭露'],
    都市更新條例: ['都市更新', '都更', '權利變換', '更新單元', '實施者', '代拆', '同意比例', '公辦都更'],
    危老重建: ['危老', '危險及老舊', '防災型都更', '老屋重建', '老宅'],
    權利變換與都更估價: ['權利變換', '共同負擔', '更新後價值', '分回'],
    容積移轉制度: ['容積移轉', '容移', '容積代金', '容積銀行'],
    容積移轉估價: ['容積代金', '容積移轉'],
    都市計畫法: ['都市計畫', '通盤檢討', '細部計畫', '主要計畫', '變更都市計畫', '容積率', '使用分區', 'TOD', '都計'],
    國土計畫法: ['國土計畫', '國土功能分區', '國土法'],
    土地徵收與區段徵收: ['區段徵收', '徵收', '協議價購', '抵價地', '市價補償'],
    市地重劃與農地重劃: ['市地重劃', '自辦重劃', '重劃會', '抵費地'],
    公有土地與國有財產: ['國有財產', '國產署', '國有地', '公有地', '設定地上權', '地上權招標', '標售', '招商'],
    地上權與租金估價計算: ['設定地上權', '地上權案', '權利金'],
    住宅法與社會住宅: ['住宅法', '社會住宅', '社宅', '包租代管', '租金補貼'],
    農業發展條例與農地: ['農地', '農舍', '農業發展條例', '農業用地'],
    不動產證券化與投資組合: ['REIT', '不動產證券化', '不動產投資信託', '基金'],
    擔保品與法拍估價: ['法拍', '拍賣', '擔保品', '鑑價'],
    國際估價準則與公允價值: ['IFRS', '公允價值', '投資性不動產', '國際估價準則', 'IVS'],
    大量估價與自動估價模型: ['自動估價', 'AVM', '大量估價', 'AI 估價'],
    估價倫理與公報: ['公報', '估價師公會', '估價師全聯會'],
    不動產估價師法: ['估價師法', '估價助理員'],
    不動產經紀業與交易安全: ['預售屋', '定型化契約', '經紀業', '仲介', '代銷', '不動產說明書', '消費糾紛'],
    消費者保護與不動產交易: ['消費糾紛', '定型化契約', '履約保證', '消保'],
    公寓大廈管理條例: ['公寓大廈', '管委會', '區分所有'],
    都市經濟與都市化: ['捷運', '通車', '軌道', '高鐵', 'TOD', '科學園區', '園區', '設廠', '重大建設'],
    人口結構與長期需求: ['人口', '少子化', '高齡', '出生數', '家戶'],
    土地開發分析法: ['營建成本', '營造工程物價', '造價', '土地開發分析', '缺工'],
    成本法與折舊: ['營造工程物價', '營建成本', '造價', '營造施工費'],
    特殊不動產估價: ['工業地', '廠辦', '廠房', '旅館', '商辦', '工業用地', '物流'],
    土地使用管制之經濟分析: ['容積率', '土地使用管制', '開發許可', '使用分區'],
    不動產瑕疵與特殊狀況: ['海砂屋', '凶宅', '土壤液化', '土壤污染', '淹水', '斷層'],
  };
  const GENERIC = /^(土地使用|政策|利率|人口|開發|重建|登記|租金|容積|住宅|供給|需求|房價|預期|管制|環境|循環|案例|業務|公會|事務所|出租|貸款|增值|回饋|補償|會計|金融|變更|分區|居住|工業|處分|買賣|租賃|風險|機率|情境|現值|折現|複利|年金|槓桿|融資|週期|通膨|景氣|總體|投機|基本面|重劃|徵收|古蹟|保育|規約|公業|占有|登記制度|執業|罰則|開業|估價師|法院|拍賣|抵押|鑑價|底價|廠房|商場|基金)$/;

  // topics：本站的考點（id、subject_id、name、keywords）。回傳比對函式，輸入一則快訊，輸出最相關的考點（最多 3 個）。
  function makeMatcher(topics) {
    const table = topics.map((t) => {
      const own = String(t.keywords || '').split(/[,，、]/).map((k) => k.trim()).filter((k) => k.length >= 2 && !GENERIC.test(k) && !/^第?\d+條?$/.test(k) && !/^[A-Za-z]{1,3}$/.test(k));
      return { topic: t, terms: [...new Set([...own, ...(NEWS_TERMS[t.name] || [])])] };
    });
    return (b) => {
      const text = `${b.tag || ''}　${b.t || ''}　${b.s || ''}`;
      const head = `${b.tag || ''}　${b.t || ''}`;
      const hits = [];
      for (const { topic, terms } of table) {
        let score = 0; const found = [];
        for (const k of terms) {
          if (!text.includes(k)) continue;
          found.push(k); score += (head.includes(k) ? 2 : 1) * (k.length >= 4 ? 1.5 : 1);
        }
        if (score >= 2) hits.push({ id: topic.id, subject_id: topic.subject_id, name: topic.name, score, terms: found });
      }
      return hits.sort((a, c) => c.score - a.score).slice(0, 3);
    };
  }

  const api = { parseLiteral, parseDaily, makeMatcher };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Isle = api;
})(typeof window !== 'undefined' ? window : globalThis);
