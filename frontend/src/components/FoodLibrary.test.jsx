// @vitest-environment happy-dom
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {beforeEach,afterEach,it,expect,vi} from 'vitest'
import {FoodLibrary} from './FoodLibrary.jsx'
import {useStore} from '../store/useStore.js'
import {_setLangState} from '../lib/i18n-core.js'
import {menuSheet} from '../sheets.jsx'
vi.mock('react-router-dom',()=>({useNavigate:()=>vi.fn()}))
vi.mock('../sheets.jsx',()=>({menuSheet:vi.fn()}))
let host,root,original
const food={name:'Oats',basis:{quantity:100,unit:'g'},nutrients:{calories:380,protein:13,carbs:60,fat:7},source:'Label',preparation:'as_sold',servings:[],_ts:Date.now()}
beforeEach(()=>{globalThis.IS_REACT_ACT_ENVIRONMENT=true;_setLangState('en',{});original=useStore.getState().S;useStore.setState({S:{...original,foods:{oats:food},nutritionEntries:{}}});host=document.createElement('div');document.body.append(host);root=createRoot(host)})
afterEach(()=>{act(()=>root.unmount());host.remove();useStore.setState({S:original});vi.useRealTimers()})
const click=text=>act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent===text).click())
it('rounds displayed calories while distinguishing zero from unknown',()=>{
 const calories=380.7365432101
 useStore.setState({S:{...useStore.getState().S,foods:{
  oats:{...food,nutrients:{...food.nutrients,calories}},
  water:{...food,name:'Water',nutrients:{calories:0}},
  unknown:{...food,name:'Unknown',nutrients:{calories:null}},
 }}})
 act(()=>root.render(<FoodLibrary/>))
 const displayedCalories=Object.fromEntries([...host.querySelectorAll('.food-library-row')].map(row=>[
  row.querySelector('.food-library-name').textContent,
  row.querySelector('.food-library-energy strong').textContent,
 ]))
 expect(displayedCalories).toEqual({Oats:'381',Water:'0',Unknown:'–'})
 expect(useStore.getState().S.foods.oats.nutrients.calories).toBe(calories)
})
it('archives and restores a food from the row menu',()=>{
 const choose=label=>{
  menuSheet.mockClear()
  act(()=>host.querySelector('.food-library-row').click())
  const {title,items}=menuSheet.mock.calls[0][0]
  expect(title).toBe('Oats')
  act(()=>items.find(item=>item.label===label).onClick())
 }
 act(()=>root.render(<FoodLibrary/>))
 choose('Archive');expect(useStore.getState().S.foods.oats.archived).toBe(true)
 expect(host.querySelectorAll('.food-library-row')).toHaveLength(0)
 click('Archived foods');expect(host.textContent).toContain('Oats')
 choose('Restore');expect(useStore.getState().S.foods.oats.archived).toBe(false)
 click('Active foods');expect(host.textContent).toContain('Oats')
})
it('limits the list and searches across foods beyond the first page',()=>{
 useStore.setState({S:{...useStore.getState().S,foods:Object.fromEntries(Array.from({length:25},(_,i)=>['f'+i,{...food,name:'Food '+String(i).padStart(2,'0')}]))}})
 act(()=>root.render(<FoodLibrary/>));expect(host.querySelectorAll('.food-library-row')).toHaveLength(20)
 click('Show more');expect(host.querySelectorAll('.food-library-row')).toHaveLength(25)
 const search=host.querySelector('input[type="search"]')
 act(()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'Food 24');search.dispatchEvent(new Event('input',{bubbles:true}))})
 expect(host.querySelectorAll('.food-library-row')).toHaveLength(1)
 expect(host.querySelector('.food-library-row').textContent).toContain('Food 24')
})
