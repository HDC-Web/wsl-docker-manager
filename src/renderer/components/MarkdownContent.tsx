import { isValidElement, useState, type ReactElement, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CheckOutlined, CopyOutlined } from '@ant-design/icons'

type CodeProps = { className?: string; children?: ReactNode }

function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (isValidElement<CodeProps>(node)) return nodeText(node.props.children)
  return ''
}

function firstElement(node: ReactNode): ReactElement<CodeProps> | null {
  const list = Array.isArray(node) ? node : [node]
  for (const item of list) {
    if (isValidElement<CodeProps>(item)) return item
  }
  return null
}

function fallbackCopy(text: string): boolean {
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(area)
  return ok
}

function CodeBlock({ children }: { children?: ReactNode }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const codeEl = firstElement(children)
  const language = (codeEl?.props.className ?? '').replace(/^language-/, '').trim() || 'text'
  const text = nodeText(codeEl?.props.children ?? children).replace(/\n$/, '')

  const copy = async (): Promise<void> => {
    let ok = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
        ok = true
      }
    } catch {
      ok = false
    }
    if (!ok) ok = fallbackCopy(text)
    if (ok) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    }
  }

  return (
    <div className="md-code-block">
      <div className="md-code-head">
        <span className="md-code-lang">{language}</span>
        <button type="button" className="md-code-copy" onClick={() => void copy()}>
          {copied ? <CheckOutlined /> : <CopyOutlined />}
          {copied ? ' 已复制' : ' 复制'}
        </button>
      </div>
      <pre className="md-code-pre"><code>{text}</code></pre>
    </div>
  )
}

const components: Components = {
  pre({ children }) {
    return <CodeBlock>{children}</CodeBlock>
  },
  code({ children, className }) {
    // 代码块已被 pre 组件接管，这里只处理行内代码
    if (className && /language-/.test(className)) {
      return <code className={className}>{children}</code>
    }
    return <code className="md-inline-code">{children}</code>
  },
  table({ children }) {
    return (
      <div className="md-table-wrap">
        <table>{children}</table>
      </div>
    )
  },
  a({ href, children }) {
    return (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    )
  }
}

export default function MarkdownContent({ content }: { content: string }): React.JSX.Element {
  return (
    <div className="md-content">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  )
}
