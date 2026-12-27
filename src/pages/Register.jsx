import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, CheckCircle, Info } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  validateUsername,
  validatePassword,
  validateConfirmPassword,
} from '../services/authService';
import { BrandMark } from '../components/BrandMark';

const ERROR_MESSAGES = {
  USERNAME_TAKEN: 'That username is already taken. Please choose another.',
  ACCOUNT_LIMIT_REACHED: 'Account limit reached. No more accounts can be created.',
};

function PasswordStrength({ password }) {
  if (!password) return null;
  const score =
    (password.length >= 8 ? 1 : 0) +
    (/[A-Z]/.test(password) ? 1 : 0) +
    (/[0-9]/.test(password) ? 1 : 0) +
    (/[^A-Za-z0-9]/.test(password) ? 1 : 0);

  const label = ['', 'Weak', 'Fair', 'Good', 'Strong'][score];
  const colors = ['', 'bg-light-error', 'bg-amber-500', 'bg-light-secondary', 'bg-light-secondary'];
  const widths = ['', 'w-1/4', 'w-2/4', 'w-3/4', 'w-full'];

  return (
    <div className="mt-1 space-y-1">
      <div className="h-1 bg-light-surface-container-high rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all duration-300 ${colors[score]} ${widths[score]}`} />
      </div>
      <p className="text-xs text-light-outline">{label && `Strength: ${label}`}</p>
    </div>
  );
}

