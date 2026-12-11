import {
  BOOK_STATUSES,
  CATEGORIES,
  LANGUAGES,
  LIMITS,
  REPORT_TARGETS,
} from '@shared/constants'
import { z } from 'zod'

const categoryValues = CATEGORIES.map((item) => item.value) as [
  (typeof CATEGORIES)[number]['value'],
  ...(typeof CATEGORIES)[number]['value'][],
]
const languageValues = LANGUAGES.map((item) => item.value) as [
  (typeof LANGUAGES)[number]['value'],
  ...(typeof LANGUAGES)[number]['value'][],
]

export const emailSchema = z
  .string({ required_error: '请输入邮箱' })
  .trim()
  .toLowerCase()
  .email('请输入有效的邮箱地址')
  .max(254, '邮箱过长')

export const passwordSchema = z
  .string({ required_error: '请输入密码' })
  .min(LIMITS.passwordMin, `密码至少 ${LIMITS.passwordMin} 位`)
  .max(LIMITS.passwordMax, `密码不能超过 ${LIMITS.passwordMax} 位`)

export const nameSchema = z
  .string({ required_error: '请输入昵称' })
  .trim()
  .min(1, '请输入昵称')
  .max(LIMITS.name, `昵称不能超过 ${LIMITS.name} 个字符`)

export const signupSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: nameSchema,
})

export const loginSchema = z.object({
  email: emailSchema,
  password: z
    .string({ required_error: '请输入密码' })
    .min(1, '请输入密码')
    .max(200),
})

export const updateProfileSchema = z.object({
  name: nameSchema.optional(),
})

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码').max(200),
  newPassword: passwordSchema,
})

export const deleteAccountSchema = z.object({
  password: z.string().min(1, '请输入密码以确认').max(200),
})

export const importBookSchema = z.object({
  uploadId: z.string().uuid('上传凭证无效'),
  coverUploadId: z.string().uuid('封面上传凭证无效').optional(),
  title: z.string().trim().min(1, '请输入书名').max(LIMITS.title, '书名过长'),
  author: z.string().trim().max(LIMITS.author, '作者名过长').optional(),
  status: z.enum(BOOK_STATUSES).optional(),
  fileSize: z.number().int().positive().optional(),
})

export const bookUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(LIMITS.title).optional(),
    author: z.string().trim().max(LIMITS.author).nullable().optional(),
    status: z.enum(BOOK_STATUSES).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: '没有需要更新的内容',
  })

export const progressSchema = z.object({
  cfi: z.string().min(1, '阅读位置无效').max(2000),
  percentage: z.number().min(0).max(1),
})

export const bookmarkSchema = z.object({
  cfi: z.string().min(1, '阅读位置无效').max(2000),
  label: z.string().trim().max(160).default(''),
  percentage: z.number().min(0).max(1).default(0),
})

export const annotationSchema = z.object({
  cfi: z.string().min(1, '阅读位置无效').max(2000),
  type: z.enum(['highlight', 'underline', 'note']),
  color: z.string().trim().max(20).default('yellow'),
  text: z.string().trim().max(2000).default(''),
  note: z.string().trim().max(2000).optional(),
})

export const annotationUpdateSchema = z
  .object({
    color: z.string().trim().max(20).optional(),
    note: z.string().trim().max(2000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: '没有需要更新的内容',
  })

export const submitPublicSchema = z.object({
  bookId: z.string().uuid('书籍无效'),
  description: z
    .string()
    .trim()
    .max(LIMITS.description, '简介过长')
    .default(''),
  category: z.enum(categoryValues, { message: '请选择分类' }),
  language: z.enum(languageValues, { message: '请选择语言' }),
  tags: z
    .array(z.string().trim().min(1).max(LIMITS.tagLength))
    .max(LIMITS.tags, `最多 ${LIMITS.tags} 个标签`)
    .default([]),
})

export const reviewSchema = z.object({
  rating: z.number().int().min(1, '请选择评分').max(5),
  content: z
    .string()
    .trim()
    .min(5, '书评至少需要 5 个字')
    .max(LIMITS.review, `书评不能超过 ${LIMITS.review} 个字`),
})

export const reportSchema = z.object({
  targetType: z.enum(REPORT_TARGETS),
  targetId: z.string().min(1).max(100),
  reason: z.string().trim().min(2, '请填写举报原因').max(300, '举报原因过长'),
})

const readerSettingsSchema = z.object({
  theme: z.enum(['light', 'sepia', 'dark']).default('light'),
  appTheme: z.enum(['light', 'dark', 'system']).default('system'),
  fontSize: z.number().min(12).max(40).default(18),
  lineHeight: z.number().min(1.2).max(2.6).default(1.7),
  margin: z.number().min(0).max(160).default(32),
  flow: z.enum(['paginated', 'scrolled']).default('paginated'),
})

export const settingsSchema = z.object({
  reader: readerSettingsSchema.default({} as never),
})

export const adminSubmissionActionSchema = z.object({
  note: z.string().trim().max(500).optional(),
})

export const adminUserUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    status: z.enum(['active', 'banned']).optional(),
    role: z.enum(['user', 'admin']).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: '没有需要更新的内容',
  })

export const resolveReportSchema = z.object({
  action: z.enum([
    'dismiss',
    'hide_review',
    'remove_book',
    'ban_user',
    'resolve',
  ]),
  note: z.string().trim().max(500).optional(),
})
