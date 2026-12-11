import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Plus, Trash2 } from 'lucide-react';
import { BuildOptions, ComposeService } from '../types/compose';
import {
  generateStrongPassword,
  isSecretKey,
  KALI_METAPACKAGES,
  uid,
} from '../utils/composeEngine';

interface ServiceEditorProps {
  service: ComposeService;
  buildOptions: BuildOptions;
  onChange: (updated: ComposeService) => void;
  onTogglePrebakedTool: (pkg: string) => void;
}

const CAPABILITY_OPTIONS = ['NET_ADMIN', 'NET_RAW', 'SYS_PTRACE', 'SYS_ADMIN'];

export const ServiceEditor: React.FC<ServiceEditorProps> = ({
  service,
  buildOptions,
  onChange,
  onTogglePrebakedTool,
}) => {
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const isKali = service.name === 'kali-linux' || service.image.includes('kali-linux');

  const toggleReveal = (id: string) => {
    setRevealedKeys((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const updateEnv = (id: string, field: 'key' | 'value', val: string) => {
    onChange({
      ...service,
      environment: service.environment.map((e) => (e.id === id ? { ...e, [field]: val } : e)),
    });
  };

  const addEnv = () => {
    onChange({
      ...service,
      environment: [...service.environment, { id: uid('env'), key: '', value: '' }],
    });
  };

  const removeEnv = (id: string) => {
    onChange({
      ...service,
      environment: service.environment.filter((e) => e.id !== id),
    });
  };

  const updatePort = (
    id: string,
    field: 'hostIp' | 'hostPort' | 'containerPort' | 'protocol',
    val: string,
  ) => {
    onChange({
      ...service,
      ports: service.ports.map((p) => (p.id === id ? { ...p, [field]: val } : p)),
    });
  };

  const addPort = () => {
    onChange({
      ...service,
      ports: [
        ...service.ports,
        { id: uid('port'), hostIp: '127.0.0.1', hostPort: '8080', containerPort: '8080', protocol: 'tcp' },
      ],
    });
  };

  const removePort = (id: string) => {
    onChange({
      ...service,
      ports: service.ports.filter((p) => p.id !== id),
    });
  };

  const updateVolume = (id: string, field: 'source' | 'target' | 'mode', val: string) => {
    onChange({
      ...service,
      volumes: service.volumes.map((v) =>
        v.id === id
          ? {
              ...v,
              [field]: field === 'mode' ? (val === 'ro' ? 'ro' : 'rw') : val,
            }
          : v,
      ),
    });
  };

  const addVolume = () => {
    onChange({
      ...service,
      volumes: [...service.volumes, { id: uid('vol'), source: './data', target: '/data', mode: 'rw' }],
    });
  };

  const removeVolume = (id: string) => {
    onChange({
      ...service,
      volumes: service.volumes.filter((v) => v.id !== id),
    });
  };

  const toggleCapability = (cap: string) => {
    const exists = service.capAdd.includes(cap);
    onChange({
      ...service,
      capAdd: exists ? service.capAdd.filter((c) => c !== cap) : [...service.capAdd, cap],
    });
  };

  const installPackagesEnv = service.environment.find((e) => e.key === 'INSTALL_PACKAGES');
  const activeMetapackages = (installPackagesEnv?.value || '')
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const toggleKaliMetapackage = (pkgId: string) => {
    if (buildOptions.useCustomBuild) {
      onTogglePrebakedTool(pkgId);
    }
    const current = new Set(activeMetapackages);
    if (current.has(pkgId)) {
      current.delete(pkgId);
    } else {
      current.add(pkgId);
    }
    const nextValue = Array.from(current).join(' ');
    if (installPackagesEnv) {
      updateEnv(installPackagesEnv.id, 'value', nextValue);
    } else {
      onChange({
        ...service,
        environment: [
          ...service.environment,
          { id: uid('env'), key: 'INSTALL_PACKAGES', value: nextValue },
        ],
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* 01. Container Identity & Runtime */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="pb-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">01. Container Identity &amp; Runtime</h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Core image source, platform architecture, memory limits, and restart policy.
          </p>
        </div>

        <div className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Service Key</label>
            <input
              type="text"
              value={service.name}
              onChange={(e) => onChange({ ...service, name: e.target.value.trim() || service.name })}
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 focus:border-sky-600"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Container Image</label>
            <input
              type="text"
              value={service.image}
              onChange={(e) => onChange({ ...service, image: e.target.value })}
              placeholder="lscr.io/linuxserver/kali-linux:latest"
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 focus:border-sky-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Container Name</label>
            <input
              type="text"
              value={service.containerName}
              onChange={(e) => onChange({ ...service, containerName: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 focus:border-sky-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Target Platform</label>
            <select
              value={service.platform}
              onChange={(e) => onChange({ ...service, platform: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 focus:border-sky-600"
            >
              <option value="linux/amd64">linux/amd64</option>
              <option value="linux/arm64">linux/arm64</option>
              <option value="">Host default</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Shared Memory</label>
              <select
                value={service.shmSize}
                onChange={(e) => onChange({ ...service, shmSize: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 focus:border-sky-600"
              >
                <option value="">Default (64m)</option>
                <option value="512m">512m</option>
                <option value="1gb">1gb</option>
                <option value="2gb">2gb</option>
                <option value="4gb">4gb</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Restart Policy</label>
              <select
                value={service.restart}
                onChange={(e) =>
                  onChange({
                    ...service,
                    restart: e.target.value as ComposeService['restart'],
                  })
                }
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 focus:border-sky-600"
              >
                <option value="unless-stopped">unless-stopped</option>
                <option value="always">always</option>
                <option value="on-failure">on-failure</option>
                <option value="no">no</option>
              </select>
            </div>
          </div>
        </div>

        {/* Linux Capabilities */}
        <div className="mt-5 pt-5 border-t border-slate-200">
          <p className="text-xs font-medium text-slate-700 mb-2.5">Linux Kernel Capabilities (cap_add)</p>
          <div className="flex flex-wrap gap-4">
            {CAPABILITY_OPTIONS.map((cap) => (
              <label key={cap} className="inline-flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={service.capAdd.includes(cap)}
                  onChange={() => toggleCapability(cap)}
                  className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                />
                <span className="font-mono text-xs text-slate-800">{cap}</span>
              </label>
            ))}
          </div>
        </div>
      </section>

      {/* Kali Metapackage Selector (for kali-linux service) */}
      {isKali && (
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="pb-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">02. Kali Linux Toolsets</h2>
              <p className="mt-0.5 text-sm text-slate-500">
                Select metapackages installed via {buildOptions.useCustomBuild ? 'pre-baked Dockerfile layers' : 'LinuxServer universal-package-install mod'}.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {activeMetapackages.length} selected
            </span>
          </div>

          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {KALI_METAPACKAGES.map((pkg) => {
              const checked =
                activeMetapackages.includes(pkg.id) ||
                (buildOptions.useCustomBuild && buildOptions.prebakedTools.includes(pkg.id));
              return (
                <label
                  key={pkg.id}
                  className={`flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer transition-colors ${
                    checked
                      ? 'bg-sky-50/50 border-sky-300'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleKaliMetapackage(pkg.id)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-mono font-medium text-slate-900 truncate">
                      {pkg.label}
                    </span>
                    <span className="block text-xs text-slate-500 mt-0.5">
                      {pkg.summary} · <span className="font-mono tabular-nums">{pkg.size}</span>
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </section>
      )}

      {/* Environment Variables Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {isKali ? '03.' : '02.'} Environment Variables
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">
              User IDs, timezone, desktop credentials, and runtime flags.
            </p>
          </div>
          <button
            type="button"
            onClick={addEnv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Variable
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-6 w-1/3">Variable Key</th>
                <th className="py-2.5 px-4">Value</th>
                <th className="py-2.5 px-6 text-right w-36">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {service.environment.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-6 px-6 text-center text-sm text-slate-500">
                    No environment variables defined for this service.
                  </td>
                </tr>
              ) : (
                service.environment.map((entry) => {
                  const secret = isSecretKey(entry.key);
                  const revealed = Boolean(revealedKeys[entry.id]);

                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70">
                      <td className="py-2 px-6">
                        <input
                          type="text"
                          value={entry.key}
                          onChange={(e) => updateEnv(entry.id, 'key', e.target.value)}
                          placeholder="KEY_NAME"
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-600"
                        />
                      </td>
                      <td className="py-2 px-4">
                        <input
                          type={secret && !revealed ? 'password' : 'text'}
                          value={entry.value}
                          onChange={(e) => updateEnv(entry.id, 'value', e.target.value)}
                          placeholder="value"
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-600"
                        />
                      </td>
                      <td className="py-2 px-6 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {secret && (
                            <>
                              <button
                                type="button"
                                onClick={() => toggleReveal(entry.id)}
                                title={revealed ? 'Hide value' : 'Reveal value'}
                                className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
                              >
                                {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => updateEnv(entry.id, 'value', generateStrongPassword())}
                                title="Generate strong password"
                                className="p-1.5 text-sky-600 hover:text-sky-800 rounded hover:bg-sky-50"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => removeEnv(entry.id)}
                            title="Remove variable"
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded hover:bg-red-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Ports & Volumes Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Ports */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Port Mappings</h2>
              <p className="mt-0.5 text-xs text-slate-500">Host interface bindings to container ports.</p>
            </div>
            <button
              type="button"
              onClick={addPort}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Port
            </button>
          </div>

          <div className="divide-y divide-slate-200">
            {service.ports.length === 0 ? (
              <p className="p-6 text-sm text-slate-500">No published ports.</p>
            ) : (
              service.ports.map((p) => (
                <div key={p.id} className="px-6 py-3 flex flex-wrap items-center gap-2">
                  <select
                    value={p.hostIp}
                    onChange={(e) => updatePort(p.id, 'hostIp', e.target.value)}
                    aria-label="Host IP binding"
                    className="px-2 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-600"
                  >
                    <option value="">0.0.0.0 (All)</option>
                    <option value="127.0.0.1">127.0.0.1 (Local)</option>
                  </select>
                  <input
                    type="text"
                    value={p.hostPort}
                    onChange={(e) => updatePort(p.id, 'hostPort', e.target.value)}
                    aria-label="Host port"
                    className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                  <span className="text-xs text-slate-400">→</span>
                  <input
                    type="text"
                    value={p.containerPort}
                    onChange={(e) => updatePort(p.id, 'containerPort', e.target.value)}
                    aria-label="Container port"
                    className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                  <select
                    value={p.protocol}
                    onChange={(e) => updatePort(p.id, 'protocol', e.target.value)}
                    aria-label="Protocol"
                    className="px-2 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-600"
                  >
                    <option value="tcp">tcp</option>
                    <option value="udp">udp</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => removePort(p.id)}
                    aria-label="Remove port"
                    className="ml-auto p-1.5 text-slate-400 hover:text-red-600 rounded hover:bg-red-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Volumes */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Volume Mounts</h2>
              <p className="mt-0.5 text-xs text-slate-500">Persistent host folders or named Docker volumes.</p>
            </div>
            <button
              type="button"
              onClick={addVolume}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Volume
            </button>
          </div>

          <div className="divide-y divide-slate-200">
            {service.volumes.length === 0 ? (
              <p className="p-6 text-sm text-slate-500">No persistent volumes configured.</p>
            ) : (
              service.volumes.map((v) => (
                <div key={v.id} className="px-6 py-3 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={v.source}
                    onChange={(e) => updateVolume(v.id, 'source', e.target.value)}
                    placeholder="./kali-config"
                    aria-label="Host source path"
                    className="flex-1 min-w-[120px] px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                  <span className="text-xs text-slate-400">→</span>
                  <input
                    type="text"
                    value={v.target}
                    onChange={(e) => updateVolume(v.id, 'target', e.target.value)}
                    placeholder="/config"
                    aria-label="Container mount path"
                    className="flex-1 min-w-[100px] px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                  <select
                    value={v.mode || 'rw'}
                    onChange={(e) => updateVolume(v.id, 'mode', e.target.value)}
                    aria-label="Mount mode"
                    className="px-2 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-600"
                  >
                    <option value="rw">rw</option>
                    <option value="ro">ro</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => removeVolume(v.id)}
                    aria-label="Remove volume"
                    className="p-1.5 text-slate-400 hover:text-red-600 rounded hover:bg-red-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
