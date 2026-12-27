import {describe,it,expect} from 'vitest'
import {putFood,foodItem,itemTotals} from './foods.js'
import {putMeal,nutritionDay,nutritionOverview,addedSugarLimit} from './nutrition.js'
import {mergeStates,stampChange} from './sync-merge.js'
const food={name:'Protein powder',source:'Label',preparation:'as_sold',basis:{quantity:100,unit:'g'},nutrients:{calories:380,protein:80},servings:[{id:'scoop',name:'Scoop',quantity:30,unit:'g'}]}
it('scales added sugars, retains historical values and averages complete records including zero',()=>{
 const S={}
 putFood(S,'powder',{...food,nutrients:{...food.nutrients,carbs:15,added_sugar:10}},10)
 const known=foodItem({item_id:'known',food_id:'powder',quantity:2,unit:'serving',serving_id:'scoop'},S.foods.powder)
 const unknown=foodItem({item_id:'unknown',quantity:100,unit:'g'},food)
 putMeal(S,'mixed',{date:'2026-10-20',meal:'Snack',items:[known,unknown]},20)
 putMeal(S,'zero',{date:'2026-10-21',meal:'Daily total',added_sugar:0},21)
 S.nutritionEntries.legacy={date:'2026-10-22',meal:'Snack',carbs:30}
 putFood(S,'powder',{...food,nutrients:{...food.nutrients,carbs:15,added_sugar:0}},30)
 expect(nutritionDay(S,'2026-10-20').totals.added_sugar).toEqual({value:6,known:false})
 expect(nutritionDay(S,'2026-10-21').totals.added_sugar).toEqual({value:0,known:true})
 expect(nutritionDay(S,'2026-10-22').totals.added_sugar).toEqual({value:null,known:false})
 expect(nutritionOverview(S,'2026-10-22').averages.added_sugar).toEqual({value:0,days:1})
 expect(()=>putMeal(S,'invalid',{date:'2026-10-23',meal:'Snack',carbs:4,added_sugar:5})).toThrow('Added sugars cannot exceed total carbohydrates.')
 expect(addedSugarLimit()).toMatchObject({grams:50})
 expect(addedSugarLimit({calories:2200})).toEqual({grams:55,source:'energy_goal'})
 expect(addedSugarLimit({calories:2200,added_sugar:0})).toEqual({grams:0,source:'custom'})
})
describe('food library and meal items',()=>{
 it('preserves label snapshots and unknown nutrients across food edits and independent device sync',()=>{
  const s={foods:{},nutritionEntries:{},workouts:[],routines:[]};putFood(s,'powder',food,10)
  const item=foodItem({item_id:'i',food_id:'powder',quantity:2,unit:'serving',serving_id:'scoop'},s.foods.powder)
  expect(item.nutrients.protein).toBe(48);expect(item.nutrients.carbs).toBeNull()
  putMeal(s,'meal',{date:'2026-10-20',meal:'Snack',source:'Label',items:[item],eaten_at:'2026-10-21T00:30:00+08:00'},20)
  const before=structuredClone(s),after=structuredClone(s);putFood(after,'powder',{...food,nutrients:{protein:75}},30);stampChange(before,after,30)
  const merged=mergeStates(before,after);expect(merged.foods.powder.nutrients.protein).toBe(75);expect(merged.nutritionEntries.meal.protein).toBe(48);expect(nutritionDay(merged,'2026-10-20').meals[0].eaten_at).toContain('2026-10-21')
 })
 it('rejects inferred unit and preparation conversions, preserves entirely unknown snapshots',()=>{
  expect(()=>foodItem({item_id:'i',quantity:100,unit:'ml'},food)).toThrow(/units/)
  const unknown=foodItem({item_id:'u',quantity:50,unit:'g'},{...food,nutrients:{}});expect(itemTotals([unknown]).calories).toBeNull()
 })
 it('sums known alcohol, keeps completeness distinct, and recovers legacy meals on read',()=>{
  const beer=foodItem({item_id:'beer',quantity:1,unit:'g'},{...food,basis:{quantity:1,unit:'g'},nutrients:{calories:100,protein:1,carbs:2,fat:0,alcohol:30.377}})
  const unknown=foodItem({item_id:'other',quantity:1,unit:'g'},{...food,basis:{quantity:1,unit:'g'},nutrients:{calories:50,protein:2,carbs:3,fat:1}})
  const zero=foodItem({item_id:'zero',quantity:1,unit:'g'},{...food,basis:{quantity:1,unit:'g'},nutrients:{alcohol:0}})
  const s={nutritionEntries:{}};putMeal(s,'a',{date:'2026-10-20',meal:'Snack',source:'Label',items:[beer,unknown],alcohol:99},1)
  expect(s.nutritionEntries.a.alcohol).toBe(30.4)
  s.nutritionEntries.a.alcohol=null
  const before=structuredClone(s),day=nutritionDay(s,'2026-10-20')
  expect(day.meals[0].alcohol).toBe(30.4);expect(day.totals.alcohol).toEqual({value:30.4,known:true});expect(s).toEqual(before)
  expect(nutritionDay({nutritionEntries:{a:{...s.nutritionEntries.a,items:[beer,zero]}}},'2026-10-20').totals.alcohol).toEqual({value:30.4,known:true})
  const unknownBeer=foodItem({item_id:'unknown-beer',quantity:1,unit:'g'},{...food,name:'Unlisted drink',alcohol_unknown:true,basis:{quantity:1,unit:'g'},nutrients:{}})
  expect(nutritionDay({nutritionEntries:{a:{...s.nutritionEntries.a,items:[beer,unknownBeer]}}},'2026-10-20').totals.alcohol).toEqual({value:30.4,known:false})
  expect(nutritionDay({nutritionEntries:{a:{date:'2026-10-20',meal:'Snack',description:'Unlisted drink',alcohol_unknown:true,alcohol:null}}},'2026-10-20').totals.alcohol).toEqual({value:null,known:false})
  expect(itemTotals([unknown,zero]).alcohol).toBe(0);expect(itemTotals([unknown]).alcohol).toBeNull()
 })
})

