import test from 'node:test'
import assert from 'node:assert/strict'
import {school} from './delivery-school.ts'
test('Назначение, конкурентное начало, сдача, публикация и права',async t=>{
 const {ctx,base,headers,post,assign,target,save,questions}=await school(t)
 const [delivery,other]=await assign([target,{...target,load:2,closes:'2036-01-01T12:00'}])
 await save({title:'Правка',level:1,points:1,mode:'short',answers:['SECRET']},'question',1,questions[0])
 const {cards:[card]}=await post(5,'list'),seat=card.id
 assert.equal(card.remaining,1)
 await ctx.request(base,'POST',{op:'list'},{},401)
 await ctx.request(base,'POST',{op:'list'},{cookie:headers(2).cookie},403)
 await post(3,'report',{delivery},403)
 await post(6,'start',{seat,ordinal:1},403)
 await post(105,'start',{seat,ordinal:1},403)
 const [a,b]=await Promise.all([1,2].map(()=>post(5,'start',{seat,ordinal:1})))
 assert.equal(a.id,b.id)
 assert.equal(a.questions.length,20)
 assert.equal(a.questions[0].mode,'single')
 assert.doesNotMatch(JSON.stringify(a),/SECRET|explanation|criteria/)
 const data={attempt:a.id,seat}
 const draft={...data,version:0,position:0,answer:{value:['1']}}
 await post(5,'save',draft)
 await post(5,'save',draft)
 await post(5,'save',{...draft,answer:{value:['2']}},409)
 await post(2,'pause',{delivery})
 await post(5,'submit',{...data,version:1},400)
 await post(2,'continue',{delivery})
 for(let i=1;i<20;i++)await post(5,'save',{...draft,version:i,position:i})
 await post(5,'submit',{...data,version:20})
 await post(5,'submit',{...data,version:20})
 assert.equal((await post(5,'list')).cards[0].result,undefined)
 await post(2,'publish',{delivery})
 const {result}= (await post(5,'list')).cards[0]
 assert.equal(result.grade,'5')
 assert.equal(result.details[0].key,undefined)
 await post(2,'close',{delivery})
 assert.equal((await post(5,'list')).cards[0].result.details[0].key,undefined)
 await post(2,'close',{delivery:other})
 assert.deepEqual((await post(5,'list')).cards[0].result.details[0].key,['1'])
 assert.equal((await post(2,'report',{delivery})).stats.Проверено,1)
 const csv=await ctx.request(base+'/export','POST',{deliveries:[delivery],columns:['Логин','Оценка'],format:'csv'},headers(2))
 assert.match(csv.body,/"demo5";"5"/)
})

