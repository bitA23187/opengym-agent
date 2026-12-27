import { z } from 'zod';
import { searchCatalogue, exerciseById, normalizeExerciseName as norm } from './catalogue.js';
import { describeSets } from './set-text.js';

const MAX_QUERIES = 20;
const BATCH_LIMIT = 4;
const SINGLE_LIMIT = 8;

// Everyday gym names the catalogue translation does not contain, most common variant first.
const COLLOQUIAL = new Map([
  [['三头下压', '绳索三头下压', '三头肌下压', '龙门架下压', '龙门架三头下压'], ['0241', '0200', '0201']],
  [['倒蹬', '倒蹬机', '腿举', '腿举机', '腿推', '蹬腿', '45度倒蹬'], ['0739', '2267']],
  [['龙门架夹胸', '绳索夹胸', '夹胸', '龙门架飞鸟'], ['8141', '0227', '1270', '0179']],
  [['蝴蝶机', '蝴蝶机夹胸', '器械夹胸', '坐姿夹胸'], ['1030', '0596']],
  [['器械推胸', '坐姿推胸', '推胸机', '坐姿器械推胸'], ['0576', '0577', '10671']],
  [['史密斯卧推', '史密斯平板卧推', '史密斯推胸'], ['0748']],
  [['上斜史密斯卧推', '史密斯上斜卧推'], ['0757']],
  [['坐姿推肩', '推肩', '哑铃推肩', '哑铃坐姿推肩', '坐姿哑铃推肩', '哑铃推举'], ['0405', '0426', '1454']],
  [['器械推肩', '推肩机', '坐姿器械推肩'], ['1454', '0603']],
  [['杠铃推肩', '杠铃推举'], ['0091']],
  [['腿弯举', '俯卧腿弯举', '器械腿弯举', '勾腿'], ['0586', '0599']],
  [['坐姿腿弯举', '坐姿勾腿'], ['0599']],
  [['腿屈伸', '腿伸展', '坐姿腿屈伸', '踢腿机'], ['0585']],
  [['直臂下压', '绳索直臂下压', '直臂下拉'], ['0238']],
  [['杠铃划船', '俯身划船', '俯身杠铃划船'], ['0027', '0118']],
  [['双杠臂屈伸', '双杠', '臂屈伸'], ['0251']],
  [['反向飞鸟', '蝴蝶机反向飞鸟', '反向蝴蝶机', '后束飞鸟', '器械反向飞鸟'], ['0602', '0383']],
  [['侧平举', '哑铃侧平举'], ['0334', '0178']],
  [['绳索侧平举', '龙门架侧平举'], ['0178']],
  [['罗马尼亚硬拉', '罗马尼亚', 'rdl'], ['0085', '1459']],
  [['硬拉', '传统硬拉', '杠铃硬拉'], ['0032']],
  [['深蹲', '杠铃深蹲', '颈后深蹲'], ['0043']],
  [['卧推', '平板卧推', '平板杠铃卧推'], ['0025']],
  [['牧师凳弯举', '牧师凳'], ['0070', '0372', '0592']],
  [['山羊挺身', '罗马椅挺身', '挺身'], ['0489']],
  [['站姿提踵', '器械站姿提踵'], ['0605', '1373']],
  [['坐姿提踵'], ['0594']],
  [['提踵'], ['0605', '0594', '1373']],
  [['髋外展', '坐姿髋外展', '腿外展'], ['0597']],
  [['髋内收', '坐姿髋内收', '腿内收'], ['0598']],
  [['卷腹'], ['0274']],
  [['高位下拉', '宽握高位下拉', '宽握下拉'], ['0150', '2330', '0198']],
  [['反手下拉', '反握下拉', '反手高位下拉'], ['0245']],
  [['坐姿划船', '绳索划船'], ['0861', '1350']],
  [['T杠划船', 'T把划船'], ['0606']],
  [['臀推', '臀冲', '臀桥机'], ['1060', '2072']],
  [['哈克深蹲', '哈克机', '哈克'], ['0743', '5516', '0046']],
  [['保加利亚', '保加利亚分腿蹲', '保加利亚蹲'], ['2290', '0410']],
  [['箭步蹲', '弓步蹲', '弓箭步'], ['0336', '0054']],
  [['悬垂举腿', '悬垂抬腿', '举腿'], ['0472']],
  [['过头臂屈伸', '颈后臂屈伸', '过顶臂屈伸'], ['0194', '0430']],
  [['仰卧臂屈伸', '碎颅者'], ['0060', '0061']],
  [['哑铃弯举', '哑铃二头弯举'], ['0294']],
  [['杠铃弯举', '杠铃二头弯举'], ['0031', '0447']],
  [['锤式弯举', '锤式'], ['0313']],
  [['飞鸟', '哑铃飞鸟', '平板飞鸟'], ['0308']],
  [['前平举', '哑铃前平举'], ['0310']],
  [['耸肩'], ['0406', '0095']],
  [['辅助引体', '辅助引体向上'], ['0017', '0015']],
  [['跑步机', '跑步机跑步', '跑步'], ['0684', '2197', '0685']],
  [['爬坡', '跑步机爬坡', '坡度走'], ['3666']],
  [['椭圆机', '椭圆仪'], ['2141']],
  [['划船机'], ['1161']],
  [['爬楼机', '楼梯机', '登山机'], ['2311']],
  [['动感单车', '骑车', '单车'], ['2138', '3893']],
].flatMap(([aliases, ids]) => aliases.map(alias => [norm(alias), ids])));

