// 离线演示入口，配合 demo.html 使用
const el = id => document.getElementById(id)
const {labels, summarize} = BodyReview
const now = Date.now()
const records = ['shoulder','back','shoulder','waist','shoulder','shoulder','calf','arm','hip','thigh','shoulder'].map((region,i) =>
  ({time: now-i*86400000, regions:[region]}))
const selected = new Set()
const tabs = [...el('views').children]
const output = document.querySelector('output')
let mode = 0, days = 7, focusKey = 'shoulder'
function pick(key) {
  if (!Object.hasOwn(labels,key)) return
  if (mode) focusKey = key
  else if (selected.has(key)) selected.delete(key)
  else if (selected.size < 2) selected.add(key)
  else {output.textContent = '最多两处，请先取消一处'; return}
  render()
}
const figures = ['picker','heat'].map(id => Body3D.create({canvas: el(id),mode:id,tabs,onPick:pick}))
function buttons(id, fn) {
  Array.from(el(id).children).forEach((button,i) => button.onclick = () => {
    for (const other of el(id).children) other.setAttribute('aria-pressed',other===button)
    fn(i)
  })
}
for (const [key,label] of Object.entries(labels)) {
  const button = document.createElement('button')
  button.textContent = label
  button.dataset.region = key
  button.onclick = () => pick(key)
  el('regions').append(button)
}
function render() {
  for (const b of el('regions').children) b.setAttribute('aria-pressed',mode ? b.dataset.region===focusKey : selected.has(b.dataset.region))
  if (mode) {
    const {counts, heat} = summarize(records,days,now)
    figures[1].setHeat(heat)
    output.textContent = labels[focusKey]+' · '+counts[focusKey]+' 次记录'
  } else {
    figures[0].setSelected([...selected])
    output.textContent = [...selected].map(k=>labels[k]).join('、') || '最多选择两处'
  }
}
buttons('views',i=>figures[mode].setView(tabs[i].dataset.view))
buttons('periods',i=>{days=[1,7,30][i]; render()})
buttons('modes',i=>{
  mode=i
  el('picker').hidden=!!i
  el('periods').hidden=el('heat').hidden=!i
  figures[i].resize()
  figures[i].setView('front')
  render()
})
window.addEventListener('resize',()=>figures[mode].resize())
render()
