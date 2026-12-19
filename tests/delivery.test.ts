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
