import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { problemService } from '../services/problemService';
import { validateDriveUrl } from '../utils/driveUrl';
import { LoadingState, ErrorState } from '../components/States';
import { ProblemForm } from '../components/ProblemForm';

const TOPIC_SUGGESTIONS = [
  'Array', 'String', 'Hash Map', 'Two Pointers', 'Sliding Window',
  'Stack', 'Queue', 'Linked List', 'Tree', 'BFS', 'DFS',
  'Backtracking', 'Dynamic Programming', 'Greedy', 'Binary Search',
  'Heap', 'Graph', 'Trie', 'Divide & Conquer', 'Union Find',
];

function normalise(p) {
  return {
    ...p,
    status: p.status || 'Solved Independently',
    initialApproach: {
      ...p.initialApproach,
      notesUrl: p.initialApproach?.notesUrl ?? p.initialApproach?.notesImageUrl ?? '',
      mainDifficulty: p.initialApproach?.mainDifficulty || '',
    },
    improvedSolution: {
      ...p.improvedSolution,
      notesUrl: p.improvedSolution?.notesUrl ?? p.improvedSolution?.notesImageUrl ?? '',
      keyInsight: p.improvedSolution?.keyInsight ?? p.improvedSolution?.lessonsLearned ?? '',
    },
  };
}

export default function EditProblem() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const [topicSuggestions, setTopicSuggestions] = useState(TOPIC_SUGGESTIONS);

  useEffect(() => {
    Promise.all([
      problemService.getById(id),
      problemService.getTopics().catch(() => []),
    ])
      .then(([p, topics]) => {
        if (!p) setError('Problem not found.');
        else setForm(normalise(p));
        if (Array.isArray(topics) && topics.length > 0) {
          setTopicSuggestions(topics);
        }
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [id]);

  const handleConfidenceChange = (v) => {
    setForm((f) => ({
      ...f,
      assessment: { ...f.assessment, confidenceRating: v },
    }));
  };

  const handleSave = async () => {
    const errs = {};
    if (!form.title.trim()) errs.title = 'Required.';
    if (!form.platform) errs.platform = 'Required.';
    if (!form.difficulty) errs.difficulty = 'Required.';
    if (!form.problemUrl.trim()) errs.problemUrl = 'Required.';
    if (!form.solvingDate) errs.solvingDate = 'Required.';
    if (!form.status) errs.status = 'Required.';
    const d1 = validateDriveUrl(form.initialApproach?.notesUrl);
    if (d1) errs.initialNotesUrl = d1;
    const d2 = validateDriveUrl(form.improvedSolution?.notesUrl);
    if (d2) errs.improvedNotesUrl = d2;

    if (Object.keys(errs).length) {
      setErrors(errs);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setSaving(true);
    try {
      await problemService.update(id, form);
      navigate(`/problems/${id}`);
    } catch {
      setErrors({ submit: 'Failed to save changes. Please try again.' });
      setSaving(false);
    }
  };

  if (loading) return <LoadingState message="Loading problem..." />;
  if (error) return <ErrorState message={error} />;
  if (!form) return null;

  return (
    <ProblemForm
      mode="edit"
      form={form}
      setForm={setForm}
      errors={errors}
      setErrors={setErrors}
      topicSuggestions={topicSuggestions}
      saving={saving}
      onConfidenceChange={handleConfidenceChange}
      onSubmit={handleSave}
      onCancel={() => navigate(-1)}
    />
  );
}