import {transaction} from '../src/core/database.ts'
import {expire} from '../src/assessment/delivery.ts'
import {sheet} from '../src/education/files.ts'
import sharp from 'sharp'
import {execFileSync} from 'node:child_process'
test('Проект, вложение, программа, комментарии, пересмотр и повторное завершение',async t=>{
 const {ctx,post,assign,target,save,make,questions,base,headers}=await school(t)
 const p=await save({title:'Сумма',level:1,points:1,mode:'programming',program:{manual:true,approved:false,seconds:1,memory:128,compare:'exact',partial:false,languages:[{name:'JavaScript',starter:''}],input:'a b',output:'s',reference:'SECRET',tests:[{input:'SECRET',output:null,open:false,weight:1}]}})
 const w=await make([questions[0],{...p,points:1}])
 const [delivery]=await assign([{...target,students:[5,6]}],w)
 const seat=(await post(5,'list')).cards[0].id
 const start=await post(5,'start',{seat,ordinal:1})
 assert.doesNotMatch(JSON.stringify(start),/SECRET/)
 const ref={seat,attempt:start.id}
 const answer={language:'JavaScript',value:['  // текст\n    a + b']}
 await post(5,'save',{...ref,version:0,position:1,answer})
 await post(5,'save',{...ref,version:1,position:0,answer:{value:['1']}})
 await ctx.restart()
 assert.deepEqual((await post(5,'resume',ref)).answers[1],answer)
 await post(5,'submit',{...ref,version:2})
 await post(2,'publish',{delivery})
 assert.equal((await post(5,'list')).cards[0].result,undefined)
 const mark={...ref,delivery,position:1,version:2,points:1,note:'SECRET',comment:'Принято',reason:''}
 await post(2,'mark',mark)
 await post(2,'mark',{...mark,version:3,points:0},400)
 const card=(await post(5,'list')).cards[0]
 assert.equal(card.result.points,2)
 assert.doesNotMatch(JSON.stringify(card),/SECRET/)
 await post(2,'mark',{...mark,version:3,points:.5,reason:'Пересмотр'})
 await post(2,'revoke',{delivery})
 assert.equal((await post(5,'list')).cards[0].result,undefined)
 const file=await save({title:'Проект',level:1,points:2,mode:'file',criteria:[{label:'Текст',points:1},{label:'Фото',points:1}],requirements:'Сдайте фото'},'question',4)
 const [project]=await assign([{...target,load:4,students:[5]}],await make([{...file,points:2}],4))
 const student=(await post(5,'list')).cards[0].id
 const item={seat:student,attempt:(await post(5,'start',{seat:student,ordinal:1})).id,position:0}
 const png=await sharp({create:{width:20,height:30,channels:3,background:'blue'}}).png().toBuffer()
 await post(5,'upload',{...item,version:0,file:Buffer.from('MZbad').toString('base64')},400)
 await post(5,'upload',{...item,version:0,file:png.toString('base64')})
 await post(5,'save',{...item,version:1,answer:{value:['Пояснение']}})
 await ctx.db.query("UPDATE attempts SET deadline=now()-interval '1 second' WHERE id=$1",[item.attempt])
 await Promise.all([transaction(ctx.db,expire),transaction(ctx.db,expire)])
 assert.equal((await ctx.db.query("SELECT FROM delivery_history WHERE candidate=$1 AND action='Таймер'",[student])).rowCount,1)
 await post(6,'file',{...item,delivery:project},403)
 await post(3,'file',{...item,delivery:project},403)
 const result=await ctx.request(base,'POST',{...item,op:'file',delivery:project},headers(2))
 assert.equal((await sharp(result.rawPayload).metadata()).width,20)
 await post(2,'mark',{...mark,...item,delivery:project,points:2})
 await post(2,'publish',{delivery:project})
 assert.equal((await post(5,'list')).cards[0].result.grade,'5')
 if(process.env.DELIVERY_DUMP){
 const schema=(await ctx.db.query('SELECT current_schema() name')).rows[0].name
 execFileSync('pg_dump',['-Fc','-n',schema,'-f',process.env.DELIVERY_DUMP,process.env.PGDATABASE!])
 t.diagnostic(schema)
 }
})
test('Бумажная ведомость, импорт, повтор, откат и конфликт',async t=>{
 const {post,assign,target,ctx,base,headers}=await school(t)
 const [delivery]=await assign([{...target,students:[5,6]}])
 const seat=(await post(5,'list')).cards[0].id
 const write={delivery,values:[{seat,value:'17'}]}
 const {batch}=await post(2,'paper',write)
 await post(2,'paper',write,400)
 const data=await ctx.request(base+'/export','POST',{deliveries:[delivery],columns:['Логин','Баллы'],format:'xlsx'},headers(2))
 await post(2,'undo',{delivery,batch})
 const input={delivery,file:data.rawPayload.toString('base64'),format:'xlsx'}
 assert.equal((await post(2,'preview',input)).preview.length,1)
 const imported=await post(2,'import',input)
 await post(2,'paper',{...write,replace:true})
 await post(2,'undo',{delivery,batch:imported.batch},400)
 assert.equal((await ctx.db.query('SELECT FROM attempts')).rowCount,0)
 const duplicate=await sheet([['Имя','Баллы'],['demo5','15'],['demo5','16']])
 await post(2,'preview',{...input,file:duplicate.toString('base64')},400)
})
