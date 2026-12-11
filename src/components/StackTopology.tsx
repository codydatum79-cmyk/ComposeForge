import React from 'react';
import {
  ArrowRight,
  HardDrive,
  Monitor,
  Network,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react';
import { AuditFinding, BuildOptions, ComposeService, ComposeStack } from '../types/compose';
import { COMPANION_TEMPLATES } from '../utils/composeEngine';

interface StackTopologyProps {
  stack: ComposeStack;
  findings: AuditFinding[];
  buildOptions: BuildOptions;
  selectedServiceId: string;
  onSelectService: (id: string) => void;
  onOpenConfigure: (serviceId: string) => void;
  onOpenAudit: () => void;
  onOpenBuild: () => void;
  onOpenDesktop: () => void;
  onAddCompanion: (templateKey: string) => void;
  onRemoveService: (serviceId: string) => void;
  onToggleBuildOption: (
    key: 'externalizeSecrets' | 'useCustomBuild' | 'enableSelkies' | 'kaliRollingSources' | 'nativeNoQemu',
  ) => void;
}

export const StackTopology: React.FC<StackTopologyProps> = ({
  stack,
  findings,
  buildOptions,
  selectedServiceId,
  onSelectService,
  onOpenConfigure,
  onOpenAudit,
  onOpenBuild,
  onOpenDesktop,
  onAddCompanion,
  onRemoveService,
  onToggleBuildOption,
}) => {
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const totalPorts = stack.services.reduce((acc, s) => acc + s.ports.length, 0);
  const totalVolumes = stack.services.reduce((acc, s) => acc + s.volumes.length, 0);

  const renderPortLabel = (svc: ComposeService) => {
    if (svc.networkMode?.startsWith('service:')) {
      return `Routed via ${svc.networkMode.replace('service:', '')}`;
    }
    if (svc.ports.length === 0) return 'No exposed ports';
    return svc.ports
      .map((p) => `${p.hostIp ? `${p.hostIp}:` : ''}${p.hostPort} -> ${p.containerPort}/${p.protocol}`)
      .join(' · ');
  };

  return (
    <div className="space-y-8">
      {/* Summary Strip */}
      <section aria-label="Stack summary metrics" className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Defined Services</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {stack.services.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 truncate">
            {stack.services.map((s) => s.name).join(', ')}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Published Ports</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {totalPorts}
          </p>
          <p className="mt-1 text-xs text-slate-500 truncate">
            {stack.services
              .flatMap((s) => s.ports.map((p) => p.hostPort))
              .join(' · ') || 'Internal only'}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Volume Mounts</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {totalVolumes}
          </p>
          <p className="mt-1 text-xs text-slate-500 truncate">
            {stack.services
              .flatMap((s) => s.volumes.map((v) => v.target))
              .join(' · ') || 'Ephemeral'}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Security &amp; Build Audit</p>
          <div className="mt-1.5 flex items-baseline gap-2">
            <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
              {warningCount}
            </p>
            <button
              type="button"
              onClick={onOpenAudit}
              className="text-xs font-medium text-sky-700 hover:text-sky-800 underline underline-offset-2 whitespace-nowrap"
            >
              {warningCount === 1 ? 'warning to review' : 'warnings to review'}
            </button>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {buildOptions.useCustomBuild ? 'Pre-baked Dockerfile' : 'Runtime DOCKER_MODS'}
          </p>
        </div>
      </section>

      {/* Main Architecture Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Service Flow Graph */}
        <section className="xl:col-span-8 bg-white border border-slate-200 rounded-xl">
          <div className="px-6 py-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Container Architecture</h2>
              <p className="mt-0.5 text-sm text-slate-500">
                Inspect ports, runtime limits, and persistent volumes across your Compose services.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onOpenDesktop}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg hover:bg-sky-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Monitor className="w-3.5 h-3.5" />
                Open noVNC Desktop
              </button>
              <button
                type="button"
                onClick={onOpenBuild}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                <Terminal className="w-3.5 h-3.5 text-slate-600" />
                View Generated Files
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-200">
            {stack.services.map((svc) => {
              const isSelected = svc.id === selectedServiceId;
              const isPrimary = svc.name === 'kali-linux';
              const customUser = svc.environment.find((e) => e.key === 'CUSTOM_USER')?.value;
              const installPkgs = svc.environment.find((e) => e.key === 'INSTALL_PACKAGES')?.value;

              return (
                <div
                  key={svc.id}
                  className={`p-6 transition-colors ${isSelected ? 'bg-slate-50/80' : 'bg-white hover:bg-slate-50/40'}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono text-slate-700 font-medium">{svc.platform || 'linux/amd64'}</span>
                        <span aria-hidden="true">·</span>
                        <span>restart: {svc.restart}</span>
                        {svc.shmSize && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">shm: {svc.shmSize}</span>
                          </>
                        )}
                        {svc.capAdd.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">cap: {svc.capAdd.join(', ')}</span>
                          </>
                        )}
                      </div>

                      <h3 className="mt-1.5 text-lg font-semibold text-slate-900 truncate">
                        {svc.name}
                      </h3>
                      <p className="mt-0.5 text-sm font-mono text-slate-600 truncate">
                        {buildOptions.useCustomBuild && isPrimary
                          ? `build: ./Dockerfile (base ${svc.image})`
                          : svc.image || 'Custom Dockerfile build'}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectService(svc.id);
                          onOpenConfigure(svc.id);
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                      >
                        Configure Service
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      {stack.services.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onRemoveService(svc.id)}
                          aria-label={`Remove ${svc.name}`}
                          className="p-2 text-slate-400 hover:text-red-600 rounded-lg hover:bg-red-50 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Three-column structural mapping: Network -> Runtime -> Storage */}
                  <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-200/80 text-sm">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                        <Network className="w-3.5 h-3.5 text-slate-400" />
                        Network Endpoints
                      </div>
                      <p className="mt-1 font-mono text-xs text-slate-800 tabular-nums break-words">
                        {renderPortLabel(svc)}
                      </p>
                    </div>

                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                        <Terminal className="w-3.5 h-3.5 text-slate-400" />
                        Environment Profile
                      </div>
                      <p className="mt-1 text-xs text-slate-800 break-words">
                        {customUser ? `User: ${customUser}` : `${svc.environment.length} variables`}
                        {installPkgs ? ` · ${installPkgs}` : ''}
                      </p>
                    </div>

                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                        <HardDrive className="w-3.5 h-3.5 text-slate-400" />
                        Persistent Mounts
                      </div>
                      <p className="mt-1 font-mono text-xs text-slate-800 break-words">
                        {svc.volumes.length > 0
                          ? svc.volumes.map((v) => `${v.source} → ${v.target}`).join(', ')
                          : 'None configured'}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right Column: Build Strategy & Companion Services */}
        <aside className="xl:col-span-4 space-y-6">
          {/* Build & Hardening Quick Switches */}
          <section className="bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-base font-semibold text-slate-900">Build &amp; Hardening Mode</h2>
            <p className="mt-1 text-sm text-slate-500">
              Control how secrets and Kali packages are packaged when you export or run Docker Compose.
            </p>

            <div className="mt-5 space-y-4 pt-4 border-t border-slate-200">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={buildOptions.useCustomBuild}
                  onChange={() => onToggleBuildOption('useCustomBuild')}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                />
                <span className="text-sm">
                  <span className="block font-medium text-slate-900">Pre-bake image via Dockerfile</span>
                  <span className="block text-xs text-slate-500 mt-0.5">
                    Replaces slow boot-time DOCKER_MODS apt installs with a cached <code className="text-slate-700">docker compose build</code> layer.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={buildOptions.kaliRollingSources}
                  onChange={() => onToggleBuildOption('kaliRollingSources')}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                />
                <span className="text-sm">
                  <span className="block font-medium text-slate-900">Configure kali-rolling DEB822 sources</span>
                  <span className="block text-xs text-slate-500 mt-0.5">
                    Includes <code className="text-slate-700">/etc/apt/sources.list.d/kali.sources</code> and <code className="text-slate-700">full-upgrade</code> in Dockerfile builds.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={buildOptions.enableSelkies}
                  onChange={() => onToggleBuildOption('enableSelkies')}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                />
                <span className="text-sm">
                  <span className="block font-medium text-slate-900">Enable Selkies streaming (SELKIES_*)</span>
                  <span className="block text-xs text-slate-500 mt-0.5">
                    Configures Selkies WebRTC/WebSocket encoder, bitrate, audio, and dynamic XFCE resize in Compose YAML.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={buildOptions.nativeNoQemu}
                  onChange={() => onToggleBuildOption('nativeNoQemu')}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                />
                <span className="text-sm">
                  <span className="block font-medium text-slate-900">Native host build (no QEMU)</span>
                  <span className="block text-xs text-slate-500 mt-0.5">
                    Omits forced <code className="text-slate-700">platform:</code> cross-arch emulation so containers run natively without QEMU.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={buildOptions.externalizeSecrets}
                  onChange={() => onToggleBuildOption('externalizeSecrets')}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                />
                <span className="text-sm">
                  <span className="block font-medium text-slate-900">Externalize secrets to .env</span>
                  <span className="block text-xs text-slate-500 mt-0.5">
                    Substitutes plaintext passwords in YAML with <code className="text-slate-700">${'{PASSWORD}'}</code> and generates <code className="text-slate-700">.env.example</code>.
                  </span>
                </span>
              </label>
            </div>

            <div className="mt-5 pt-4 border-t border-slate-200 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                {warningCount > 0 ? (
                  <>
                    <ShieldAlert className="w-4 h-4 text-amber-600" />
                    <span>{warningCount} active audit warnings</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    <span>Baseline checks passed</span>
                  </>
                )}
              </span>
              <button
                type="button"
                onClick={onOpenAudit}
                className="font-medium text-sky-700 hover:text-sky-800 whitespace-nowrap"
              >
                Open Audit
              </button>
            </div>
          </section>

          {/* Add Companion Services */}
          <section className="bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-base font-semibold text-slate-900">Extend Stack</h2>
            <p className="mt-1 text-sm text-slate-500">
              Append pre-configured companion containers to your Compose topology.
            </p>

            <div className="mt-4 divide-y divide-slate-200">
              {COMPANION_TEMPLATES.map((tpl) => {
                const alreadyAdded = stack.services.some(
                  (s) =>
                    (tpl.key === 'caddy' && s.name.includes('caddy')) ||
                    (tpl.key === 'gluetun' && s.name.includes('gluetun')) ||
                    (tpl.key === 'portainer' && s.name.includes('portainer')) ||
                    (tpl.key === 'selkies' && s.name.includes('selkies')),
                );

                return (
                  <div key={tpl.key} className="py-3.5 first:pt-2 last:pb-0 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{tpl.label}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{tpl.description}</p>
                    </div>
                    <button
                      type="button"
                      disabled={alreadyAdded}
                      onClick={() => onAddCompanion(tpl.key)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                        alreadyAdded
                          ? 'bg-slate-50 text-slate-400 border-slate-200 cursor-not-allowed'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {alreadyAdded ? 'Added' : 'Add'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
};
