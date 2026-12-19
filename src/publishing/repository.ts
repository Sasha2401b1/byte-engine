import type { Files } from './files.ts'
import type { Pool, PoolClient } from 'pg'
import { randomUUID } from 'node:crypto'
import { transaction } from '../core/database.ts'
import { Problem } from '../core/config.ts'
import type { Card, Input } from './model.ts'

const selectCards = `SELECT m.id,m.title,m.description,m.language,m.kind,m.status,m.file_id AS "fileId",
 EXISTS(SELECT FROM studio_projects sp WHERE sp.material=m.id) AS studio, m.revision,m.parent,m.trashed,l.section,
 (SELECT json_agg(json_build_object('fileId',a.file_id,'label',a.label,'format',af.format) ORDER BY a.position)
 FROM attachments a JOIN files af ON af.id=a.file_id WHERE a.material_id=m.id) attachments,
 (SELECT coalesce(json_agg(json_build_object('subject',x.subject,'grade',x.grade,'lesson',x.number,'date',to_char(x.lesson_date,'YYYY-MM-DD'),'section',x.section) ORDER BY y.position),'[]')
 FROM lesson_materials y JOIN lessons x ON x.id=y.lesson_id WHERE y.material_id=m.id AND y.position>1) lessons,
 m.published_at AS "publishedAt",l.grade,l.subject,l.number AS lesson,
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
  async list(publicOnly: boolean, legacy = false) {
    return (
      await this.db.query<Card>(
        selectCards +
          (publicOnly
            ? " WHERE m.status='published' " +
              (legacy ? 'AND NOT EXISTS(SELECT FROM imports WHERE material_id=m.id)' : '') +
              ' ORDER BY m.sort_index NULLS FIRST,m.published_at DESC'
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
  async save(data: Input, id?: string, link?: (tx: PoolClient, key: string) => Promise<void>) {
    return transaction(this.db, async (tx) => {
      const old = id
        ? (await tx.query<Card>(selectCards + ' WHERE m.id=$1 FOR UPDATE OF m', [id])).rows[0]
        : undefined
      if (id && (!old || old.revision !== data.revision))
        throw new Problem(409, 'Обновите список материалов')
      if (old) await tx.query('INSERT INTO history VALUES($1,$2,$3)', [id, old.revision, old])
      const parent = data.parent === undefined ? old?.parent : data.parent
      if (
        parent &&
        (parent === id ||
          !(
            await tx.query('SELECT id FROM materials WHERE id=$1 AND parent IS NULL FOR UPDATE', [
              parent,
            ])
          ).rowCount ||
          (await tx.query('SELECT 1 FROM materials WHERE parent=$1', [id])).rowCount)
      )
        throw new Problem(400, 'Неверная основная карточка')
      const links = data.attachments ?? [
        { fileId: data.fileId, label: old?.attachments?.[0].label ?? '' },
        ...(old?.attachments?.slice(1) ?? []),
      ]
      if (links[0].fileId !== data.fileId || (data.trashed && data.status !== 'draft'))
        throw new Problem(400, 'Проверьте основной файл и статус')
      for (const link of links.slice(1)) {
        const extra = (
          await tx.query("SELECT * FROM files WHERE id=$1 AND format IN ('pdf','step')", [link.fileId])
        ).rows[0]
        if (!extra) throw new Problem(400, 'Неверное вложение')
        if (data.status === 'published') await this.files.verify(link.fileId, extra, tx)
      }
      const file = await tx.query('SELECT format,sha256,pages FROM files WHERE id=$1 FOR UPDATE', [
        data.fileId,
      ])
      if (file.rows[0]?.format !== (data.kind === 'c' ? 'comic' : 'pdf'))
        throw new Problem(400, 'Файл не соответствует типу материала')
      if (data.status === 'published') await this.files.verify(data.fileId, file.rows[0], tx)
      const lessons = [
        { ...data, section: data.section ?? old?.section ?? '' },
        ...(data.lessons ?? old?.lessons ?? []),
      ]
      const subjects = [...new Set(lessons.map((l) => l.subject))]
      if (
        (await tx.query('SELECT FROM subjects WHERE id=ANY($1)', [subjects])).rowCount !==
        subjects.length
      )
        throw new Problem(400, 'Неизвестный предмет')
      const ids: number[] = []
      for (const l of lessons) {
        const result = await tx.query(
          `INSERT INTO lessons(subject,grade,number,lesson_date,section) VALUES($1,$2,$3,$4,$5)
 ON CONFLICT(subject,grade,number,lesson_date,section) DO UPDATE SET grade=excluded.grade RETURNING id`,
          [l.subject, l.grade, l.lesson, l.date, l.section],
        )
        ids.push(result.rows[0].id)
      }
      if (new Set(ids).size !== ids.length) throw new Problem(400, 'Повтор урока')
      const lessonId = ids[0]
      const key = id ?? randomUUID()
      const duplicate = await tx.query(
        `SELECT 1 FROM materials m JOIN lesson_materials lm ON lm.material_id=m.id
 WHERE m.file_id=$1 AND lm.lesson_id=$2 AND m.id<>$3 AND m.kind=$4 AND lower(m.title)=lower($5)`,
        [data.fileId, lessonId, key, data.kind, data.title],
      )
      if (!id && !parent && duplicate.rowCount) throw new Problem(409, 'Этот материал уже есть в уроке')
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
 trashed=false,updated_at=now(), revision=revision+1 WHERE id=$1 AND revision=$8 AND (kind='c')=($5='c')`,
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
      await tx.query('UPDATE materials SET parent=$2,trashed=$3 WHERE id=$1', [
        key,
        parent,
        data.trashed ?? false,
      ])
      await tx.query('DELETE FROM lesson_materials WHERE material_id=$1', [key])
      await tx.query(
        'INSERT INTO lesson_materials SELECT id,$1,n FROM unnest($2::int[]) WITH ORDINALITY t(id,n)',
        [key, ids],
      )
      await tx.query('DELETE FROM attachments WHERE material_id=$1', [key])
      for (const [i, link] of links.entries())
        await tx.query('INSERT INTO attachments VALUES($1,$2,$3,$4)', [
          key,
          i + 1,
          link.fileId,
          link.label,
        ])
      await link?.(tx, key)
      return { id: key }
    })
  }
}
