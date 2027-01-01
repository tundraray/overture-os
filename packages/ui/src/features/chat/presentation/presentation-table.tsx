'use client';

import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react';
import { useState } from 'react';
import { useLocale } from 'use-intl';

import type { PresentBlock } from '@overture-os/contracts';

type Table = Extract<PresentBlock, { kind: 'table' }>;

interface Sort {
  column: number;
  direction: 'ascending' | 'descending';
}

/** A cell as a number when all of it reads as one (spaces and a decimal comma allowed), else `null`. */
function numberOf(cell: string): number | null {
  const text = cell.replaceAll(/[\s ]/g, '').replace(',', '.');
  return text !== '' && /^[-+]?\d*\.?\d+(?:e[-+]?\d+)?%?$/i.test(text)
    ? Number.parseFloat(text)
    : null;
}

/**
 * The report's table: a click on a column's header sorts the rows by it, again reverses them, a third time restores
 * the report's order. Cells that read as numbers compare as numbers; the sort stays in the browser.
 */
export function PresentationTable({ table }: { table: Table }) {
  const locale = useLocale();
  const [sort, setSort] = useState<Sort | null>(null);

  const rows =
    sort === null
      ? table.rows
      : table.rows.toSorted((a, b) => {
          const left = a[sort.column] ?? '';
          const right = b[sort.column] ?? '';
          const [x, y] = [numberOf(left), numberOf(right)];

          const order =
            x !== null && y !== null
              ? x - y
              : left.localeCompare(right, locale, { numeric: true });

          return sort.direction === 'ascending' ? order : -order;
        });

  const next = (column: number): Sort | null => {
    if (sort?.column !== column) return { column, direction: 'ascending' };

    return sort.direction === 'ascending'
      ? { column, direction: 'descending' }
      : null;
  };

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-caption">
        <thead>
          <tr>
            {table.columns.map((column, i) => (
              <th
                key={i}
                scope="col"
                className="p-0 font-medium"
                aria-sort={sort?.column === i ? sort.direction : undefined}
              >
                <button
                  type="button"
                  className="focus-inset flex w-full items-center gap-1 p-2 text-left"
                  onClick={() => setSort(next(i))}
                >
                  {column}
                  {sort?.column === i &&
                    (sort.direction === 'ascending' ? (
                      <ArrowUpIcon className="size-3 shrink-0" aria-hidden />
                    ) : (
                      <ArrowDownIcon className="size-3 shrink-0" aria-hidden />
                    ))}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-border border-t">
              {row.map((cell, j) => (
                <td key={j} className="p-2 align-top break-words">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
