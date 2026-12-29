// @vitest-environment happy-dom
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {beforeEach,afterEach,it,expect,vi} from 'vitest'
import Nutrition, {mealSheet} from './Nutrition.jsx'
import {NutritionTotals} from '../components/NutritionSummary.jsx'
import {NutritionTodayCard, NutritionWeekCard} from '../components/NutritionCards.jsx'
import {useStore} from '../store/useStore.js'
import {useUI} from '../store/useUI.js'
import {_setLangState} from '../lib/i18n-core.js'
import zh from '../locales/zh.js'
import {todayISO} from '../lib/format.js'
import {nutritionToday, nutritionDay} from '../lib/nutrition.js'
import {foodItem} from '../lib/foods.js'
import {confirmSheet} from '../sheets.jsx'
vi.mock('react-router-dom',()=>({useNavigate:()=>vi.fn(),useLocation:()=>({state:null})}))
vi.mock('../sheets.jsx',()=>({confirmSheet:vi.fn(),menuSheet:vi.fn()}))
let host,root,original,open
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date(2026,10,5,12));globalThis.IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.append(host);root=createRoot(host);original=useStore.getState().S;useStore.setState({S:{...original,nutritionEntries:{},nutritionDays:{},nutritionGoals:{}},user:null});open=vi.spyOn(useUI.getState(),'openSheet').mockImplementation(fn=>act(()=>root.render(fn(()=>{}))));_setLangState('en',{})})
afterEach(()=>{act(()=>root.unmount());host.remove();open.mockRestore();useStore.setState({S:original});_setLangState('en',{});vi.useRealTimers()})
function enter(label,value){const field=host.querySelector(`input[aria-label="${label}"]`)||[...host.querySelectorAll('label')].find(e=>e.textContent.startsWith(label)).querySelector('input');act(()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}))})}
it('Chinese meal choices retain stable stored values; cancel never submits',()=>{
 _setLangState('zh',zh);act(()=>mealSheet('2026-10-23'));
 const select=host.querySelector('select');expect([...select.options].find(o=>o.textContent==='午餐').value).toBe('Lunch');
 expect([...host.querySelectorAll('button')].find(b=>b.textContent==='取消').type).toBe('button');
 expect([...host.querySelectorAll('button')].find(b=>b.textContent==='保存').type).toBe('submit');
})
it('saves a meal with only known calories and preserves unknown macro/alcohol values',()=>{
 act(()=>mealSheet('2026-10-23'));enter('Calories','500');
 act(()=>host.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
 const entries=Object.values(useStore.getState().S.nutritionEntries);expect(entries).toHaveLength(1);expect(entries[0]).toMatchObject({date:'2026-10-23',calories:500,protein:null,fat:null,alcohol:null});
})
const fixtureMeal = (values = {}) => ({date:todayISO(),meal:'Lunch',calories:600,protein:30,carbs:70,fat:null,alcohol:0,_ts:1,...values})
const yesterday='2026-11-04'
const openMeal=(index=0)=>act(()=>host.querySelectorAll('.meal-row')[index].click())
const press=label=>act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent===label).click())
const mealBars=()=>[...host.querySelectorAll('.meal-row')].map(row=>[row.querySelector('.meal-name').firstChild.textContent,row.querySelector('.macro-bar').style.width])
const figures=scope=>[...host.querySelector(scope).querySelectorAll('.macro-figures dd')].map(e=>e.textContent)
const macros=()=>[...host.querySelectorAll('.nutrition-macros dd')].map(e=>e.textContent)
const segments=bar=>[...bar.querySelectorAll('.macro-bar > *')].map(e=>[e.className,Number(e.style.flexGrow)])
it('shows a meal as a bar with its foods, and its table, facts and actions in the sheet',()=>{
 const item=foodItem({item_id:'rice',quantity:1.5,unit:'serving',serving_id:'bowl'},{
  name:'Rice',basis:{quantity:100,unit:'g'},nutrients:{protein:3,carbs:25,fat:0},preparation:'cooked',source:'Label',
  servings:[{id:'bowl',name:'bowl',quantity:200,unit:'g'}],
 })
 const tofu=foodItem({item_id:'tofu',quantity:200,unit:'g'},{
  name:'Tofu',basis:{quantity:100,unit:'g'},nutrients:{calories:120.6,protein:12,carbs:2,fat:7},preparation:'as_sold',source:'Label',servings:[],
 })
 const S=useStore.getState().S
 useStore.setState({S:{...S,nutritionEntries:{a:fixtureMeal({calories:1131.4,protein:81.4,carbs:108.5,fat:40.7,time:'12:00',eaten_at:todayISO()+'T12:05:00+08:00',description:'Weighed after cooking.',source:'Label',items:[item,tofu]})}}})
 act(()=>root.render(<Nutrition/>))
 const meal=host.querySelector('.meal-row')
 expect(meal.querySelector('.meal-name').textContent).toBe('Lunch 12:05')
 expect(meal.querySelector('time').dateTime).toBe(todayISO()+'T12:05:00+08:00')
 expect(meal.querySelector('.meal-energy').textContent).toBe('1,131')
 expect(meal.querySelector('.meal-eaten').textContent).toBe('Rice 1.5 bowl · Tofu 200 g')
 expect(meal.textContent).not.toContain('Weighed after cooking.')
 openMeal()
 expect(figures('.meal-details')).toEqual(['81 g','109 g','41 g'])
 expect([...host.querySelectorAll('.meal-table tbody tr')].map(row=>[...row.cells].map(cell=>cell.textContent))).toEqual([
  ['Rice1.5 bowl','–','9','75','0'],
  ['Tofu200 g','241','24','4','14'],
 ])
 const more=host.querySelector('.meal-more')
 expect(more.open).toBe(false)
 expect(more.querySelector('.meal-description').textContent).toBe('Weighed after cooking.')
 expect(more.querySelector('.meal-facts').textContent).toContain('Nutrition label')
 expect(host.querySelectorAll('.meal-description')).toHaveLength(1)
})
it('shows the description of a meal without foods, on its row and in its sheet',()=>{
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal({description:'Rice and tofu'})}}})
 act(()=>root.render(<Nutrition/>))
 expect(host.querySelector('.meal-eaten').textContent).toBe('Rice and tofu')
 expect(host.querySelector('.meal-energy').textContent).toBe('600')
 openMeal()
 expect(host.querySelector('.meal-details > .meal-description').textContent).toBe('Rice and tofu')
 expect(host.querySelector('.meal-more .meal-description')).toBeNull()
 expect(host.querySelector('.meal-table')).toBeNull()
 expect(figures('.meal-details')).toEqual(['30 g','70 g','– g'])
})
it('lists the meals of a day as they were eaten, with bars in proportion to their energy',()=>{
 const at=clock=>todayISO()+'T'+clock+':00+08:00'
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{
  a:fixtureMeal({meal:'Dinner',calories:800,eaten_at:at('19:10')}),b:fixtureMeal({meal:'Snack',calories:200,eaten_at:at('10:30')}),
  c:fixtureMeal({meal:'Breakfast',calories:400,eaten_at:at('08:05')}),
 }}})
 for(const view of [<NutritionTodayCard/>,<Nutrition/>]) {
  act(()=>root.render(view))
  expect(mealBars()).toEqual([['Breakfast','50%'],['Snack','25%'],['Dinner','100%']])
 }
})
it('splits a bar by the energy of the recorded macronutrients',()=>{
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal({protein:30,carbs:70,fat:10})}}})
 act(()=>root.render(<NutritionTodayCard/>))
 expect(segments(host.querySelector('.meal-row'))).toEqual([['nutrition-protein',120],['nutrition-carbs',280],['nutrition-fat',90]])
})
it('leaves out the parts of a short bar that would be slivers',()=>{
 const snack=fixtureMeal({meal:'Snack',time:'10:00',calories:100,protein:20,carbs:2,fat:1})
 const show=nutritionEntries=>{
  useStore.setState({S:{...useStore.getState().S,nutritionEntries}})
  act(()=>root.render(<NutritionTodayCard/>))
  return segments(host.querySelector('.meal-row')).map(([name])=>name)
 }
 expect(show({a:snack,b:fixtureMeal({meal:'Dinner',calories:1000,time:'19:00'})})).toEqual(['nutrition-protein'])
 expect(show({a:snack})).toEqual(['nutrition-protein','nutrition-carbs','nutrition-fat'])
})
it('a meal opened from Home has its details but no editing',()=>{
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal()}}})
 act(()=>root.render(<NutritionTodayCard/>));openMeal()
 expect(host.querySelector('.meal-details h3').textContent).toContain('Lunch')
 expect(host.querySelector('.meal-actions')).toBeNull()
})
it('home marks incomplete totals with a sign alone and never invents a target',()=>{
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal(),b:fixtureMeal({meal:'Snack',calories:null,protein:null,fat:12})},nutritionGoals:{}}})
 act(()=>root.render(<NutritionTodayCard/>))
 expect(host.querySelector('.nutrition-energy-number').textContent).toBe('≥600 kcal')
 expect(macros()).toEqual(['≥30 g','140 g','≥12 g'])
 expect(host.querySelector('.nutrition-summary progress')).toBeNull()
 expect(host.querySelector('.nutrition-energy-left')).toBeNull()
 expect(host.querySelector('.nutrition-trend-goal')).toBeNull()
 expect(host.querySelectorAll('.nutrition-trend-day')).toHaveLength(7)
})
it('each goal has a bar in its own colour, with the amount over it marked',()=>{
 const show=(calories,goals)=>act(()=>root.render(<NutritionTotals day={nutritionDay({nutritionEntries:{a:fixtureMeal({calories})}},todayISO())} goals={goals}/>))
 const bars=()=>[...host.querySelectorAll('.nutrition-goal-progress')].map(bar=>[bar.className.split(' ')[1],bar.querySelector('progress').value/bar.querySelector('progress').max,bar.querySelector('.nutrition-excess')?.style.width])
 show(500,{calories:2000,protein:100,carbs:56})
 expect(bars()).toEqual([['nutrition-calories',.25,undefined],['nutrition-protein',.3,undefined],['nutrition-carbs',1,'20%']])
 expect(host.querySelector('.nutrition-energy').textContent).toBe('500 / 2,000 kcal1,500 kcal below reference')
 expect(macros()).toEqual(['30 / 100 g','70 / 56 g','– g'])
 show(2500,{calories:2000})
 expect(bars()).toEqual([['nutrition-calories',1,'20%']])
 expect(host.querySelector('.nutrition-energy').textContent).toBe('2,500 / 2,000 kcal500 kcal above reference')
 show(2000,{calories:2000})
 expect(host.querySelector('.nutrition-energy-left').textContent).toBe('At reference goal')
})
it('a day of the week on Home shows that day in full, and today again after it left the week',()=>{
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal(),b:fixtureMeal({date:yesterday,meal:'Dinner',calories:900})}}})
 act(()=>root.render(<NutritionTodayCard/>))
 const day=()=>host.querySelector('.nutrition-today-card time').dateTime
 const picks=()=>[...host.querySelectorAll('.nutrition-trend-picks button')]
 expect(picks().map(b=>b.getAttribute('aria-pressed'))).toEqual(['false','false','false','false','false','false','true'])
 act(()=>picks()[5].click())
 expect(day()).toBe(yesterday)
 expect(host.querySelector('.nutrition-energy-number strong').textContent).toBe('900')
 expect(mealBars().map(([name])=>name)).toEqual(['Dinner'])
 expect(picks()[5].getAttribute('aria-pressed')).toBe('true')
 act(()=>picks()[4].click())
 expect(host.textContent).toContain('No intake recorded for this date.')
 vi.setSystemTime(new Date(2026,10,20,12));act(()=>window.dispatchEvent(new Event('focus')))
 expect(day()).toBe('2026-11-20')
})
it('marks the part of a day that went over the goal',()=>{
 useStore.setState({S:{...useStore.getState().S,nutritionGoals:{calories:600},nutritionEntries:{a:fixtureMeal(),b:fixtureMeal({date:yesterday,calories:800})}}})
 act(()=>root.render(<NutritionTodayCard/>))
 expect([...host.querySelectorAll('.nutrition-trend-bar')].map(bar=>bar.querySelector('.nutrition-excess')?.style.height)).toEqual(['25%',undefined])
})
it('stats averages recorded days without today and keeps missing days distinct',()=>{
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal({calories:200}),b:fixtureMeal({date:yesterday})}}})
 act(()=>root.render(<NutritionWeekCard/>))
 expect(host.querySelectorAll('.nutrition-trend-day')).toHaveLength(7)
 expect(host.querySelectorAll('.nutrition-trend-missing')).toHaveLength(5)
 expect(host.querySelector('.nutrition-energy-number strong').textContent).toBe('600')
 expect(host.querySelector('.nutrition-coverage').textContent).toBe('Average · without today1 / 6 recorded days')
})
it('names the days behind an average only when some are missing',()=>{
 const dates=['2026-10-30','2026-10-31','2026-11-01','2026-11-02','2026-11-03','2026-11-04']
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:Object.fromEntries(dates.map(date=>[date,fixtureMeal({date})]))}})
 act(()=>root.render(<NutritionWeekCard/>))
 expect(host.querySelector('.nutrition-coverage').textContent).toBe('Average · without today')
})
it('empty home states that nothing is recorded instead of presenting missing intake as zero',()=>{
 act(()=>root.render(<NutritionTodayCard/>))
 expect(host.textContent).toContain('No intake recorded for this date.')
 expect(host.querySelector('.nutrition-energy-number')).toBeNull()
 expect(host.querySelector('.nutrition-trend')).toBeNull()
})
it('home keeps the last seven days in view before today’s first meal is recorded',()=>{
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal({date:'2026-11-04'})}}})
 act(()=>root.render(<NutritionTodayCard/>))
 expect(host.textContent).toContain('No intake recorded for this date.')
 expect(host.querySelectorAll('.nutrition-trend-bar')).toHaveLength(1)
})
it('logs a meal for the selected day from the page header',()=>{
 act(()=>root.render(<Nutrition/>));enter('Date','2026-10-20')
 act(()=>host.querySelector('.hdr [aria-label="Log a meal"]').click())
 expect(host.querySelector('form input[type="date"]').value).toBe('2026-10-20')
})
it('nutrition details have no manual day-completion switch',()=>{
 act(()=>root.render(<Nutrition />));
 expect(host.querySelector('[role="switch"]')).toBeNull();
 expect([...host.querySelectorAll('label')].filter(e=>/complete|finish.*day/i.test(e.textContent))).toHaveLength(0);
});

