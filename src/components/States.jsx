import { Loader2 } from 'lucide-react';

export function Spinner({ size = 'md' }) {
  const sizeMap = { sm: 16, md: 24, lg: 32 };
  return (
    <Loader2
      size={sizeMap[size]}
      className="text-light-primary animate-spin"
    />
  );
}

export function LoadingState({ message = 'Loading...' }) {
  return (
    <div className="flex flex-col items-center justify-center py-20 gap-3">
      <Spinner size="lg" />
      <p className="text-sm text-light-on-surface-variant">{message}</p>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center py-20 gap-4 text-center px-6">
      {Icon && (
        <div className="w-14 h-14 bg-light-surface-container-low border border-light-outline-variant rounded-2xl flex items-center justify-center">
          <Icon size={24} className="text-light-outline" />
        </div>
      )}
      <div>
        <p className="font-semibold text-light-on-surface">{title}</p>
        {description && <p className="text-sm text-light-on-surface-variant mt-1 max-w-xs">{description}</p>}
      </div>
      {action && <div>{action}</div>}
    </div>
  );
}

export function ErrorState({ message = 'Something went wrong.', onRetry }) {
  return (
    <div className="flex flex-col items-center justify-center py-20 gap-4 text-center px-6">
      <div className="w-14 h-14 bg-light-error-container border border-light-error/20 rounded-2xl flex items-center justify-center">
        <span className="text-2xl">⚠️</span>
      </div>
      <div>
        <p className="font-semibold text-light-on-error-container">Error</p>
        <p className="text-sm text-light-on-surface-variant mt-1">{message}</p>
      </div>
      {onRetry && (
        <button
          onClick={onRetry}
          className="px-4 py-2 bg-light-primary text-light-on-primary text-sm font-semibold rounded-lg hover:bg-light-on-primary-container transition-colors cursor-pointer"
        >
          Try Again
        </button>
      )}
    </div>
  );
}

export function SuccessToast({ message }) {
  return (
    <div className="flex items-center gap-2 bg-light-secondary text-light-on-secondary px-4 py-2.5 rounded-lg text-sm font-medium border border-light-secondary-container/20">
      <span>✓</span>
      <span>{message}</span>
    </div>
  );
}
