import { DatabaseSync } from 'node:sqlite'
import { statSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { stdin,stdout } from 'node:process'
import { eraseOrganizer } from './organizer-erasure.mjs'
let db,rl
try {
  if(!stdin.isTTY||!stdout.isTTY||process.argv.length!==2) throw new Error('Interactive terminal required')
  const path=process.env.DB_PATH||'./data/kruzheva.sqlite'
  if(!statSync(path).isFile()) throw new Error('Database missing')
  db=new DatabaseSync(path)
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;')
  rl=createInterface({input:stdin,output:stdout})
  const email=await rl.question('Электронная почта бывшего организатора: ')
  const {fingerprint,...preview}=eraseOrganizer(db,email)
  console.log(JSON.stringify(preview,null,2))
  if(!preview.revoked) console.log('Удаление недоступно: сначала отзовите доступ.')
  else {
    console.log('Проверьте основания удаления и отсутствие необходимости дальнейшего хранения. После удаления восстановление аккаунта невозможно. Почта и внешние копии не удаляются.')
    if(await rl.question('Для удаления введите DELETE: ')==='DELETE')
      console.log(JSON.stringify(eraseOrganizer(db,email,{apply:true,expected:fingerprint}),null,2))
    else console.log('Удаление отменено.')
  }
} catch {
  console.error('Операция не выполнена. Проверьте конфигурацию и состояние базы.')
  process.exitCode=1
} finally {rl?.close();db?.close()}