it('Chinese nutrition views contain no day-completion language even with legacy flags',()=>{
 _setLangState('zh',zh);
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal()},nutritionDays:{[todayISO()]:{complete:false,_ts:2}}}});
 for(const view of [<NutritionTodayCard/>,<NutritionWeekCard/>,<Nutrition/>]) {
  act(()=>root.render(view));
  expect(host.textContent).not.toMatch(/完整记录|尚未记完|已记完|未完成|完整日/);
  expect(host.innerHTML).not.toContain('Incomplete day');
 }
});

it('orders intake with its meals, food library and trends, with visible range and nutrient buttons',()=>{
 act(()=>root.render(<Nutrition/>))
 const sections=host.querySelectorAll('section.card')
 expect(sections[0].getAttribute('aria-label')).toBe('Recorded intake')
 expect(sections[1].textContent).toContain('Food library')
 expect(sections[2].textContent).toContain('Intake trend')
 const ranges=host.querySelector('[aria-label="Date range"]')
 const year=[...ranges.querySelectorAll('button')].find(b=>b.textContent==='365 days')
 act(()=>year.click())
 expect(year.getAttribute('aria-pressed')).toBe('true')
 const protein=[...host.querySelector('[aria-label="Nutrient"]').querySelectorAll('button')].find(b=>b.textContent==='Protein')
 act(()=>protein.click())
 expect(protein.getAttribute('aria-pressed')).toBe('true')
})
it('searches the food library in place, archived foods included, and names a miss',()=>{
 const saved=(name,extra)=>({name,basis:{quantity:100,unit:'g'},nutrients:{calories:90},preparation:'as_sold',servings:[],_ts:Date.now(),...extra})
 useStore.setState({S:{...useStore.getState().S,foods:{
  a:saved('裸酸奶 0蔗糖 希腊式浓缩风味发酵乳',{brand:'简爱'}),b:saved('希腊式酸奶',{brand:'光明',archived:true}),c:saved('米饭'),
 }}})
 act(()=>root.render(<Nutrition/>))
 const card=()=>host.querySelector('.food-search-card')
 const names=()=>[...card().querySelectorAll('.food-library-name')].map(e=>e.firstChild.textContent)
 expect(names()).toEqual([])
 enter('Search foods','希腊酸奶')
 expect(names()).toEqual(['希腊式酸奶','裸酸奶 0蔗糖 希腊式浓缩风味发酵乳'])
 expect(card().querySelector('.food-library-nutrients').textContent).toContain('Archived foods')
 enter('Search foods','牛腩')
 expect(card().textContent).toContain('No matching foods')
 act(()=>card().querySelector('[aria-label="Clear"]').click())
 expect(card().querySelector('.food-search-results')).toBeNull()
})
it('ends the longer trends on yesterday, while seven days keep today’s column',()=>{
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{
  a:fixtureMeal({calories:150}),b:fixtureMeal({date:yesterday,calories:2000}),c:fixtureMeal({date:'2026-10-06',calories:1000}),
 }}})
 act(()=>root.render(<Nutrition/>))
 expect(host.querySelectorAll('.nutrition-trend-bar')).toHaveLength(2)
 press('30 days')
 expect(host.querySelector('.chart-i polyline').getAttribute('points').split(' ')).toHaveLength(2)
 expect(host.querySelector('.nutrition-trend-summary').textContent).toBe('1,500 kcalAverage · without today2 / 30 recorded days')
})
it('edits and deletes a meal from its sheet',()=>{
 confirmSheet.mockClear()
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal({time:'12:30'})}}})
 act(()=>root.render(<Nutrition/>))
 openMeal();press('Delete')
 expect(confirmSheet).toHaveBeenCalledTimes(1)
 press('Edit')
 expect(host.querySelector('form input[type="date"]').value).toBe(todayISO())
})

