import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Wrench } from 'lucide-react';
import { AuditFinding, AuditSeverity } from '../types/compose';

interface SecurityAuditViewProps {
  findings: AuditFinding[];
  onApplyFix: (finding: AuditFinding) => void;
}

export const SecurityAuditView: React.FC<SecurityAuditViewProps> = ({
  findings,
  onApplyFix,
}) => {
  const [filter, setFilter] = useState<'all' | AuditSeverity>('all');

  const counts = {
    all: findings.length,
    warning: findings.filter((f) => f.severity === 'warning').length,
    notice: findings.filter((f) => f.severity === 'notice').length,
    verified: findings.filter((f) => f.severity === 'verified').length,
  };

  const visible = filter === 'all' ? findings : findings.filter((f) => f.severity === filter);

  const renderSeverityLabel = (severity: AuditSeverity) => {
    if (severity === 'warning') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          Warning
        </span>
      );
    }
    if (severity === 'notice') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700">
          <Info className="w-4 h-4 text-sky-600 shrink-0" />
          Notice
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
        Verified
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Filter Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Compose Security &amp; Runtime Audit</h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Static inspection of credentials, host network exposure, Linux capabilities, and startup performance.
          </p>
        </div>

        {/* Segmented filter buttons */}
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="Filter audit findings">
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'warning', label: `Warnings (${counts.warning})` },
              { id: 'notice', label: `Notices (${counts.notice})` },
              { id: 'verified', label: `Verified (${counts.verified})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                filter === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {/* Findings List */}
      <section className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        {visible.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No findings match the selected severity filter.
          </div>
        ) : (
          visible.map((finding) => (
            <div key={finding.id} className="p-6 flex flex-col lg:flex-row lg:items-start justify-between gap-5">
              <div className="space-y-2 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500">
                  {renderSeverityLabel(finding.severity)}
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700">{finding.serviceName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{finding.category}</span>
                </div>

                <h3 className="text-base font-semibold text-slate-900">{finding.title}</h3>
                <p className="text-sm text-slate-600 leading-relaxed max-w-3xl">{finding.detail}</p>
                <p className="text-xs text-slate-500">
                  <span className="font-medium text-slate-700">Recommendation:</span> {finding.recommendation}
                </p>
              </div>

              {finding.fixActionId && finding.fixLabel && (
                <div className="shrink-0">
                  <button
                    type="button"
                    onClick={() => onApplyFix(finding)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    {finding.fixLabel}
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </section>
    </div>
  );
};
