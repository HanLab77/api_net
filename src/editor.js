// CodeMirror 6 기반 파이썬 코드 에디터
import { EditorView, basicSetup } from 'codemirror'
import { EditorState, Prec, StateEffect, StateField } from '@codemirror/state'
import { Decoration, keymap } from '@codemirror/view'
import { indentWithTab } from '@codemirror/commands'
import { python } from '@codemirror/lang-python'
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'

// IDE 문법 강조 (색상은 style.css의 --syn-* 변수)
const ideHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.operatorKeyword], color: 'var(--syn-keyword)', fontWeight: '600' },
  { tag: [t.string, t.special(t.string)], color: 'var(--syn-string)' },
  { tag: t.comment, color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.number, t.bool, t.null], color: 'var(--syn-number)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--syn-function)' },
  { tag: [t.definition(t.variableName), t.definition(t.function(t.variableName)), t.className], color: 'var(--syn-def)', fontWeight: '600' },
  { tag: [t.self, t.special(t.variableName)], color: 'var(--syn-self)', fontStyle: 'italic' },
  { tag: t.propertyName, color: 'var(--syn-property)' },
  { tag: [t.operator, t.punctuation, t.bracket], color: 'var(--syn-operator)' },
  { tag: t.variableName, color: 'var(--syn-variable)' },
  { tag: t.invalid, color: 'var(--syn-invalid)', textDecoration: 'underline wavy' },
])

const ideTheme = EditorView.theme(
  {
    '&': { height: '100%', fontSize: '14.5px', color: 'var(--ide-text)', backgroundColor: 'var(--ide-bg)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.75' },
    '.cm-content': { padding: '16px 0', caretColor: 'var(--ide-caret)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ide-caret)', borderLeftWidth: '2px' },
    '.cm-gutters': { backgroundColor: 'var(--ide-bg)', color: 'var(--ide-gutter)', border: 'none', paddingLeft: '8px' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 14px 0 6px', minWidth: '34px' },
    '.cm-activeLine': { backgroundColor: 'var(--ide-active)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--ide-text)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
      { backgroundColor: 'var(--ide-selection)' },
    '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--ide-selection)', outline: '1px solid var(--ide-gutter)' },
    '.cm-foldGutter .cm-gutterElement': { color: 'var(--ide-gutter)' },
    '.cm-foldPlaceholder': { backgroundColor: 'var(--ide-active)', border: 'none', color: 'var(--ide-text)' },
    '.cm-tooltip': { backgroundColor: 'var(--ide-panel)', color: 'var(--ide-text)', border: '1px solid var(--ide-border)', borderRadius: '8px' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--primary)', color: '#fff' },
    '.cm-error-line': { backgroundColor: 'var(--ide-error-line)', boxShadow: 'inset 3px 0 0 var(--danger)' },
    '.cm-panels': { backgroundColor: 'var(--ide-panel)', color: 'var(--ide-text)' },
    '.cm-searchMatch': { backgroundColor: 'rgba(245, 158, 11, 0.25)' },
  },
  { dark: true },
)

// 오류가 난 줄 강조
const setErrorLine = StateEffect.define()
const errorLineField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    if (tr.docChanged) deco = Decoration.none
    for (const effect of tr.effects) {
      if (!effect.is(setErrorLine)) continue
      if (effect.value == null) {
        deco = Decoration.none
      } else {
        const line = tr.state.doc.line(Math.min(Math.max(effect.value, 1), tr.state.doc.lines))
        deco = Decoration.set([Decoration.line({ class: 'cm-error-line' }).range(line.from)])
      }
    }
    return deco
  },
  provide: (field) => EditorView.decorations.from(field),
})

/**
 * @param {{ parent: HTMLElement, onChange: (code: string) => void, onRun: () => void, onGrade: () => void }} options
 */
export function createEditor({ parent, onChange, onRun, onGrade }) {
  const extensions = [
    basicSetup,
    python(),
    indentUnit.of('    '),
    EditorState.tabSize.of(4),
    ideTheme,
    syntaxHighlighting(ideHighlight),
    errorLineField,
    Prec.highest(
      keymap.of([
        { key: 'Mod-Enter', run: () => (onRun(), true) },
        { key: 'Mod-Shift-Enter', run: () => (onGrade(), true) },
      ]),
    ),
    keymap.of([indentWithTab]),
    EditorView.contentAttributes.of({ 'aria-label': '파이썬 코드 에디터' }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) onChange(update.state.doc.toString())
    }),
  ]

  const view = new EditorView({ parent, state: EditorState.create({ doc: '', extensions }) })

  return {
    getCode: () => view.state.doc.toString(),
    /** 차시를 바꿀 때 사용. 되돌리기 기록도 새로 시작합니다. */
    setCode(code) {
      view.setState(EditorState.create({ doc: code, extensions }))
    },
    /** 되돌리기(Ctrl+Z)가 가능하도록 내용을 교체합니다. */
    replaceCode(code) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: code } })
    },
    markErrorLine(lineNumber) {
      view.dispatch({ effects: setErrorLine.of(lineNumber) })
    },
    clearErrorLine() {
      view.dispatch({ effects: setErrorLine.of(null) })
    },
    gotoLine(lineNumber) {
      const line = view.state.doc.line(Math.min(Math.max(lineNumber, 1), view.state.doc.lines))
      view.dispatch({ selection: { anchor: line.to }, scrollIntoView: true })
      view.focus()
    },
    focus: () => view.focus(),
  }
}