it('keeps metric averages, units and range in sync', () => {
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{
  a:fixtureMeal({protein:500}),b:fixtureMeal({date:yesterday,protein:30}),
  c:fixtureMeal({date:'2026-10-26',protein:90,calories:1200}),d:fixtureMeal({date:'2026-11-03',protein:null,calories:200}),
 }}})
 act(()=>root.render(<Nutrition/>))
 const range=host.querySelector('[aria-label="Date range"]')
 expect([...range.querySelectorAll('button')].find(b=>b.textContent==='7 days').getAttribute('aria-pressed')).toBe('true')
 const protein=[...host.querySelector('[aria-label="Nutrient"]').querySelectorAll('button')].find(b=>b.textContent==='Protein')
 act(()=>protein.click())
 const summary=()=>host.querySelector('.nutrition-trend-summary')
 expect(summary().querySelector('.nutrition-energy-number').textContent).toBe('30 g')
 expect(summary().textContent).toContain('1 / 6')
 act(()=>[...range.querySelectorAll('button')].find(b=>b.textContent==='30 days').click())
 expect(summary().querySelector('.nutrition-energy-number').textContent).toBe('60 g')
 expect(summary().textContent).toContain('2 / 30')
 expect(host.querySelectorAll('.nutrition-trend-day')).toHaveLength(0)
 expect(host.querySelector('.chart-i')).not.toBeNull()
})
it('keeps both trend filters directly selectable',()=>{
 act(()=>root.render(<Nutrition/>))
 for(const [label,count] of [['Date range',4],['Nutrient',6]]) {
  const control=host.querySelector(`[aria-label="${label}"]`)
  expect(control.querySelectorAll('button')).toHaveLength(count)
  expect(control.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1)
 }
 expect(host.querySelector('.date-picker input[type="date"]')).not.toBeNull()
})
it('shows the added sugars lower bound, daily limit and trend coverage',()=>{
 const S=useStore.getState().S
 useStore.setState({S:{...S,nutritionGoals:{calories:2000},nutritionEntries:{
  a:fixtureMeal({added_sugar:28}),b:fixtureMeal({meal:'Snack'}),
  c:fixtureMeal({date:'2026-11-04',added_sugar:0}),
 }}})
 act(()=>root.render(<Nutrition/>))
 expect(host.querySelector('.nutrition-extras').textContent).toBe('Added sugars ≥28 / 50 g')
 act(()=>[...host.querySelectorAll('[aria-label="Nutrient"] button')].find(b=>b.textContent==='Added sugars').click())
 expect(host.querySelector('.nutrition-trend-summary').textContent).toContain('1 / 6 recorded days')
 expect(host.querySelector('.nutrition-trend-summary .nutrition-energy-number').textContent).toBe('0 g')
 expect([...host.querySelectorAll('.nutrition-trend-day')].at(-1).title).toContain('≥28 g')
 expect(host.querySelector('.nutrition-trend-reference').textContent).toBe('Daily limit 50 g')
})

