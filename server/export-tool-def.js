import Ajv from 'ajv'
import { PRESET_META } from '../lib/export/presets.js'

export const SUPPORTED_FORMATS = ['xlsx', 'pdf', 'docx', 'md', 'txt', 'html', 'csv']
export const SUPPORTED_PRESETS = Object.keys(PRESET_META)

export const exportToolDefinition = {
  type: 'function',
  function: {
    name: 'export_file',
    description:
      '将查询结果、推荐名单、特定条件筛选导师（如5星高口碑、零风险、可实习不打卡、可指导博士、某学院/某方向）、收藏候选库、导师对比、单人导师档案、或本轮自定义分析/套磁方案导出为可供用户一键下载的文件。支持 Excel(.xlsx)、PDF(.pdf)、Word(.docx)、Markdown(.md)、纯文本(.txt)、HTML(.html) 与 CSV(.csv)；暂不支持 PPT/PPTX。用户要求导出任何格式或结果时立即调用，生成持久下载卡片。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        format: {
          type: 'string',
          enum: SUPPORTED_FORMATS,
          description: '目标文件格式，默认 xlsx；不支持 ppt/pptx。',
        },
        kind: {
          type: 'string',
          enum: ['preset', 'mentors', 'comparison', 'dossier', 'artifact', 'chat', 'custom'],
          description: '导出内容类型，可根据参数自动推断。',
        },
        preset: {
          type: 'string',
          enum: SUPPORTED_PRESETS,
          description: '快捷预设类型：five_star(5星导师)、zero_risk(零风险)、internship_no_clock(可实习不打卡)、doctoral(可导博)、library(我的候选库)、comparison(当前对比)、all(全部导师)。',
        },
        from: {
          type: 'string',
          description: '已有 query 或 search 工具结果引用 ref（如 t1），直接导出该结果行。',
        },
        mentors: {
          type: 'array',
          minItems: 1,
          maxItems: 2000,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              key: { type: 'string' },
              name: { type: 'string' },
              college: { type: 'string' },
            },
          },
          description: '指定要导出的导师列表（可传 key 或 name/college）。',
        },
        name: {
          type: 'string',
          maxLength: 120,
          description: '报告标题或自定义导出文件名（不含后缀亦可）。',
        },
        scope: {
          type: 'string',
          enum: ['library', 'comparison'],
          description: '工作台范围：library 候选库 / comparison 当前对比。',
        },
        filters: {
          type: 'array',
          items: { type: 'string' },
          description: '速查筛选条件 ID，如 rating_5、zero_risk、internship_ok、no_clock、doctoral、no_paper、personal、high_pay 等。',
        },
        colleges: {
          type: 'array',
          items: { type: 'string' },
          description: '限定学院名称列表。',
        },
        query: {
          type: 'string',
          description: '关键词检索（姓名、方向、课题组）。',
        },
        direction_mode: {
          type: 'string',
          enum: ['and', 'or'],
        },
        content: {
          type: 'string',
          description: '用于 custom 导出的 Markdown 正文（如定制分析、套磁邮件、个人建议）。',
        },
        tables: {
          type: 'array',
          items: { type: 'object' },
          description: '用于 custom 导出的结构化表格数组。',
        },
        fields: {
          type: 'array',
          items: { type: 'string' },
          description: '指定导出的导师字段或对比维度列表。',
        },
        include_notes: {
          type: 'boolean',
          description: '是否附带用户个人备注与联系进度，默认 true。',
        },
      },
      required: ['format'],
    },
  },
}

export const validateExportArgs = new Ajv({ strict: false }).compile(exportToolDefinition.function.parameters)

export function validateExportAction(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('导出参数必须是对象')
  }
  const format = String(input.format ?? 'xlsx').toLowerCase().trim()
  if (format === 'ppt' || format === 'pptx') {
    throw new Error('暂不支持导出 PPT/PPTX 格式，请选择 Excel (.xlsx)、PDF (.pdf)、Word (.docx)、Markdown (.md) 或纯文本 (.txt)')
  }
  if (!SUPPORTED_FORMATS.includes(format)) {
    throw new Error(`不支持的导出格式：${format || '空'}（支持 ${SUPPORTED_FORMATS.join(' / ')}）`)
  }
}
