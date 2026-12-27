import { useState, useMemo } from 'react';
import { ChevronUp, ChevronDown, ChevronsUpDown } from 'lucide-react';

export function Table({
  columns,
  data,
  onRowClick,
  emptyState,
  sortKey: controlledSortKey,
  sortDir: controlledSortDir,
  onSortChange,
}) {
  const [internalSortKey, setInternalSortKey] = useState(null);
  const [internalSortDir, setInternalSortDir] = useState('asc');

  const isControlled = onSortChange !== undefined;
  const sortKey = isControlled ? controlledSortKey : internalSortKey;
  const sortDir = isControlled ? controlledSortDir : internalSortDir;

  const handleSort = (key) => {
    if (isControlled) {
      if (sortKey === key) {
        onSortChange(key, sortDir === 'asc' ? 'desc' : 'asc');
      } else {
        onSortChange(key, 'asc');
      }
    } else {
      if (sortKey === key) {
        setInternalSortDir(sortDir === 'asc' ? 'desc' : 'asc');
      } else {
        setInternalSortKey(key);
        setInternalSortDir('asc');
      }
    }
  };

  const sorted = useMemo(() => {
    if (isControlled || !sortKey) return data;
    return [...data].sort((a, b) => {
      const av = a[sortKey] ?? '';
      const bv = b[sortKey] ?? '';
      const cmp = String(av).localeCompare(String(bv), undefined, { numeric: true });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [data, sortKey, sortDir, isControlled]);

  if (data.length === 0 && emptyState) return emptyState;

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-light-outline-variant">
            {columns.map((col) => (
              <th
                key={col.key}
                className={`px-4 py-3 text-left text-xs font-semibold text-light-on-surface-variant uppercase tracking-wide whitespace-nowrap
                  ${col.sortable ? 'cursor-pointer select-none hover:text-light-on-surface' : ''}`}
                style={col.width ? { width: col.width } : {}}
                onClick={col.sortable ? () => handleSort(col.key) : undefined}
              >
                <div className="flex items-center gap-1">
                  {col.label}
                  {col.sortable && (
                    <span className="text-light-outline">
                      {sortKey === col.key
                        ? sortDir === 'asc' ? <ChevronUp size={12} className="text-light-secondary" /> : <ChevronDown size={12} className="text-light-secondary" />
                        : <ChevronsUpDown size={12} />
                      }
                    </span>
                  )}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-light-outline-variant/60">
          {sorted.map((row, idx) => (
            <tr
              key={row.id ?? idx}
              className={`hover:bg-light-surface-container-low/70 transition-colors ${onRowClick ? 'cursor-pointer' : ''}`}
              onClick={() => onRowClick?.(row)}
            >
              {columns.map((col) => (
                <td key={col.key} className="px-4 py-3 text-light-on-surface whitespace-nowrap">
                  {col.render ? col.render(row) : row[col.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search...' }) {
  return (
    <div className="relative">
      <svg className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M11 19A8 8 0 1 1 11 3a8 8 0 0 1 0 16z" />
      </svg>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="pl-9 pr-4 py-2 text-sm border border-light-outline-variant rounded-lg focus:outline-none focus:border-light-secondary focus:ring-1 focus:ring-light-secondary w-full bg-light-surface-container-lowest text-light-on-surface placeholder-light-outline"
      />
    </div>
  );
}

export function FilterSelect({ value, onChange, options, placeholder = 'All' }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="px-3 py-2 text-sm border border-light-outline-variant rounded-lg focus:outline-none focus:border-light-secondary bg-light-surface-container-lowest text-light-on-surface cursor-pointer"
    >
      <option value="">{placeholder}</option>
      {options.map((opt) => (
        <option key={opt.value ?? opt} value={opt.value ?? opt}>
          {opt.label ?? opt}
        </option>
      ))}
    </select>
  );
}

export function Pagination({ page, totalPages, onPageChange }) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center gap-1 text-sm">
      <button
        disabled={page === 1}
        onClick={() => onPageChange(page - 1)}
        className="px-3 py-1.5 border border-light-outline-variant rounded-lg text-light-on-surface-variant hover:bg-light-surface-container-low disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
      >
        ←
      </button>
      {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
        <button
          key={p}
          onClick={() => onPageChange(p)}
          className={`w-8 h-8 rounded-lg text-sm font-medium cursor-pointer ${p === page ? 'bg-light-primary text-light-on-primary' : 'text-light-on-surface-variant hover:bg-light-surface-container-low'}`}
        >
          {p}
        </button>
      ))}
      <button
        disabled={page === totalPages}
        onClick={() => onPageChange(page + 1)}
        className="px-3 py-1.5 border border-light-outline-variant rounded-lg text-light-on-surface-variant hover:bg-light-surface-container-low disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
      >
        →
      </button>
    </div>
  );
}