export const exerciseLookupShape = {
  query: z.string().trim().min(1).max(120).optional().describe('One CN/EN name or alias, e.g. 杠铃卧推.'),
  queries: z.array(z.string().trim().min(1).max(120)).min(1).max(MAX_QUERIES).optional()
    .describe('All exercise names from one workout, in order; prefer over repeated calls.'),
  equipment: z.string().max(50).optional().describe('Equipment, e.g. barbell (query only).'),
  limit: z.number().int().min(1).max(15).optional().describe('Candidates per name (default 8, batch 4).'),
  include_archived: z.boolean().default(false).describe('Include archived custom exercises.'),
};

// Newest first, so the first appearance of an exercise is its latest performance.
export function exerciseHistory(state) {
  const history = new Map();
  for (const workout of [...(state.workouts || [])].reverse()) {
    for (const entry of workout?.entries || []) {
      const sets = (entry.sets || []).filter(set => set?.done !== false);
      if (!sets.length) continue;
      const known = history.get(entry.id);
      if (known) known.times++;
      else history.set(entry.id, { times: 1, date: workout.d, sets });
    }
  }
  return history;
}

function performance(record, unit) {
  return {
    date: record.date,
    times: record.times,
    sets: describeSets(record.sets, unit)
      .map(run => (run.to > run.from ? `${run.to - run.from + 1} sets of ${run.text}` : run.text))
      .join('; '),
  };
}

const MIN_COVERAGE = 0.6;

// Dictation reorders words and swaps homophones, so compare characters when no name contains the query.
function approximate(query, state, includeArchived) {
  const chars = [...norm(query)];
  const wanted = [...new Set(chars)];
  if (wanted.length < 3 || !wanted.every(ch => /\p{Script=Han}/u.test(ch))) return [];
  const pairs = chars.slice(1).map((ch, i) => chars[i] + ch);
  return searchCatalogue('', undefined, Infinity, state, includeArchived).candidates
    .map(candidate => {
      const name = norm(candidate.name_zh);
      const coverage = wanted.filter(ch => name.includes(ch)).length / wanted.length;
      return { candidate, coverage, pairs: pairs.filter(pair => name.includes(pair)).length, length: name.length };
    })
    .filter(hit => hit.coverage >= MIN_COVERAGE && hit.pairs > 0)
    .sort((a, b) => b.coverage - a.coverage || b.pairs - a.pairs || a.length - b.length)
    .map(hit => hit.candidate);
}

