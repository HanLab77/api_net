import { marked } from 'marked'
import DOMPurify from 'dompurify'

/** 마크다운을 안전한 HTML로 변환합니다. (AI 답변은 반드시 sanitize) */
export function renderMarkdown(markdown, { breaks = false } = {}) {
  return DOMPurify.sanitize(marked.parse(fixKoreanEmphasis(markdown), { gfm: true, breaks, async: false }))
}

/**
 * 한국어 조사 앞의 강조 보정
 * 마크다운 규칙상 `**input()**이`처럼 닫는 ** 앞이 문장부호이고 뒤에 한글이 바로 붙으면
 * 굵게 처리되지 않으므로, 코드 블록·인라인 코드를 제외한 부분의 **…**를 <strong>으로 바꿉니다.
 */
function fixKoreanEmphasis(text) {
  return text
    .split(/(```[\s\S]*?```)/g)
    .map((part, i) =>
      i % 2 ? part : part.replace(/\*\*(?=\S)((?:`[^`\n]*`|[^*`\n])+?)(?<!\s)\*\*(?=[가-힣])/g, '<strong>$1</strong>'),
    )
    .join('')
}
