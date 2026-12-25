import type { AskSourceDto } from '../../api/client';
import { sourceView } from './sources';

/** What an answer was based on, folded away until it's wanted. */
export function AskSources(props: { sources: readonly AskSourceDto[] }) {
  if (props.sources.length === 0) {
    return (
      <p className="mt-3 text-xs text-(--text-muted)">Answered without looking up any data.</p>
    );
  }
  return (
    <details className="mt-3 text-xs text-(--text-secondary)">
      <summary className="cursor-pointer text-(--text-muted) hover:text-(--text-primary)">
        Data used: {[...new Set(props.sources.map((s) => s.label))].join(', ')}
      </summary>
      <div className="mt-3 space-y-5">
        {props.sources.map((source, i) => (
          <Source key={i} source={source} />
        ))}
      </div>
    </details>
  );
}

function Source(props: { source: AskSourceDto }) {
  const view = sourceView(props.source);
  return (
    <section aria-label={view.title}>
      <h4 className="font-medium text-(--text-primary)">{view.title}</h4>
      {view.units && <p className="mt-0.5 text-(--text-muted)">{view.units}</p>}
      {view.figures.length > 0 && (
        <dl className="mt-2 grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1">
          {view.figures.map(([label, value]) => (
            <div key={label} className="contents">
              <dt>{label}</dt>
              <dd className="text-right tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {view.tables.map((table) => (
        <div key={table.title} className="mt-2 overflow-x-auto">
          {table.rows.length === 0 ? (
            <p>{table.title}: none</p>
          ) : (
            <table className="w-full text-left tabular-nums">
              <thead>
                <tr className="border-b border-(--border) text-(--text-muted)">
                  {table.columns.map((column) => (
                    <th key={column} scope="col" className="py-1 pr-4 align-bottom font-medium">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, i) => (
                  <tr key={i} className="border-b border-(--hairline)">
                    {row.map((cell, j) => (
                      <td key={j} className="py-1 pr-4 whitespace-nowrap">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
      {view.note && <p className="mt-2 text-(--text-muted)">{view.note}</p>}
    </section>
  );
}