function lookup(query, equipment, limit, state, history, includeArchived) {
  const found = searchCatalogue(query, equipment, Infinity, state, includeArchived);
  const colloquial = (COLLOQUIAL.get(norm(query)) || [])
    .map(id => exerciseById(id))
    .filter(view => view && (!equipment || view.equipment === equipment.toLowerCase()));
  // The catalogue calls the bodyweight variant plain 臀推; in a gym log that name means the barbell lift.
  const own = found.candidates.filter(view =>
    view.source === 'custom' && [view.name_zh, ...view.aliases].some(name => norm(name) === norm(query)));
  const builtin = found.requires_disambiguation || colloquial.length ? null : found.candidates[0].exercise_id;
  const exact = own.length === 1 ? own[0].exercise_id : builtin;
  const direct = [...new Map([...colloquial, ...found.candidates].map(view => [view.exercise_id, view])).values()];
  const pool = direct.length ? direct : approximate(query, state, includeArchived);
  const times = view => history.get(view.exercise_id)?.times || 0;
  const ranked = pool
    .map((view, i) => ({ view, score: (view.exercise_id === exact ? 1000 : 0) + Math.min(times(view), 50) * 10 - i / pool.length }))
    .sort((a, b) => b.score - a.score)
    .map(({ view }) => view);
  // A name is settled by an exact match, a single known meaning, or one clearly habitual variant.
  const [first, second] = ranked;
  const habitual = first && times(first) >= 2 && times(first) >= 3 * (second ? times(second) : 0) ? first.exercise_id : null;
  const suggested = exact || habitual || (colloquial.length === 1 ? colloquial[0].exercise_id : null);
  return {
    query,
    equipment: found.equipment,
    total: direct.length,
    match: exact ? 'exact' : colloquial.length ? 'colloquial' : direct.length ? 'name' : pool.length ? 'approximate' : 'none',
    suggested_exercise_id: suggested,
    requires_disambiguation: !suggested,
    candidates: ranked.slice(0, limit),
  };
}

const RULES =
  'Use suggested_exercise_id when it fits the wording. Otherwise pick the candidate whose last_logged matches the reported equipment and load, ' +
  'or ask about equipment, angle and unilateral variant; never invent IDs. ' +
  'A large jump from last_logged or a changed unit in dictated text is a likely transcription error to confirm.';

export function lookupExercises(input, state, { withHistory }) {
  const { query, queries, equipment, limit, include_archived } = input;
  if (!query === !queries) throw Error('Provide either query or queries.');
  const history = withHistory ? exerciseHistory(state) : new Map();
  const unit = state.unit || 'kg';
  const logged = view => {
    const record = history.get(view.exercise_id);
    return record ? { last_logged: performance(record, unit) } : {};
  };
  if (query) {
    const result = lookup(query, equipment, limit || SINGLE_LIMIT, state, history, include_archived);
    return {
      ...result,
      instructions: RULES,
      custom_exercises_included: !!state.customEx,
      candidates: result.candidates.map(view => ({ ...view, ...logged(view) })),
    };
  }
  return {
    instructions: RULES,
    custom_exercises_included: !!state.customEx,
    results: queries.map(name => {
      const { total, equipment: _equipment, ...result } = lookup(name, undefined, limit || BATCH_LIMIT, state, history, include_archived);
      return {
        ...result,
        candidates: result.candidates.map(view => ({
          exercise_id: view.exercise_id,
          name_zh: view.name_zh,
          equipment: view.equipment,
          ...(view.supported_modes.includes('reps') ? {} : { supported_modes: view.supported_modes }),
          ...logged(view),
        })),
      };
    }),
  };
}
