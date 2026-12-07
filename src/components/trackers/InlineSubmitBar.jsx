import { useState, useRef, useEffect } from 'react';
import {
  Send, CheckCircle2, ClipboardPaste, Pencil, ExternalLink, X, Check
} from 'lucide-react';
import { trackerService } from '../../services/trackerService';

export function isValidHttpUrl(str) {
  if (!str || typeof str !== 'string') return false;
  try {
    const url = new URL(str.trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function InlineSubmitBar({ trackerId, assignment, defaultRevise = true, onSuccess }) {
  const submission = assignment?.submission || null;
  const hasSubmission = Boolean(submission);

  const [solutionUrl, setSolutionUrl] = useState(submission?.solutionUrl || '');
  const [revise, setRevise] = useState(Boolean(defaultRevise));
  const [touchedRevise, setTouchedRevise] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [error, setError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!touchedRevise) {
      setRevise(Boolean(defaultRevise));
    }
  }, [defaultRevise, touchedRevise]);

  const canPaste =
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.readText === 'function';

  const validateUrl = (raw) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return 'Solution link is required.';
    }
    if (!isValidHttpUrl(trimmed)) {
      return 'Solution link must be a valid http:// or https:// URL.';
    }
    return null;
  };

  const handlePaste = async () => {
    if (!canPaste || isSubmitting) return;
    setError(null);
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setSolutionUrl(text.trim());
      } else {
        setError('Clipboard is empty — paste your link directly.');
      }
      inputRef.current?.focus();
    } catch {
      setError('Clipboard access denied — paste your link directly.');
      inputRef.current?.focus();
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmed = solutionUrl.trim();
    const validationError = validateUrl(trimmed);
    if (validationError) {
      setError(validationError);
      inputRef.current?.focus();
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      if (hasSubmission) {
        const res = await trackerService.updateSubmissionLink(
          trackerId,
          submission.id,
          { solutionUrl: trimmed }
        );
        setIsEditing(false);
        onSuccess?.({
          isEdit: true,
          message: res?.message || 'Solution link updated.',
          solutionUrl: trimmed,
        });
      } else {
        const res = await trackerService.submitSolution(
          trackerId,
          assignment.assignmentId,
          { solutionUrl: trimmed, revise }
        );
        setSolutionUrl('');
        const nextDate = res?.nextRevisionAt;
        const scheduleReason = res?.scheduleReason;
        onSuccess?.({
          isEdit: false,
          nextRevisionAt: nextDate,
          scheduleReason: scheduleReason || null,
          libraryCreated: Boolean(res?.libraryCreated),
          message: nextDate
            ? scheduleReason
              ? `Submitted! Next review scheduled for ${nextDate} (${scheduleReason}).`
              : `Submitted! Next review scheduled for ${nextDate}.`
            : res?.revisionStatus === 'retired'
              ? 'Submitted! Saved to your library (not added to revisions).'
              : 'Submitted successfully!',
        });
      }
    } catch (err) {
      if (err.status === 409 || err.data?.error === 'ALREADY_SUBMITTED') {
        setError('You have already submitted for this assignment.');
        onSuccess?.({ isEdit: false, refreshOnly: true });
      } else if (err.status === 400 && err.data?.message) {
        setError(err.data.message);
      } else {
        setError(err.message || 'Failed to save solution link. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submitted view (with "Edit link" action for the submitter)
  if (hasSubmission && !isEditing) {
    return (
      <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-end">
        <span className="min-h-[44px] inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 px-3.5 py-2 rounded-xl border border-emerald-200">
          <CheckCircle2 size={15} />
          <span>Solved</span>
        </span>

        {submission.solutionUrl && (
          <a
            href={submission.solutionUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-xl transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            title="Open your submitted solution link"
          >
            <ExternalLink size={14} />
            <span>Your link</span>
          </a>
        )}

        <button
          type="button"
          onClick={() => {
            setSolutionUrl(submission.solutionUrl || '');
            setError(null);
            setIsEditing(true);
            setTimeout(() => inputRef.current?.focus(), 0);
          }}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-gray-700 bg-white hover:bg-gray-50 border border-gray-300 rounded-xl transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <Pencil size={13} />
          <span>Edit link</span>
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="w-full lg:w-auto lg:min-w-[360px] space-y-1.5"
    >
      <div className="flex flex-wrap sm:flex-nowrap items-stretch gap-2">
        <input
          ref={inputRef}
          type="url"
          value={solutionUrl}
          onChange={(e) => {
            setSolutionUrl(e.target.value);
            if (error) setError(null);
          }}
          disabled={isSubmitting}
          placeholder="Paste your solution link"
          aria-label="Paste your solution link"
          aria-invalid={Boolean(error)}
          className={`min-h-[44px] flex-1 min-w-[200px] px-3 py-2 text-sm border rounded-xl bg-white outline-none transition disabled:bg-gray-50 disabled:text-gray-400 focus:ring-2 ${
            error
              ? 'border-red-400 focus:ring-red-200 focus:border-red-500'
              : 'border-gray-300 focus:ring-indigo-200 focus:border-indigo-500'
          }`}
        />

        <div className="flex items-center gap-2 shrink-0">
          {canPaste && (
            <button
              type="button"
              onClick={handlePaste}
              disabled={isSubmitting}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-gray-700 bg-gray-50 hover:bg-gray-100 border border-gray-300 rounded-xl transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              title="Paste link from clipboard"
            >
              <ClipboardPaste size={15} />
              <span>Paste</span>
            </button>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-xl shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1"
          >
            {hasSubmission ? <Check size={14} /> : <Send size={13} />}
            <span>
              {isSubmitting
                ? (hasSubmission ? 'Saving...' : 'Submitting...')
                : (hasSubmission ? 'Save' : 'Submit')}
            </span>
          </button>

          {hasSubmission && (
            <button
              type="button"
              onClick={() => {
                setIsEditing(false);
                setError(null);
                setSolutionUrl(submission.solutionUrl || '');
              }}
              disabled={isSubmitting}
              aria-label="Cancel editing link"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center px-3 py-2 text-xs font-semibold text-gray-600 hover:text-gray-900 bg-white hover:bg-gray-100 border border-gray-300 rounded-xl transition cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {!hasSubmission && (
        <label className="inline-flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none px-1 pt-0.5">
          <input
            type="checkbox"
            checked={revise}
            disabled={isSubmitting}
            onChange={(e) => {
              setTouchedRevise(true);
              setRevise(e.target.checked);
            }}
            className="w-4 h-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
          />
          <span>Add to my revision list</span>
        </label>
      )}

      {error && (
        <p role="alert" className="text-xs font-medium text-red-600 px-1">
          {error}
        </p>
      )}
    </form>
  );
}

export default InlineSubmitBar;
