#!/usr/bin/env bash
# Запуск из корня на отдельном кластере. Оставляет две БД и закрытый каталог для проверки.
set -euo pipefail
umask 077
[[ ${PGHOST:?} == /* ]]
unset LEGACY_ROOT ADMIN_PATH SECURE_COOKIE PGOPTIONS
lab=$(mktemp -d /tmp/byte-upgrade.XXXXXXXX)
echo "$lab"
mkdir "$lab"/{old,keys,archives}
git archive 7b67881619df68ee2471cde64f17beff9a769e70 | tar -x -C "$lab/old"
ln -s "$PWD/node_modules" "$lab/old/node_modules"
export NODE_ENV=test PGDATABASE="upgrade_${RANDOM}_$$_test" BYTE_STORAGE="$lab/files"
export BYTE_KEYS="$lab/keys/profiles" BYTE_KEY="$lab/keys/backup"
echo "$PGDATABASE"
createdb "$PGDATABASE"
for file in "$BYTE_KEYS" "$BYTE_KEY" "$lab/keys/password"; do openssl rand -hex 32 > "$file"; done
(
 cd "$lab/old"
 npm run migrate
 npm run admin -- editor < "$lab/keys/password"
 node --input-type=module <<'JS'
import {build} from './src/core/app.ts'
import {connect} from './src/core/database.ts'
import {pdf,fields} from './tests/helpers.ts'
import {Files} from './src/publishing/files.ts'
import {Catalog} from './src/publishing/repository.ts'
import {writeFile} from 'node:fs/promises'
const db=connect(),app=await build(undefined,db)
const files=new Files(db,process.env.BYTE_STORAGE)
const {fileId}=await files.pdf(pdf())
const {id}=await new Catalog(db,files).save({...fields,fileId,status:'published'})
await writeFile(process.env.BYTE_STORAGE+'/../id',id)
await db.query("INSERT INTO sessions VALUES(gen_random_uuid()::text,1,now()+interval '1 hour')")
await app.close()
JS
)
npm run migrate
check_copy(){
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {build} from './src/core/app.ts'
import {connect} from './src/core/database.ts'
import {pdf} from './tests/helpers.ts'
const db=connect(),app=await build(undefined,db)
const read=async p=>(await readFile(process.env.BYTE_STORAGE+'/../'+p,'utf8')).trim()
for(const table of ['sessions','invitations'])assert.equal((await db.query('SELECT FROM '+table)).rowCount,0)
const r=await app.inject('/collection/'+await read('id')+'.html')
assert.deepEqual(r.rawPayload,pdf())
const url='/admin2401/login',nonce=(await app.inject(url)).cookies[0]
const auth=await app.inject({url,method:'POST',headers:{cookie:nonce.name+'='+nonce.value,'x-csrf-token':nonce.value},payload:{login:'editor',password:await read('keys/password')}})
assert.equal(auth.statusCode,200)
const cookie='byte='+auth.cookies.find(c=>c.name==='byte').value
const panel=await app.inject({url:'/admin2401',headers:{cookie}})
const headers={cookie,'x-csrf-token':panel.body.match(/name="csrf" content="(.*?)"/)[1]}
if(process.env.BYTE_STORAGE.endsWith('/files')){
 const create=await app.inject({url:'/admin2401/account/create',method:'POST',headers,payload:{login:'test7',surname:'Семитестов'}})
 assert.equal(create.statusCode,200)
 await db.query(`INSERT INTO school_years(name,starts,ends,days,zone,state) VALUES('2026','2026-09-01','2027-05-31',5,'Europe/Moscow','active');
 INSERT INTO school_classes(year,grade,letter) VALUES(1,7,'А');
 INSERT INTO teaching(room,subject,teacher,subgroup,weekly,hours) VALUES(1,'it',1,'',1,34)`)
 const upload=await app.inject({url:'/cabinet/attachment?load=1&label=task.pdf',method:'POST',headers:{...headers,'content-type':'application/pdf'},payload:pdf('Private')})
 assert.equal(upload.statusCode,200)
 const lesson={title:'Копия',number:1,hours:1,files:[upload.json().id]}
 const plan=await app.inject({url:'/cabinet/plan',method:'POST',headers,payload:{op:'save',rev:0,load:1,rows:[lesson]}})
 assert.equal(plan.statusCode,200)
 const bank=async payload=>(await app.inject({url:'/cabinet/bank',method:'POST',headers,payload:{op:'save',load:1,state:'ready',...payload}})).json()
 const question=await bank({kind:'question',data:{mode:'short',title:'Пример',answers:['ключ-8'],points:1,level:1}})
 const work=await bank({kind:'work',data:{mode:'Тест',title:'Восстановление',minutes:10,pass:50,attempts:1,scale:[{from:0,grade:'2'}],variants:[[{...question,points:1}]]}})
 assert.equal(work.id,2)
}
const preview=await app.inject({url:'/cabinet/bank/preview?id=2',headers})
assert.match(preview.body,/Восстановление/)
assert.doesNotMatch(preview.body,/ключ-8/)
assert.match((await app.inject({url:'/cabinet/bank/preview?id=2&view=key',headers})).body,/ключ-8/)
const plan=(await db.query('SELECT content FROM plan_versions WHERE load=1 AND revision=1')).rows[0].content
assert.equal(plan[0].title,'Копия')
const attachment='/cabinet/attachment/'+plan[0].files[0]
assert.equal((await app.inject(attachment)).statusCode,401)
assert.deepEqual((await app.inject({url:attachment,headers})).rawPayload,pdf('Private'))
const account=(await app.inject({url:'/admin2401/account?section=users',headers})).json()
assert.equal(account.users[0].surname,'Семитестов')
assert.deepEqual(account.roles.sort(),['Owner','Teacher'])
await app.close()
JS
}
check_copy
archive="$lab/archives/test.gpg"
python3 scripts/backup.py create "$archive"
python3 scripts/backup.py verify "$archive"
export PGDATABASE="copy_$PGDATABASE" BYTE_STORAGE="$lab/restored"
createdb "$PGDATABASE"
python3 scripts/backup.py restore "$archive"
node scripts/store.ts
check_copy
