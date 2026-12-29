import ReactMarkdown from 'react-markdown';
import { Link } from 'react-router-dom';
import changelog from '../../../../CHANGELOG.md?raw';
import { PageHeader } from '../../components/PageHeader';

export function ChangelogPage() {
  return (
    <section>
      <PageHeader
        title="Changelog"
        kicker="RivianMate"
        action={
          <Link
            to="/settings"
            className="text-sm text-(--text-secondary) underline-offset-4 hover:underline"
          >
            Back to Settings
          </Link>
        }
      />
      <article className="max-w-3xl space-y-5 text-sm leading-7 text-(--text-secondary)">
        <ReactMarkdown
          components={{
            h1: ({ children }) => (
              <h2 className="text-xl font-semibold tracking-tight text-(--text-primary)">
                {children}
              </h2>
            ),
            h2: ({ children }) => (
              <h2 className="border-b border-(--hairline) pb-2 pt-5 text-lg font-semibold text-(--text-primary)">
                {children}
              </h2>
            ),
            h3: ({ children }) => (
              <h3 className="pt-3 text-base font-semibold text-(--text-primary)">{children}</h3>
            ),
            p: ({ children }) => <p>{children}</p>,
            ul: ({ children }) => <ul className="list-disc space-y-1 pl-6">{children}</ul>,
            ol: ({ children }) => <ol className="list-decimal space-y-1 pl-6">{children}</ol>,
            li: ({ children }) => <li className="pl-1">{children}</li>,
            a: ({ href, children }) => (
              <a
                href={href}
                target="_blank"
                rel="noreferrer noopener"
                className="text-(--text-primary) underline underline-offset-4"
              >
                {children}
              </a>
            ),
            strong: ({ children }) => (
              <strong className="font-semibold text-(--text-primary)">{children}</strong>
            ),
            code: ({ children }) => (
              <code className="rounded bg-(--surface-2) px-1.5 py-0.5 text-xs">{children}</code>
            ),
            hr: () => <hr className="border-(--hairline)" />,
          }}
        >
          {changelog}
        </ReactMarkdown>
      </article>
    </section>
  );
}