describe('six-month automatic archiving',()=>{
 const now=Date.parse('2026-10-28T12:00:00Z')
 const old=Date.parse('2026-01-01T12:00:00Z')
 it('archives inactive foods but retains recent use, recent edits and undated legacy foods',async()=>{
  const {foodList}=await import('./foods.js')
  const s={foods:{old:{...food,_ts:old},used:{...food,_ts:old},edited:{...food,_ts:now},legacy:food},nutritionEntries:{recent:{date:'2026-10-20',items:[{food_id:'used'}]}}}
  expect(foodList(s,{now}).map(f=>f.id).sort()).toEqual(['edited','legacy','used'])
  expect(foodList(s,{now,include_archived:true}).find(f=>f.id==='old').archived).toBe(true)
  expect(s.foods.old.archived).toBeUndefined()
  putFood(s,'old',{...s.foods.old,archived:false},now)
  expect(foodList(s,{now}).map(f=>f.id)).toContain('old')
 })
 it('uses eating dates rather than the time an old meal was edited; tombstones do not retain foods',async()=>{
  const {foodList}=await import('./foods.js')
  const s={foods:{old:{...food,_ts:old}},nutritionEntries:{historic:{date:'2026-02-01',_ts:now,items:[{food_id:'old'}]},deleted:{_ts:now}}}
  expect(foodList(s,{now})).toHaveLength(0)
 })
 it('clamps six calendar months at month ends',async()=>{
  const {foodList}=await import('./foods.js')
  const s={foods:{before:{...food,_ts:Date.parse('2026-02-28T12:00:00Z')},after:{...food,_ts:Date.parse('2026-03-01T12:00:00Z')}}}
  expect(foodList(s,{now:Date.parse('2026-08-31T12:00:00Z')}).map(f=>f.id)).toEqual(['after'])
 })
})
