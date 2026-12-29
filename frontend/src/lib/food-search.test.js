import { describe, expect, it } from 'vitest'
import { foodSearch } from './food-search.js'
import { cleanFood, foodItem, foodList } from './foods.js'

const foods = {
  greek: { name: '裸酸奶 0蔗糖 希腊式浓缩风味发酵乳', brand: '简爱' },
  original: { name: '希腊式酸奶 原味', brand: '光明' },
  plain: { name: '酸奶', brand: '蒙牛' },
  cheese: { name: '半熟芝士', brand: '好利来' },
  fresh: { name: '高钙低脂鲜牛奶', brand: '味全' },
  cola: { name: '可乐', brand: '可口' },
  zero: { name: '无糖可乐', brand: '可口' },
  pepsi: { name: '可乐', brand: '百事' },
  whey: { name: '乳清蛋白粉 双重巧克力', brand: 'Optimum Nutrition', aliases: ['ON 蛋白粉'] },
  oat: { name: 'Oat drink, barista', brand: 'Oatly' },
  ham: { name: 'Ham' },
}
const search = foodSearch(Object.entries(foods).map(([id, food]) => ({ id, ...food })))
const ids = query => search(query).map(({ food }) => food.id)
const best = query => {
  const [hit] = search(query)
  return hit ? [hit.food.id, hit.match] : null
}

describe('food search', () => {
  it.each([
    ['简爱酸奶', 'greek', 'name'],
    ['简爱希腊酸奶', 'greek', 'abbreviation'],
    ['on蛋白粉', 'whey', 'exact'],
    ['barista oat', 'oat', 'name'],
    ['味全鲜奶', 'fresh', 'abbreviation'],
    ['鲜奶', 'fresh', 'approximate'],
  ])('finds a long label name by its short form %s', (query, id, match) => {
    expect(best(query)).toEqual([id, match])
  })

  it('finds a food saved under a short name by the full name on the label', () => {
    expect(best('好利来北海道半熟厚乳芝士')).toEqual(['cheese', 'abbreviation'])
  })

  it('takes a brand in any position and leaves out other brands', () => {
    expect(ids('希腊酸奶光明')).toEqual(['original'])
    expect(ids('光明 酸奶')).toEqual(['original'])
    expect(ids('可口可乐')).toEqual(['cola', 'zero'])
    expect(ids('蒙牛牛奶')).toEqual([])
  })

  it('offers a saved name inside the wording only when nothing is clearer, the closest first', () => {
    expect(best('可乐一罐')).toEqual(['cola', 'partial'])
    expect(ids('无糖可乐一罐').slice(0, 3)).toEqual(['zero', 'cola', 'pepsi'])
    expect(ids('希腊酸奶')).toEqual(['original', 'greek'])
  })

  it('marks a misheard name as approximate and leaves unrelated names out', () => {
    expect(search('希蜡式酸奶').find(({ food }) => food.id === 'original').match).toBe('approximate')
    for (const query of ['牛腩', '鸡蛋', 'hamburger', '%']) expect(ids(query)).toEqual([])
  })
})

describe('food aliases', () => {
  const input = { name: 'Label name', basis: { quantity: 100, unit: 'g' }, nutrients: { calories: 90 } }

  it('are trimmed, unique and separate from the name', () => {
    expect(cleanFood({ ...input, aliases: [' Short ', 'short', 'label name', ''] }).aliases).toEqual(['Short'])
    expect(cleanFood({ ...input, aliases: ['Label name'] })).not.toHaveProperty('aliases')
    expect(() => cleanFood({ ...input, aliases: ['x'.repeat(121)] })).toThrow('aliases')
  })

  it('find the food in the library but stay out of meal snapshots', () => {
    const food = { ...cleanFood({ ...input, aliases: ['Short'] }), _ts: Date.now() }
    expect(foodList({ foods: { a: food } }, { query: 'short' }).map(f => f.id)).toEqual(['a'])
    expect(foodItem({ item_id: 'i', quantity: 100, unit: 'g' }, food).food_snapshot).not.toHaveProperty('aliases')
  })
})
