import { useState } from 'react';
import { FolderPlus, Loader2, Tag } from 'lucide-react';
import { BACKEND_URL as API_URL } from '../config/api';

export default function TemplateCategorySelector({
  categories = [],
  value = '',
  onChange,
  apiCall,
  onCategoryCreated,
  label = 'Custom Folder / Category (Optional)',
  helperText = 'Organize your templates internally. Meta still reviews Marketing, Utility, or Authentication separately.',
}) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const safeCategories = Array.isArray(categories) ? categories : [];

  const handleCreate = async () => {
    const trimmed = newName.trim().replace(/\s+/g, ' ');
    if (!trimmed) {
      setError('Enter a category name.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await apiCall(`${API_URL}/api/whatsapp/template-categories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not create category');
      if (json.category) {
        onCategoryCreated?.(json.category);
        onChange?.(json.category.id);
      }
      setNewName('');
      setCreating(false);
    } catch (err) {
      setError(err.message || 'Could not create category');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
          <Tag className="h-3.5 w-3.5 text-slate-500" />
          {label}
        </label>
        {!creating && (
          <button
            type="button"
            onClick={() => {
              setCreating(true);
              setError('');
            }}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0b74c9] hover:underline"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            New category
          </button>
        )}
      </div>

      {!creating ? (
        <select
          value={value || ''}
          onChange={(e) => onChange?.(e.target.value)}
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
        >
          <option value="">Uncategorized</option>
          {safeCategories.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </select>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            maxLength={40}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleCreate();
              } else if (e.key === 'Escape') {
                setCreating(false);
                setError('');
              }
            }}
            placeholder="e.g. Onboarding, Festival Offers, Reminders"
            className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={saving}
              onClick={handleCreate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b74c9] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0867b4] disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setCreating(false);
                setError('');
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {error ? (
        <p className="text-xs font-medium text-rose-600">{error}</p>
      ) : (
        <p className="text-xs text-slate-500">{helperText}</p>
      )}
    </div>
  );
}
