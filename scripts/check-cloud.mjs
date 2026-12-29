// Read-only check of the actual scheduled backup, even if a newer manual
// archive exists. Never report raw errors, private paths or account data.
import { readFileSync, lstatSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { configuration, restore } from '../server/cloud-backup.js'

const when = t => new Date(t).toLocaleString('ru-RU', { timeZone:'Europe/Moscow' }) + ' МСК'
function reason(code) {
  if (code==='HTTP_403') return 'Сеть или площадка отклонила подключение (403). Проверьте доступность сайта с Legion.'
  if (code==='HTTP_401') return 'Запрос отклонён (401). Проверьте часы Legion и ключ чтения на сайте.'
  if (code==='CLOUD_CHANGED') return 'Во время копирования менялись данные. Служба повторит попытку.'
  return 'Проверьте связь с сайтом, работу службы и свободное место на диске.'
}

export function checkCloud(file,now=Date.now()) {
  const lines=[]
  const result = (ok,summary) => ({ok,lines:[...lines,summary]})
  let stage='Не удалось открыть настройки службы или ключи.'
  try {
    const {dir,key,intervalMinutes}=configuration(file)
    stage='Нет корректного отчёта о работе службы. Проверьте её запуск.'
    const status=JSON.parse(readFileSync(join(dir,'status.json'),'utf8'))
    const attempted=Date.parse(status.lastAttempt)
    if (!Number.isFinite(attempted) || typeof status.ok!=='boolean') return result(false,stage)
    if (!status.ok) lines.push('Ошибка автоматической выгрузки ' + when(attempted) + '. ' + reason(status.code))
    const entry=status.lastSuccess
    if (!entry) return result(false,'Успешная автоматическая копия пока не зарегистрирована.')
    if (typeof entry.file!=='string' || !/^studio-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f0-9]{8}\.fsbk$/.test(entry.file))
      return result(false,stage)
    const path=join(dir,entry.file)
    stage='Файл последней автоматической копии недоступен. Проверьте папку с архивами.'
    if (!lstatSync(path).isFile()) return result(false,stage)
    stage='Не удалось восстановить архив. Сохраните все имеющиеся копии и проверьте ключ расшифровки.'
    const verified=restore(path,key)
    const at=Date.parse(verified.at)
    if (!Number.isFinite(at) || entry.at!==verified.at || at>attempted || !entry.file.startsWith('studio-'+verified.at.replace(/[:.]/g,'-')+'-'))
      return result(false,'Отчёт не совпадает с архивом. Сверьте дату и файл копии.')
    lines.push('Последняя автоматическая копия — '+when(at),
      'Событий общей команды — '+verified.events+'. Учётных записей — '+verified.accounts+'.',
      'Восстановление в памяти прошло успешно. Целостность базы подтверждена.')
    if (attempted>now+60000) return result(false,'Время отчёта опережает часы компьютера. Проверьте дату и время.')
    const due=at+intervalMinutes*60000
    if (now>due+5*60000) return result(false,'Копия устарела. Проверьте работу Legion и доступ к сайту.')
    if (!status.ok) return result(false,'Последняя попытка не удалась. Служба повторяет запрос через пять минут.')
    if (now>=due) return result(true,'Наступил срок следующей копии. Проверьте отчёт через несколько минут.')
    return result(true,'Следующая копия ожидается ' + when(due) + ', если Legion работает и есть связь с сайтом.')
  } catch { return result(false,stage) }
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const {ok,lines}=checkCloud(process.argv[2])
  console.log('Фотостудия · Проверка копии облачной базы\n')
  console.log(lines.join('\n'))
  process.exitCode=ok ? 0 : 1
}
