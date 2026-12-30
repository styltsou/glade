import { useState, useEffect, useSyncExternalStore } from 'react'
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

/** The other way of drawing this text, if it holds a drawing. */
function otherDrawing(text: string): string | null {
  const boxed = asciiToBox(text)
  if (boxed !== text) return boxed
  const ascii = boxToAscii(text)
  return ascii !== text ? ascii : null
}

const drawingLabel = (target: string) => (isTextDiagram(target) ? 'Draw with solid lines' : 'Convert to ASCII')

const CodeBlockView = ({ node, editor, updateAttributes, getPos }: NodeViewProps) => {
  const [copied, setCopied] = useState(false)
  // The last rewrite, so switching back gives the exact text, including styles ASCII can't hold.
  const [rewrite, setRewrite] = useState<{ before: string; after: string } | null>(null)
  // Switching between viewing and editing emits `update` without changing the block.
  const editable = useSyncExternalStore(
    (changed) => {
      editor.on('update', changed)
      return () => { editor.off('update', changed) }
    },
    () => editor.isEditable,
  )

  const source = node.textContent
  const other = !editable || !PLAIN_TEXT.includes(node.attrs.language) ? null
    : rewrite?.after === source ? rewrite.before
    : otherDrawing(source)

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
      await writeText(source)
      setCopied(true)
    } catch {
      toast.error("Couldn't copy the code")
    }
  }

  // One ordinary edit, so undo reverses it too.
  const redraw = (text: string) => {
    const pos = getPos()
    if (pos === undefined) return
    const { from } = editor.state.selection
    // The cursor ends up in this block: focusing the editor must not scroll to where it was before.
    const cursor = from > pos && from < pos + node.nodeSize ? from : pos + 1
    const tr = editor.state.tr.insertText(text, pos + 1, pos + node.nodeSize - 1)
    setRewrite({ before: source, after: text })
    editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, cursor)))
    editor.view.focus()
  }

  const label = other === null ? '' : drawingLabel(other)

  return (
    <NodeViewWrapper className={isTextDiagram(source) ? "code-block is-diagram" : "code-block"}>
      <div className="code-block-header" contentEditable={false}>
        <CodeLanguagePicker
          language={node.attrs.language}
          onChange={(language) => updateAttributes({ language })}
          onClose={() => editor.view.focus()}
        />
        <div className="code-block-actions">
        {other !== null && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="code-block-btn" aria-label={label} onClick={() => redraw(other)}>
                <Workflow className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <p>{label}</p>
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