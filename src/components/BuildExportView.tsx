import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, Terminal } from 'lucide-react';
import { BuildOptions, BundleFiles, ComposeStack } from '../types/compose';

interface BuildExportViewProps {
  stack: ComposeStack;
  bundleFiles: BundleFiles;
  buildOptions: BuildOptions;
  onToggleBuildOption: (
    key: 'externalizeSecrets' | 'useCustomBuild' | 'includeSetupScript' | 'enableSelkies' | 'kaliRollingSources' | 'kernelTarget' | 'nativeNoQemu',
  ) => void;
  onDownloadBundle: () => void;
}

type FileTab = 'compose' | 'dockerfile' | 'kaliSources' | 'kernelScript' | 'env' | 'envExample' | 'setup' | 'readme';

export const BuildExportView: React.FC<BuildExportViewProps> = ({
  stack,
  bundleFiles,
  buildOptions,
  onToggleBuildOption,
  onDownloadBundle,
}) => {
  const [activeFile, setActiveFile] = useState<FileTab>('compose');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fileEntries = useMemo(() => {
    const list: Array<{ id: FileTab; filename: string; content: string }> = [
      { id: 'compose', filename: 'docker-compose.yaml', content: bundleFiles.composeYaml },
    ];
    if (bundleFiles.dockerfile) {
      list.push({ id: 'dockerfile', filename: 'Dockerfile', content: bundleFiles.dockerfile });
    }
    if (bundleFiles.kaliSources) {
      list.push({ id: 'kaliSources', filename: 'kali.sources', content: bundleFiles.kaliSources });
    }
    if (bundleFiles.kernelUpgradeScript) {
      list.push({ id: 'kernelScript', filename: 'kernel-7.1.5-host-build.sh', content: bundleFiles.kernelUpgradeScript });
    }
    if (buildOptions.externalizeSecrets) {
      list.push({ id: 'env', filename: '.env', content: bundleFiles.envFile });
      list.push({ id: 'envExample', filename: '.env.example', content: bundleFiles.envExampleFile });
    }
    if (buildOptions.includeSetupScript) {
      list.push({ id: 'setup', filename: 'setup.sh', content: bundleFiles.setupScript });
    }
    list.push({ id: 'readme', filename: 'README.md', content: bundleFiles.readmeMd });
    return list;
  }, [bundleFiles, buildOptions.externalizeSecrets, buildOptions.includeSetupScript]);

  const currentFile = fileEntries.find((f) => f.id === activeFile) ?? fileEntries[0];
  const lines = currentFile.content.split('\n');

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const downloadSingleFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const primarySvc = stack.services[0];
  const httpPort = primarySvc?.ports.find((p) => p.containerPort === '3000');
  const httpsPort = primarySvc?.ports.find((p) => p.containerPort === '3001');
  const httpEndpoint = httpPort
    ? `http://${httpPort.hostIp || 'localhost'}:${httpPort.hostPort}`
    : null;
  const httpsEndpoint = httpsPort
    ? `https://${httpsPort.hostIp || 'localhost'}:${httpsPort.hostPort}`
    : null;

  const cliSteps = [
    {
      id: 'step-prep',
      title: '1. Unpack bundle and initialize host directories',
      command: `unzip ${stack.stackName}-bundle.zip -d ${stack.stackName} && cd ${stack.stackName} && chmod +x setup.sh`,
    },
    {
      id: 'step-build',
      title: buildOptions.useCustomBuild
        ? '2. Build pre-baked Kali image layer'
        : '2. Pull upstream container images',
      command: buildOptions.useCustomBuild ? 'docker compose build --pull' : 'docker compose pull',
    },
    {
      id: 'step-up',
      title: '3. Start stack in detached mode',
      command: 'docker compose up -d',
    },
    {
      id: 'step-logs',
      title: '4. Stream startup logs and verify readiness',
      command: `docker compose logs -f ${primarySvc?.name || ''}`.trim(),
    },
    {
      id: 'step-exec',
      title: '5. Open an interactive root or user shell inside container',
      command: `docker compose exec ${primarySvc?.name || 'kali-linux'} bash`,
    },
  ];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Generated Artifact Viewer */}
      <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-slate-600" />
            <h2 className="text-base font-semibold text-slate-900">Generated Artifacts</h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => copyText('file', currentFile.content)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {copiedId === 'file' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedId === 'file' ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={() => downloadSingleFile(currentFile.filename, currentFile.content)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Save {currentFile.filename}
            </button>
          </div>
        </div>

        {/* File selector tabs */}
        <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-1.5">
          {fileEntries.map((file) => (
            <button
              key={file.id}
              type="button"
              onClick={() => setActiveFile(file.id)}
              className={`px-3 py-1.5 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 ${
                currentFile.id === file.id
                  ? 'bg-slate-900 text-white font-medium'
                  : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
              }`}
            >
              {file.filename}
            </button>
          ))}
        </div>

        {/* Code block */}
        <div className="bg-slate-950 text-slate-100 overflow-x-auto max-h-[540px] overflow-y-auto">
          <table className="w-full border-collapse font-mono text-xs leading-6">
            <tbody>
              {lines.map((line, idx) => (
                <tr key={idx} className="hover:bg-slate-900/70">
                  <td className="select-none text-right pr-4 pl-4 text-slate-500 w-12 tabular-nums border-r border-slate-800/80">
                    {idx + 1}
                  </td>
                  <td className="pl-4 pr-6 whitespace-pre text-slate-100">{line || ' '}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Right: Packaging Options & CLI Execution Plan */}
      <aside className="xl:col-span-5 space-y-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="text-base font-semibold text-slate-900">Packaging Options</h2>
          <p className="mt-1 text-sm text-slate-500">
            Choose which artifacts are included in your downloadable Docker deployment ZIP.
          </p>

          <div className="mt-4 space-y-3.5 pt-4 border-t border-slate-200">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={buildOptions.useCustomBuild}
                onChange={() => onToggleBuildOption('useCustomBuild')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
              />
              <span className="text-sm">
                <span className="block font-medium text-slate-900">Include custom Dockerfile</span>
                <span className="block text-xs text-slate-500">
                  Compiles Kali packages during <code className="text-slate-700">docker compose build</code>.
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
                <span className="block font-medium text-slate-900">Inject Selkies streaming config</span>
                <span className="block text-xs text-slate-500">
                  Adds <code className="text-slate-700">SELKIES_ENCODER</code>, bitrate, and resize vars to Compose.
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
                <span className="block font-medium text-slate-900">Generate .env &amp; .env.example</span>
                <span className="block text-xs text-slate-500">
                  Separates passwords from <code className="text-slate-700">docker-compose.yaml</code>.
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
                <span className="block font-medium text-slate-900">Use kali-rolling DEB822 sources</span>
                <span className="block text-xs text-slate-500">
                  Writes <code className="text-slate-700">/etc/apt/sources.list.d/kali.sources</code> and runs <code className="text-slate-700">full-upgrade</code> in Dockerfile.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={buildOptions.kernelTarget === '7.1.5'}
                onChange={() => onToggleBuildOption('kernelTarget')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
              />
              <span className="text-sm">
                <span className="block font-medium text-slate-900">Include Linux 7.1.5 host kernel script</span>
                <span className="block text-xs text-slate-500">
                  Adds <code className="text-slate-700">kernel-7.1.5-host-build.sh</code> for upgrading the Docker host/VM kernel (containers share the host kernel).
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
                <span className="block font-medium text-slate-900">Native build (no QEMU emulation)</span>
                <span className="block text-xs text-slate-500">
                  Removes cross-architecture <code className="text-slate-700">platform:</code> pinning and targets bare-metal execution.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={buildOptions.includeSetupScript}
                onChange={() => onToggleBuildOption('includeSetupScript')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
              />
              <span className="text-sm">
                <span className="block font-medium text-slate-900">Include setup.sh bootstrap script</span>
                <span className="block text-xs text-slate-500">
                  Creates <code className="text-slate-700">./kali-config</code> with PUID/PGID ownership and launches Compose.
                </span>
              </span>
            </label>
          </div>

          <button
            type="button"
            onClick={onDownloadBundle}
            className="mt-5 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Download Deployment Bundle (.zip)
          </button>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-slate-600" />
            <h2 className="text-base font-semibold text-slate-900">Docker CLI Runbook</h2>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Execute these commands on any host running Docker Engine and Compose v2.
          </p>

          <div className="mt-4 divide-y divide-slate-200">
            {cliSteps.map((step) => (
              <div key={step.id} className="py-3.5 first:pt-2 last:pb-0">
                <p className="text-xs font-medium text-slate-700">{step.title}</p>
                <div className="mt-1.5 flex items-center justify-between gap-2 bg-slate-950 text-slate-100 rounded-lg px-3 py-2">
                  <code className="text-xs font-mono overflow-x-auto whitespace-nowrap">{step.command}</code>
                  <button
                    type="button"
                    onClick={() => copyText(step.id, step.command)}
                    aria-label={`Copy ${step.title}`}
                    className="p-1 text-slate-400 hover:text-white shrink-0"
                  >
                    {copiedId === step.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {(httpEndpoint || httpsEndpoint) && (
            <div className="mt-4 pt-4 border-t border-slate-200 text-xs text-slate-600 space-y-1">
              <p className="font-medium text-slate-800">KasmVNC Webtop Endpoints after startup</p>
              {httpEndpoint && (
                <p className="font-mono">
                  HTTP: <span className="text-slate-900">{httpEndpoint}</span>
                </p>
              )}
              {httpsEndpoint && (
                <p className="font-mono">
                  HTTPS: <span className="text-slate-900">{httpsEndpoint}</span>
                </p>
              )}
            </div>
          )}
        </section>
      </aside>
    </div>
  );
};