it.each([[0,0],[14,0],[0,15],[14,60]])('names alcohol only when there was some and marks sugar past its limit (%s g alcohol, %s g added sugars)',(alcohol,addedSugars)=>{
 const S={nutritionEntries:{a:fixtureMeal({alcohol,added_sugar:addedSugars})}}
 act(()=>root.render(<NutritionTotals day={nutritionDay(S,todayISO())}/>))
 const [sugar,drinks]=host.querySelectorAll('.nutrition-extras > span')
 expect(sugar.textContent).toBe(`Added sugars ${addedSugars} / 50 g`)
 expect(sugar.dataset.over).toBe(addedSugars>50?'true':undefined)
 expect(drinks?.textContent).toBe(alcohol>0?`Alcohol ${alcohol} g`:undefined)
})

it('tracks each nutrient reference across ranges, preserves missing intake and skips alcohol', () => {
  useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal({date:yesterday,calories:2400,protein:120,carbs:200,fat:80})},nutritionGoals:{calories:2000,protein:100,carbs:250,fat:60,alcohol:10}}})
  act(()=>root.render(<Nutrition/>))
  for (const [name,goal] of [['Calories',2000],['Protein',100],['Carbohydrates',250],['Fat',60]]) {
    act(()=>[...host.querySelector('[aria-label="Nutrient"]').querySelectorAll('button')].find(b=>b.textContent===name).click())
    expect(host.querySelector('.nutrition-trend-reference').textContent).toContain(goal.toLocaleString())
    expect(host.querySelectorAll('.nutrition-trend-goal')).toHaveLength(1)
    expect(host.querySelectorAll('.nutrition-trend-missing')).toHaveLength(6)
    act(()=>[...host.querySelector('[aria-label="Date range"]').querySelectorAll('button')].find(b=>b.textContent==='30 days').click())
    expect(host.querySelector('.chart-i line[stroke="var(--label-2)"]')).not.toBeNull()
    expect(host.querySelector('.nutrition-trend-reference').textContent).toContain(goal.toLocaleString())
    act(()=>[...host.querySelector('[aria-label="Date range"]').querySelectorAll('button')].find(b=>b.textContent==='7 days').click())
  }
  act(()=>[...host.querySelector('[aria-label="Nutrient"]').querySelectorAll('button')].find(b=>b.textContent==='Alcohol').click())
  expect(host.querySelector('.nutrition-trend-reference')).toBeNull()
  expect(host.querySelector('.nutrition-trend-goal')).toBeNull()
})


