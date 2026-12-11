import React, { useState } from 'react';
import { RotateCcw, Upload, X } from 'lucide-react';
import { extractYamlFromUploadedFile, INITIAL_KALI_YAML } from '../utils/composeEngine';

interface ImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportYaml: (rawYaml: string, label: string) => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({ isOpen, onClose, onImportYaml }) => {
  const [yamlText, setYamlText] = useState(INITIAL_KALI_YAML);
  const [sourceLabel, setSourceLabel] = useState('pasted-compose.yaml');
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const { content, label } = await extractYamlFromUploadedFile(file);
      setYamlText(content);
      setSourceLabel(label);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read the selected file.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      onImportYaml(yamlText, sourceLabel);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid Docker Compose YAML.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl overflow-hidden shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 id="import-modal-title" className="text-base font-semibold text-slate-900">
              Import Docker Compose Configuration
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Upload a .yaml, .yml, or .docx file, or paste a Compose specification below.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" />
              Choose .yaml / .yml / .docx
              <input
                type="file"
                accept=".yaml,.yml,.docx,.txt"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              onClick={() => {
                setYamlText(INITIAL_KALI_YAML);
                setSourceLabel('docker-compose_869a2b28.yaml');
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restore attached kali-linux YAML
            </button>
          </div>

          <div>
            <label htmlFor="compose-yaml-input" className="sr-only">
              Docker Compose YAML
            </label>
            <textarea
              id="compose-yaml-input"
              rows={14}
              value={yamlText}
              onChange={(e) => setYamlText(e.target.value)}
              spellCheck={false}
              className="w-full p-3.5 text-xs font-mono leading-relaxed bg-slate-950 text-slate-100 border border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
          </div>

          {error && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
            >
              Load into Workbench
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
