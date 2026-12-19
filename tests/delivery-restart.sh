#!/usr/bin/env bash
# Создаёт собственный временный кластер без TCP.
set -euo pipefail
umask 077
lab=$(mktemp -d)
export PGHOST="$lab" PGDATABASE=restart_test PGUSER="$(id -un)" BYTE_STORAGE="$lab/store" NODE_ENV=test
initdb -D "$lab/db" -A trust -E UTF8 >/dev/null
start_cluster(){
 pg_ctl -D "$lab/db" -l "$lab/log" -o "-k $lab -h ''" -w start
}
start_cluster
trap 'pg_ctl -D "$lab/db" -m fast -w stop' EXIT
createdb "$PGDATABASE"
npm run migrate
node --input-type=module <<'JS'
import {build} from './src/core/app.ts'
import {connect,transaction} from './src/core/database.ts'
import {createOwner} from './src/auth/password.ts'
import {save} from './src/assessment/store.ts'
import {assign,play} from './src/assessment/delivery.ts'
const db=connect(),app=await build(undefined,db)
await createOwner(db,'editor',crypto.randomUUID())
await db.query(`INSERT INTO accounts(login,status) VALUES('t02','active'),('s03','active'),('s04','active');
INSERT INTO memberships VALUES(2,1,'Teacher'),(3,1,'Student'),(4,1,'Student');
INSERT INTO school_years(name,starts,ends,days,zone,state) VALUES('2026','2026-09-01','2027-05-31',5,'Europe/Moscow','active');
INSERT INTO school_classes(year,grade,letter) VALUES(1,8,'А');
INSERT INTO teaching(room,subject,teacher,subgroup,weekly,hours) VALUES(1,'it',2,'',1,34);
INSERT INTO enrolments(year,room,student) VALUES(1,1,3),(1,1,4)`)
await transaction(db,async c=>{
 const a={id:2,roles:['Teacher'],permissions:[]}
 const q=await save(c,a,{load:1,state:'ready',kind:'question',data:{title:'Ноль',level:1,points:1,mode:'number',answers:['0']}})
 const w=await save(c,a,{load:1,state:'ready',kind:'work',data:{title:'Тест',mode:'Тест',minutes:10,attempts:1,pass:50,scale:[{from:0,grade:'2'},{from:50,grade:'5'}],variants:[[{...q,points:1}]]}})
 await assign(c,a,{item:w.id,rev:w.rev,settings:{title:'Тест',mode:'Контрольная',attempts:1,minutes:10},targets:[{load:1,opens:'2025-01-01T10:00',closes:'2035-01-01T10:00'}]})
 for(const seat of [1,2]){
 const student={id:seat+2,roles:['Student'],permissions:[]}
 const t=await play(c,student,{seat,op:'start',ordinal:1})
 await play(c,student,{seat,attempt:t.id,op:'save',position:0,version:0,answer:{value:['0']}})
 }
 await c.query("UPDATE attempts SET deadline=now()+interval '1 second' WHERE id=1")
})
await app.close()
JS
pg_ctl -D "$lab/db" -m fast -w stop
sleep 2
start_cluster
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {build} from './src/core/app.ts'
import {connect} from './src/core/database.ts'
const db=connect(),app=await build(undefined,db)
await new Promise(r=>setTimeout(r,6800))
const {rows}=await db.query("SELECT answers,finished,result FROM attempts ORDER BY id")
assert.equal(rows[0].result.points,1)
assert.equal(rows[1].finished,null)
assert.deepEqual(rows[1].answers,{'0':{value:['0']}})
assert.equal((await db.query("SELECT FROM delivery_history WHERE action='Таймер'")).rowCount,1)
await app.close()
JS
