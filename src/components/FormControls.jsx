import { forwardRef } from 'react';

// Base input
export const Input = forwardRef(function Input({ label, error, hint, required, className = '', ...props }, ref) {
  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label className="text-xs font-semibold text-light-on-surface">
          {label} {required && <span className="text-light-error">*</span>}
        </label>
      )}
      <input
        ref={ref}
        className={`
          w-full px-3 py-2 text-sm bg-light-surface-container-lowest border rounded-lg outline-none transition-colors duration-150
          placeholder-light-outline text-light-on-surface
          ${error
            ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
            : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'}
          ${className}
        `}
        {...props}
      />
      {hint && !error && <p className="text-xs text-light-outline">{hint}</p>}
      {error && <p className="text-xs text-light-error">{error}</p>}
    </div>
  );
});

// Textarea
export const Textarea = forwardRef(function Textarea({ label, error, hint, required, rows = 3, className = '', ...props }, ref) {
  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label className="text-xs font-semibold text-light-on-surface">
          {label} {required && <span className="text-light-error">*</span>}
        </label>
      )}
      <textarea
        ref={ref}
        rows={rows}
        className={`
          w-full px-3 py-2 text-sm bg-light-surface-container-lowest border rounded-lg outline-none transition-colors duration-150 resize-none
          placeholder-light-outline text-light-on-surface
          ${error
            ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
            : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'}
          ${className}
        `}
        {...props}
      />
      {hint && !error && <p className="text-xs text-light-outline">{hint}</p>}
      {error && <p className="text-xs text-light-error">{error}</p>}
    </div>
  );
});

// Select dropdown
export const Select = forwardRef(function Select({ label, error, hint, required, children, className = '', ...props }, ref) {
  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label className="text-xs font-semibold text-light-on-surface">
          {label} {required && <span className="text-light-error">*</span>}
        </label>
      )}
      <select
        ref={ref}
        className={`
          w-full px-3 py-2 text-sm bg-light-surface-container-lowest border rounded-lg outline-none transition-colors duration-150 appearance-none
          text-light-on-surface cursor-pointer
          ${error
            ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
            : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'}
          ${className}
        `}
        {...props}
      >
        {children}
      </select>
      {hint && !error && <p className="text-xs text-light-outline">{hint}</p>}
      {error && <p className="text-xs text-light-error">{error}</p>}
    </div>
  );
});

// Form section wrapper
export function FormSection({ title, description, children }) {
  return (
    <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
      <div className="bg-light-surface-container-low px-5 py-3.5 border-b border-light-outline-variant">
        <h4 className="text-sm font-semibold text-light-on-surface">{title}</h4>
        {description && <p className="text-xs text-light-on-surface-variant mt-0.5">{description}</p>}
      </div>
      <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
        {children}
      </div>
    </div>
  );
}

// Grid span helpers
export function FullWidth({ children }) {
  return <div className="md:col-span-2">{children}</div>;
}

// Checkbox
export function Checkbox({ label, hint, ...props }) {
  return (
    <label className="flex items-start gap-2.5 cursor-pointer">
      <input
        type="checkbox"
        className="mt-0.5 w-4 h-4 accent-light-primary rounded cursor-pointer shrink-0"
        {...props}
      />
      <div>
        <span className="text-sm text-light-on-surface">{label}</span>
        {hint && <p className="text-xs text-light-outline mt-0.5">{hint}</p>}
      </div>
    </label>
  );
}

// Star / dot rating
export function RatingInput({ label, value, onChange, max = 5 }) {
  return (
    <div className="flex flex-col gap-1.5">
      {label && <label className="text-xs font-semibold text-light-on-surface">{label}</label>}
      <div className="flex gap-1.5">
        {Array.from({ length: max }, (_, i) => i + 1).map((i) => (
          <button
            key={i}
            type="button"
            onClick={() => onChange(i)}
            className={`w-9 h-9 rounded-lg text-sm font-semibold border transition-colors cursor-pointer
              ${i <= value
                ? 'bg-light-primary text-light-on-primary border-light-primary'
                : 'bg-light-surface-container-lowest text-light-on-surface-variant border-light-outline-variant hover:border-light-secondary'
              }`}
          >
            {i}
          </button>
        ))}
      </div>
    </div>
  );
}

// Tag input
export function TagInput({ label, tags, setTags, placeholder = 'Add tag and press Enter', suggestions = [] }) {
  const handleKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      const val = e.target.value.trim();
      if (val && !tags.includes(val)) {
        setTags([...tags, val]);
        e.target.value = '';
      }
    }
    if (e.key === 'Backspace' && !e.target.value && tags.length) {
      setTags(tags.slice(0, -1));
    }
  };

  return (
    <div className="flex flex-col gap-1">
      {label && <label className="text-xs font-semibold text-light-on-surface">{label}</label>}
      <div className="min-h-[38px] flex flex-wrap gap-1.5 px-3 py-2 border border-light-outline-variant rounded-lg focus-within:border-light-secondary focus-within:ring-1 focus-within:ring-light-secondary bg-light-surface-container-lowest">
        {tags.map((tag) => (
          <span key={tag} className="inline-flex items-center gap-1 px-2 py-0.5 bg-light-surface-container-low text-light-on-surface border border-light-outline-variant rounded-md text-xs font-medium">
            {tag}
            <button type="button" onClick={() => setTags(tags.filter((t) => t !== tag))} className="text-light-outline hover:text-light-primary leading-none cursor-pointer">×</button>
          </span>
        ))}
        <input
          className="flex-1 min-w-[120px] outline-none text-sm placeholder-light-outline text-light-on-surface bg-transparent"
          placeholder={tags.length === 0 ? placeholder : ''}
          onKeyDown={handleKeyDown}
          list="tag-suggestions"
        />
        <datalist id="tag-suggestions">
          {suggestions.map((s) => <option key={s} value={s} />)}
        </datalist>
      </div>
      <p className="text-xs text-light-outline">Press Enter or comma to add</p>
    </div>
  );
}

// Primary button
export function Button({ children, variant = 'primary', size = 'md', loading = false, className = '', ...props }) {
  const variants = {
    primary: 'bg-light-primary text-light-on-primary hover:bg-light-on-primary-container',
    secondary: 'bg-light-surface-container-low text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container',
    danger: 'bg-light-error text-light-on-error hover:bg-light-on-error-container',
    outline: 'bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container-low',
  };
  const sizes = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2 text-sm',
    lg: 'px-6 py-2.5 text-sm',
  };

  return (
    <button
      className={`inline-flex items-center justify-center gap-2 font-semibold rounded-lg transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${variants[variant]} ${sizes[size]} ${className}`}
      disabled={loading || props.disabled}
      {...props}
    >
      {loading && (
        <svg className="animate-spin w-3.5 h-3.5" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
      )}
      {children}
    </button>
  );
}
