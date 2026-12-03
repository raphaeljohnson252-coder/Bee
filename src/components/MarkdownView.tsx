import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { sanitizeExternalUrl } from '../utils/safeUrl';

interface MarkdownViewProps {
  content: string;
  className?: string;
}

export function MarkdownView({ content, className = '' }: MarkdownViewProps) {
  return (
    <div className={`achievers-prose ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            const safeHref = sanitizeExternalUrl(href);
            if (!safeHref) {
              return <span className="text-slate-700 underline">{children}</span>;
            }
            return (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-900 underline decoration-slate-400 hover:decoration-slate-900 underline-offset-2"
              >
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
