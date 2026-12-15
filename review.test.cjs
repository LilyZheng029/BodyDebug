// 运行方式：node --test review.test.cjs
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {selectCards,summarize} = require('./review.js')
const catalog = ['shoulder','back','shoulder','shoulder','arm'].map((region,id)=>({region,id,scene:id===3?'gym':'home'}))
const ok = {state:'preview',red_flag:false,blocked:false,home:[99,0,0,3,4,1,2]}
const pick = (r,extra=0)=>selectCards(r,catalog,['shoulder','back'],'home',extra).map(c=>c.id)
test('排除重复、库外、跨场景和未选部位',()=>assert.deepEqual(pick(ok),[0,1]))
test('追加保留原推荐',()=>assert.deepEqual(pick(ok,1),[0,1,2]))
test('两个部位需要同时覆盖',()=>assert.deepEqual(pick({...ok,home:[0,2]}),[]))
test('风险标记和未完成状态均不展示动作',()=>{
  for(const p of [{state:'clarify'},{blocked:true},{red_flag:true},{red_flag:undefined}])
    assert.deepEqual(pick({...ok,...p}),[])
})
const t = new Date(2026,11,15,12).getTime()
const records = [
  {regions:['shoulder','shoulder'],time:t,before:3,after:0},
  {regions:['shoulder','back'],time:t-86400000,before:4,after:2},
  {regions:['back'],time:t-8*86400000,before:2,after:null}
]
test('当天去重，保留零分',()=>{
 const x=summarize(records,1,t)
 assert.equal(x.counts.shoulder,1)
 assert.equal(x.trend[0].after,0)
})
test('多部位记录计频次，不拆分总评分',()=>{
 const x=summarize(records,7,t)
 assert.equal(x.counts.shoulder,2)
 assert.equal(x.counts.back,1)
 assert.equal(x.trend.length,1)
})
test('三十天包含较早记录，缺失复测不计入趋势',()=>{
 const x=summarize(records,30,t)
 assert.equal(x.counts.back,2)
 assert.equal(x.trend.length,1)
})
