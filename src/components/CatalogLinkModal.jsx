import { useState, useEffect } from 'react';
import { Search, Link as LinkIcon, Check, X, AlertCircle } from 'lucide-react';
import { problemService } from '../services/problemService';

export default function CatalogLinkModal({ isOpen, onClose, problem, onLinked }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (isOpen && problem) {
      setQuery(problem.title || '');
      setError(null);
      if (problem.title) {
        search(problem.title);
      }
    } else {
      setResults([]);
      setError(null);
    }
  }, [isOpen, problem]);

  const search = async (q) => {
    if (!q || !q.trim()) {
      setResults([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await problemService.searchCatalog(q);
      setResults(data || []);
    } catch (err) {
      setError('Failed to search catalog');
    } finally {
      setLoading(false);
    }
  };

  const handleLink = async (catalogId) => {
    if (!problem || !catalogId) return;
    setLinking(true);
    setError(null);
    try {
      await problemService.linkCatalog(problem.id, catalogId);
      onLinked(catalogId);
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to link problem.');
    } finally {
      setLinking(false);
    }
  };

  if (!isOpen || !problem) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
      <div className="bg-white rounded-2xl shadow-xl border border-gray-100 max-w-lg w-full p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-2 bg-indigo-50 text-indigo-600 rounded-lg">
              <LinkIcon size={18} />
            </div>
            <div>
              <h3 className="text-base font-bold text-gray-900">Link to LeetCode Problem</h3>
              <p className="text-xs text-gray-500">Connect &quot;{problem.title}&quot; to the LeetCode catalog</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-xs text-red-700">
            <AlertCircle size={14} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="relative">
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              search(e.target.value);
            }}
            placeholder="Search by LeetCode problem # or title..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none transition-all"
          />
          <Search size={16} className="absolute left-3 top-2.5 text-gray-400" />
        </div>

        <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
          {loading && <p className="text-xs text-gray-400 text-center py-4">Searching catalog...</p>}
          {!loading && results.length === 0 && query.trim() && (
            <p className="text-xs text-gray-400 text-center py-4">No matching catalog problems found.</p>
          )}
          {results.map((item) => (
            <div
              key={item.id}
              className="p-3 rounded-xl border border-gray-100 hover:border-indigo-200 hover:bg-indigo-50/30 flex items-center justify-between gap-3 transition-colors"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-medium text-gray-400">#{item.lc_number}</span>
                  <p className="text-xs font-bold text-gray-900 truncate">{item.title}</p>
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <span
                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                      item.difficulty === 'Easy'
                        ? 'bg-emerald-50 text-emerald-700'
                        : item.difficulty === 'Hard'
                        ? 'bg-rose-50 text-rose-700'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {item.difficulty}
                  </span>
                  {item.topic_tags && item.topic_tags.length > 0 && (
                    <span className="text-[10px] text-gray-400 truncate">
                      {item.topic_tags.slice(0, 2).join(', ')}
                    </span>
                  )}
                </div>
              </div>

              <button
                disabled={linking}
                onClick={() => handleLink(item.id)}
                className="shrink-0 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                {linking ? 'Linking...' : 'Select'}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
