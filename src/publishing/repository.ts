import type { Files } from './files.ts'
import type { Pool } from 'pg'
import { randomUUID } from 'node:crypto'
import { transaction } from '../core/database.ts'
import { Problem } from '../core/config.ts'
import type { Card, Input } from './model.ts'

const selectCards = `SELECT m.id,m.title,m.description,m.language,m.kind,m.status,m.file_id AS "fileId",
 m.revision,m.published_at AS "publishedAt",l.grade,l.subject,l.number AS lesson,
 to_char(l.lesson_date,'YYYY-MM-DD') AS date,s.name AS "subjectName",t.name AS "typeName",f.pages
 FROM materials m JOIN lesson_materials lm ON lm.material_id=m.id AND lm.position=1
 JOIN lessons l ON l.id=lm.lesson_id JOIN subjects s ON s.id=l.subject
 JOIN material_types t ON t.id=m.kind JOIN files f ON f.id=m.file_id`
export class Catalog {
  db: Pool
  files: Files
  constructor(db: Pool, files: Files) {
    this.files = files
    this.db = db
  }
  async list(publicOnly: boolean) {
    return (
      await this.db.query<Card>(
        selectCards +
          (publicOnly
            ? " WHERE m.status='published' ORDER BY m.published_at DESC"
            : ' ORDER BY m.updated_at DESC'),
      )
    ).rows
  }
  async published(id: string) {
    const result = await this.db.query<Card>(selectCards + " WHERE m.id=$1 AND m.status='published'", [
      id,
    ])
    if (!result.rowCount) throw new Problem(404, 'Материал не найден')
    return result.rows[0]
  }
  async save(data: Input, id?: string) {
    return transaction(this.db, async (tx) => {
      const file = await tx.query('SELECT format,sha256,pages FROM files WHERE id=$1 FOR UPDATE', [
        data.fileId,
      ])
      if (file.rows[0]?.format !== (data.kind === 'c' ? 'comic' : 'pdf'))
        throw new Problem(400, 'Файл не соответствует типу материала')
      if (data.status === 'published') await this.files.verify(data.fileId, file.rows[0])
      const lesson = await tx.query(
        `INSERT INTO lessons(subject,grade,number,lesson_date) VALUES($1,$2,$3,$4)
 ON CONFLICT(subject,grade,number,lesson_date) DO UPDATE SET grade=excluded.grade RETURNING id`,
        [data.subject, data.grade, data.lesson, data.date],
      )
      const lessonId = lesson.rows[0].id
      const key = id ?? randomUUID()
      const duplicate = await tx.query(
        `SELECT 1 FROM materials m JOIN lesson_materials lm ON lm.material_id=m.id
 WHERE m.file_id=$1 AND lm.lesson_id=$2 AND m.id<>$3 AND m.kind=$4 AND lower(m.title)=lower($5)`,
        [data.fileId, lessonId, key, data.kind, data.title],
      )
      if (duplicate.rowCount) throw new Problem(409, 'Этот материал уже есть в уроке')
      const args = [
        key,
        data.title,
        data.description,
        data.language,
        data.kind,
        data.fileId,
        data.status,
      ]
      if (id) {
        const update = await tx.query(
          `UPDATE materials SET title=$2,description=$3,language=$4,kind=$5,file_id=$6,status=$7,
 published_at=CASE WHEN $7='published' AND status='draft' THEN now() ELSE published_at END,
 updated_at=now(), revision=revision+1 WHERE id=$1 AND revision=$8 AND (kind='c')=($5='c')`,
          [...args, data.revision],
        )
        if (!update.rowCount) throw new Problem(409, 'Версия изменилась. Обновите список материалов')
      } else {
        await tx.query(
          `INSERT INTO materials(id,title,description,language,kind,file_id,status,published_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $7='published' THEN now() END)`,
          args,
        )
      }
      await tx.query(
        'INSERT INTO lesson_materials VALUES ($1,$2,1) ON CONFLICT(material_id,position) DO UPDATE SET lesson_id=excluded.lesson_id',
        [lessonId, key],
      )
      return { id: key }
    })
  }
}
