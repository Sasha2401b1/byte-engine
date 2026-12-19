import { z } from 'zod'
export const idSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/)
const section = z.string().trim().max(12)
const extraLesson = z.object({
  subject: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
  grade: z.coerce.number().int().min(1).max(11),
  lesson: z.number().int().min(1).max(9999).nullable(),
  date: z.iso.date().nullable(),
  section,
})
export const input = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(1000),
    subject: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
    grade: z.coerce.number().int().min(1).max(11),
    kind: z.enum(['n', 's', 'p', 'b', 'c']),
    language: z
      .string()
      .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
      .max(32),
    lesson: z
      .union([z.literal(''), z.coerce.number().int().positive().max(9999)])
      .transform((x) => x || null),
    date: z.union([z.literal(''), z.iso.date()]).transform((x) => x || null),
    status: z.enum(['draft', 'published']),
    fileId: z.uuid(),
    section: section.optional(),
    parent: idSchema.nullable().optional(),
    trashed: z.boolean().optional(),
    lessons: z.array(extraLesson).max(100).optional(),
    attachments: z
      .array(z.object({ fileId: z.uuid(), label: z.string().trim().max(200) }))
      .min(1)
      .max(64)
      .optional(),
    revision: z.number().int().positive().optional(),
  })
  .strict()
export type Input = z.infer<typeof input>
export type Card = Input & {
  id: string
  pages: number
  subjectName: string
  typeName: string
  publishedAt: Date | null
}