it('steps by calendar day without opening a picker, including leap days and year boundaries',()=>{
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal({date:'2024-02-29',description:'Leap day meal',calories:789})}}})
 act(()=>root.render(<Nutrition/>))
 const prev=()=>host.querySelector('[aria-label="Previous day"]'),next=()=>host.querySelector('[aria-label="Next day"]')
 expect(next().disabled).toBe(true)
 enter('Date','2024-03-01');act(()=>prev().click())
 expect(host.querySelector('input[type="date"]').value).toBe('2024-02-29')
 expect(host.querySelector('.nutrition-energy-number').textContent).toContain('789')
 expect(host.textContent).toContain('Leap day meal')
 act(()=>next().click());expect(host.querySelector('input[type="date"]').value).toBe('2024-03-01')
 enter('Date','2026-01-01');act(()=>prev().click())
 expect(host.querySelector('input[type="date"]').value).toBe('2025-12-31')
})
it('uses the previous nutrition day at 01:00 on Home, in details, and when logging a meal',()=>{
 vi.setSystemTime(new Date(2026,10,5,1))
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal({date:'2026-11-04',calories:1890}),b:fixtureMeal({date:'2026-11-05',calories:100})}}})
 act(()=>root.render(<NutritionTodayCard/>))
 expect(host.querySelector('.nutrition-energy-number strong').textContent).toBe('1,890')
 expect(host.querySelector('time').dateTime).toBe('2026-11-04')
 act(()=>root.render(<Nutrition/>))
 expect(host.querySelector('input[type="date"]').value).toBe('2026-11-04')
 expect(host.querySelector('.nutrition-energy-number strong').textContent).toBe('1,890')
 act(()=>mealSheet())
 expect(host.querySelector('input[type="date"]').value).toBe('2026-11-04')
})
it.each([false,true])('refreshes the current nutrition day at 05:00 while open (details=%s)',details=>{
 vi.setSystemTime(new Date(2026,10,5,4,59,59))
 useStore.setState({S:{...useStore.getState().S,nutritionEntries:{a:fixtureMeal({date:'2026-11-04',calories:1890}),b:fixtureMeal({date:'2026-11-05',calories:100})}}})
 act(()=>root.render(details?<Nutrition/>:<NutritionTodayCard/>))
 expect(host.querySelector('.nutrition-energy-number strong').textContent).toBe('1,890')
 act(()=>vi.advanceTimersByTime(1000))
 expect(nutritionToday()).toBe('2026-11-05')
 expect(host.querySelector('.nutrition-energy-number strong').textContent).toBe('100')
 if(details)expect(host.querySelector('input[type="date"]').value).toBe('2026-11-05')
})
 it('preserves a selected historical day at rollover and refreshes a resumed app',()=>{
 vi.setSystemTime(new Date(2026,10,5,4,59,59))
 act(()=>root.render(<Nutrition/>));enter('Date','2026-10-20')
 act(()=>vi.advanceTimersByTime(1000))
 expect(host.querySelector('input[type="date"]').value).toBe('2026-10-20')
 expect(host.querySelector('input[type="date"]').max).toBe('2026-11-05')
 vi.setSystemTime(new Date(2026,10,6,6));act(()=>window.dispatchEvent(new Event('focus')))
 expect(host.querySelector('input[type="date"]').max).toBe('2026-11-06')
 expect(host.querySelector('input[type="date"]').value).toBe('2026-10-20')
})
it('MealForm caps date max at nutritionToday() during 00:00–04:59 and allows saving on that logical day',()=>{
 vi.setSystemTime(new Date(2026,10,5,2,30))
 act(()=>mealSheet())
 const dateInput=host.querySelector('input[type="date"]')
 expect(nutritionToday()).toBe('2026-11-04')
 expect(dateInput.max).toBe('2026-11-04')
 expect(dateInput.value).toBe('2026-11-04')
 enter('Date','2026-11-05');enter('Calories','400')
 act(()=>host.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
 expect(host.querySelector('[role="alert"]').textContent).toBe('Choose today or an earlier date.')
 expect(Object.keys(useStore.getState().S.nutritionEntries)).toHaveLength(0)
 enter('Date','2026-11-04')
 act(()=>host.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
 expect(Object.values(useStore.getState().S.nutritionEntries)).toHaveLength(1)
})
