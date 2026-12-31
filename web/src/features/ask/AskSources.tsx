import type { AskSourceDto } from '../../api/client';
import { sourceView } from './sources';

/** What an answer was based on: everything the model was given. */
export function AskSources(props: { sources: readonly AskSourceDto[] }) {
  return (
    <div className="space-y-6 text-xs text-(--text-secondary)">
      {props.sources.map((source, i) => (
        <Source key={i} source={source} />
      ))}
    </div>
  );
}

function Source(props: { source: AskSourceDto }) {
  const view = sourceView(props.source);
  return (
    <section aria-label={view.title}>
      <h3 className="font-medium text-(--text-primary)">{view.title}</h3>
      {view.units && <p className="mt-0.5 text-(--text-muted)">{view.units}</p>}
      {view.figures.length > 0 && (
        <dl className="mt-2 grid max-w-md grid-cols-[auto_1fr] gap-x-6 gap-y-1">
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
