import { marked } from 'marked'
import DOMPurify from 'dompurify'

/** 마크다운을 안전한 HTML로 변환합니다. (AI 답변은 반드시 sanitize) */
export function renderMarkdown(markdown, { breaks = false } = {}) {
  return DOMPurify.sanitize(marked.parse(markdown, { gfm: true, breaks, async: false }))
}