export default function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [form, setForm] = useState({ username: '', password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const set = (field) => (e) => {
    setForm((f) => ({ ...f, [field]: e.target.value }));
    if (errors[field]) setErrors((er) => { const n = { ...er }; delete n[field]; return n; });
    if (errors.form) setErrors((er) => { const n = { ...er }; delete n.form; return n; });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    const errs = {};
    const uErr = validateUsername(form.username);
    if (uErr) errs.username = uErr;
    const pErr = validatePassword(form.password);
    if (pErr) errs.password = pErr;
    const cErr = validateConfirmPassword(form.password, form.confirm);
    if (cErr) errs.confirm = cErr;
    if (Object.keys(errs).length) { setErrors(errs); return; }

    setSubmitting(true);
    try {
      await register({ username: form.username, password: form.password });
      navigate('/', { replace: true });
    } catch (err) {
      setErrors({ form: ERROR_MESSAGES[err.message] || err.message || 'Registration failed. Please try again.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-light-surface text-light-on-surface">
      {/* Left Ruled Dark Notebook Panel (5 cols on desktop) */}
      <aside className="lg:col-span-5 bg-panel-dark text-on-panel-dark ruled-notebook p-8 lg:p-16 flex flex-col justify-between gap-12">
        <header className="flex items-center gap-4">
          <BrandMark size="md" />
          <span
            className="text-lg font-bold tracking-tight text-on-panel-dark"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            DSA Vault
          </span>
        </header>

        <div className="flex flex-col gap-6 max-w-md">
          <h1
            className="text-[32px] lg:text-[44px] font-semibold leading-[38px] lg:leading-[50px] tracking-tight text-on-panel-dark"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Start your DSA journal.
          </h1>
          <p className="text-base leading-relaxed text-on-panel-dark-muted max-w-prose">
            Track every problem, sharpen your intuition, and schedule spaced revisions in a quiet, focused workspace.
          </p>
        </div>

        <footer className="pt-4">
          <p className="text-sm text-on-panel-dark-muted">
            No email or phone required. Username-only local account.
          </p>
        </footer>
      </aside>

      {/* Right Warm Cream Paper Form Surface (7 cols on desktop) */}
      <main className="lg:col-span-7 bg-light-surface p-8 lg:p-16 flex flex-col justify-center">
        <div className="w-full max-w-md mx-auto flex flex-col gap-8">
          <header className="flex flex-col gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
              GET STARTED
            </span>
            <h2
              className="text-[28px] lg:text-[34px] font-semibold leading-tight tracking-tight text-light-on-surface"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Create account
            </h2>
            <p className="text-sm text-light-on-surface-variant">
              Choose a username and password to start your journal.
            </p>
          </header>

          {errors.form && (
            <div
              role="alert"
              className="p-4 rounded-lg border border-light-error/30 bg-light-error-container flex items-center gap-2.5"
            >
              <Info size={18} className="text-light-error shrink-0" />
              <span className="text-sm text-light-on-error-container">{errors.form}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
            <div className="flex flex-col gap-1.5 w-full">
              <label htmlFor="register-username" className="text-sm font-semibold text-light-on-surface">
                Username
              </label>
              <input
                id="register-username"
                name="username"
                type="text"
                autoComplete="username"
                autoFocus
                placeholder="e.g. alex_codes"
                value={form.username}
                onChange={set('username')}
                aria-invalid={errors.username ? 'true' : undefined}
                className={`w-full min-h-12 px-4 py-2 rounded-lg border bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline text-sm transition-colors duration-150 focus:outline-none ${
                  errors.username
                    ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
                    : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'
                }`}
              />
              {errors.username ? (
                <span role="alert" className="text-xs text-light-error">{errors.username}</span>
              ) : (
                <span className="text-xs text-light-outline">3–30 chars · letters, digits, _ or -</span>
              )}
            </div>

            <div className="flex flex-col gap-1.5 w-full">
              <label htmlFor="register-password" className="text-sm font-semibold text-light-on-surface">
                Password
              </label>
              <div className="relative flex items-center">
                <input
                  id="register-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  value={form.password}
                  onChange={set('password')}
                  aria-invalid={errors.password ? 'true' : undefined}
                  className={`w-full min-h-12 pl-4 pr-12 py-2 rounded-lg border bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline text-sm transition-colors duration-150 focus:outline-none ${
                    errors.password
                      ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
                      : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'
                  }`}
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1.5 inline-flex items-center justify-center w-9 h-9 rounded-md text-light-on-surface-variant transition-colors hover:bg-light-surface-container-low hover:text-light-on-surface cursor-pointer"
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {errors.password && (
                <span role="alert" className="text-xs text-light-error">{errors.password}</span>
              )}
              <PasswordStrength password={form.password} />
            </div>

            <div className="flex flex-col gap-1.5 w-full">
              <label htmlFor="register-confirm" className="text-sm font-semibold text-light-on-surface">
                Confirm password
              </label>
              <div className="relative flex items-center">
                <input
                  id="register-confirm"
                  name="confirm"
                  type={showConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Repeat your password"
                  value={form.confirm}
                  onChange={set('confirm')}
                  aria-invalid={errors.confirm ? 'true' : undefined}
                  className={`w-full min-h-12 pl-4 pr-12 py-2 rounded-lg border bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline text-sm transition-colors duration-150 focus:outline-none ${
                    errors.confirm
                      ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
                      : form.confirm && form.confirm === form.password
                        ? 'border-light-secondary focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'
                        : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'
                  }`}
                />
                {form.confirm && form.confirm === form.password && !errors.confirm && (
                  <CheckCircle size={16} className="absolute right-11 text-light-secondary" />
                )}
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowConfirm((v) => !v)}
                  aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                  className="absolute right-1.5 inline-flex items-center justify-center w-9 h-9 rounded-md text-light-on-surface-variant transition-colors hover:bg-light-surface-container-low hover:text-light-on-surface cursor-pointer"
                >
                  {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {errors.confirm && (
                <span role="alert" className="text-xs text-light-error">{errors.confirm}</span>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center px-6 py-2 min-h-12 rounded-lg bg-light-primary text-light-on-primary text-sm font-semibold transition-colors duration-150 hover:bg-light-on-primary-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-secondary disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer mt-1"
            >
              {submitting ? 'Creating account…' : 'Create account'}
            </button>
          </form>

          <p className="text-sm text-light-on-surface-variant text-center">
            Already have an account?{' '}
            <Link
              to="/login"
              className="font-semibold text-light-secondary hover:underline focus-visible:outline-2 focus-visible:outline-light-secondary rounded-xs"
            >
              Sign in
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
