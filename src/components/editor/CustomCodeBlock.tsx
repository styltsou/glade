import { useState, useEffect } from 'react'
import { Workflow } from 'lucide-react'
import { TextSelection } from '@tiptap/pm/state'
import { CopyIcon } from '@/components/ui/icon-swap'
import { NodeViewWrapper, NodeViewContent, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { CodeLanguagePicker } from './CodeLanguagePicker'
import type { Attributes } from '@tiptap/core'
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { toast } from 'sonner'
import { isTextDiagram } from '@/lib/textDiagram'
import { asciiToBox, boxToAscii } from '@/lib/asciiToBox'
import { codePairs } from './codePairs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** Languages in which `+---+` is a drawing and not code. */
const PLAIN_TEXT = [null, '', 'text', 'txt', 'plaintext']

const CodeBlockView = ({ node, editor, updateAttributes, getPos }: NodeViewProps) => {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let iconTimer: ReturnType<typeof setTimeout>
    if (copied) {
      iconTimer = setTimeout(() => {
        setCopied(false)
      }, 1700)
      
      return () => {
        if (iconTimer) clearTimeout(iconTimer)
      }
    }
  }, [copied])

  const copyToClipboard = async () => {
    try {
      // The webview's clipboard API is not reliably allowed; the rest of the app copies this way too.
      await writeText(node.textContent)
      setCopied(true)
    } catch {
      toast.error("Couldn't copy the code")
    }
  }

  // ASCII drawings can be redrawn with solid lines, and solid ones turned back.
  let redraw: { label: string; text: string } | null = null
  if (editor.isEditable && PLAIN_TEXT.includes(node.attrs.language)) {
    const text = node.textContent
    const boxed = asciiToBox(text)
    if (boxed !== text) redraw = { label: 'Draw with solid lines', text: boxed }
    else if (boxToAscii(text) !== text) redraw = { label: 'Convert to ASCII', text: boxToAscii(text) }
  }

  // One ordinary edit, so undo reverses it.
  const applyRedraw = (text: string) => {
    const pos = getPos()
    if (pos === undefined) return
    const { from } = editor.state.selection
    // The cursor ends up in this block: focusing the editor must not scroll to where it was before.
    const cursor = from > pos && from < pos + node.nodeSize ? from : pos + 1
    const tr = editor.state.tr.insertText(text, pos + 1, pos + node.nodeSize - 1)
    editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, cursor)))
    editor.view.focus()
  }

  return (
    <NodeViewWrapper className={isTextDiagram(node.textContent) ? "code-block is-diagram" : "code-block"}>
      <div className="code-block-header" contentEditable={false}>
        <CodeLanguagePicker
          language={node.attrs.language}
          onChange={(language) => updateAttributes({ language })}
          onClose={() => editor.view.focus()}
        />
        <div className="code-block-actions">
        {redraw && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="code-block-btn" aria-label={redraw.label} onClick={() => applyRedraw(redraw.text)}>
                <Workflow className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <p>{redraw.label}</p>
            </TooltipContent>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="code-block-btn"
              aria-label={copied ? "Copied" : "Copy code"}
              onClick={copyToClipboard}
            >
              <CopyIcon copied={copied} className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <p>{copied ? "Copied" : "Copy code"}</p>
          </TooltipContent>
        </Tooltip>
        </div>
      </div>
      <div className="code-block-content">
        <pre>
          <NodeViewContent as="div" className="inline" />
        </pre>
      </div>
    </NodeViewWrapper>
  )
}

export const CustomCodeBlock = CodeBlockLowlight.extend({
  // `defaultLanguage` only picks the grammar for a block without one; the
  // block itself keeps no language, so its fence stays bare in the file.
  addAttributes() {
    const attributes: Attributes = this.parent?.() ?? {}
    return { ...attributes, language: { ...attributes.language, default: null } }
  },

  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), codePairs(this.name)]
  },

  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView)
  },
})