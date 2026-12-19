import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {school} from './delivery-school.ts'
test('Кабинеты, потеря связи, восстановление и сдача',async t=>{
 const {ctx,keys,assign,target}=await school(t,true)
 await assign([{...target,students:[5,6]}])
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium'})
 t.after(()=>browser.close())
 const url=await ctx.listen()
 const errors:string[]=[]
 async function pageFor(id:number){
 const p=await browser.newPage({locale:'ru-RU',hasTouch:true})
 p.setDefaultTimeout(9000)
 p.on('pageerror',e=>errors.push(e.message))
 await p.context().addCookies([{url,name:'byte',value:keys[id-2]}])
 await p.goto(url+'/cabinet/tests')
 return p
 }
 async function size(p:Awaited<ReturnType<typeof pageFor>>,name:string){
 for(const w of [360,390,412,768,1366])for(const [width,height] of [[w,844],[844,w]]){
 await p.setViewportSize({width,height})
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' '+width)
 if(process.env.DELIVERY_SHOTS&&width===w&&[390,1366].includes(w))await p.screenshot({path:'docs/screenshots/0.7/'+name+'-'+w+'.png'})
 }
 }
 const teacher=await pageFor(2)
 await teacher.getByText('Ведомость',{exact:true}).click()
 await teacher.getByText('demo5',{exact:true}).first().waitFor()
 await size(teacher,'teacher')
 const student=await pageFor(5)
 student.on('dialog',d=>d.accept())
 await student.getByText('Начать',{exact:true}).click()
 await student.getByText('Ноль',{exact:true}).tap()
 await student.getByText('Ответ сохранён',{exact:true}).waitFor()
 await size(student,'student')
 await student.context().setOffline(true)
 await student.getByText('Далее',{exact:true}).click()
 await student.getByText('Один',{exact:true}).tap()
 await student.getByText(/Нет соединения/).waitFor()
 await student.context().setOffline(false)
 await student.reload()
 await student.getByText('Продолжить',{exact:true}).click()
 await student.getByText('Ответ сохранён',{exact:true}).waitFor()
 await student.getByText('Далее',{exact:true}).click()
 assert.ok(await student.locator('input[value="2"]').isChecked())
 await student.getByText('Сдать работу',{exact:true}).click()
 await student.getByText('Работа принята сервером').waitFor()
 assert.deepEqual(errors,[])
})
