export function DifficultyBadge({ difficulty }) {
  const map = {
    Easy: 'badge-easy',
    Medium: 'badge-medium',
    Hard: 'badge-hard',
  };
  return (
    <span className={map[difficulty] || 'badge-easy'}>
      {difficulty}
    </span>
  );
}

export function StatusBadge({ status }) {
  const map = {
    // New status values
    'Solved Independently': 'bg-light-secondary-container text-light-on-secondary-container border border-light-secondary/15',
    'Solved With Hint':     'bg-amber-100/80 text-amber-900 border border-amber-300/60',
    'Solved With Help':     'bg-light-surface-container text-light-on-surface border border-light-outline-variant',
    'Unable To Solve':      'bg-light-error-container text-light-on-error-container border border-light-error/20',
    // Legacy fallbacks (keep for any old data)
    'Solved':               'bg-light-secondary-container text-light-on-secondary-container border border-light-secondary/15',
    'Partially Solved':     'bg-amber-100/80 text-amber-900 border border-amber-300/60',
    'Attempted':            'bg-light-surface-container text-light-on-surface border border-light-outline-variant',
    'Unsolved':             'bg-light-error-container text-light-on-error-container border border-light-error/20',
  };
  const cls = map[status] ?? 'bg-light-surface-container text-light-on-surface-variant border border-light-outline-variant';
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${cls}`}>
      {status}
    </span>
  );
}

export function ReviewBadge({ reviewed }) {
  return reviewed ? (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-light-secondary-container text-light-on-secondary-container border border-light-secondary/15">
      <span>✓</span> Reviewed
    </span>
  ) : (
    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant">
      Not Reviewed
    </span>
  );
}

export function TopicTag({ label }) {
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-light-surface-container-low text-light-on-surface border border-light-outline-variant">
      {label}
    </span>
  );
}

export function ConfidenceDots({ rating }) {
  return (
    <div className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <div
          key={i}
          className={`w-2.5 h-2.5 rounded-full ${i <= rating ? 'bg-light-secondary' : 'bg-light-surface-container-high'}`}
        />
      ))}
    </div>
  );
}
