import { useEffect, useMemo, useState } from 'react';
import { FolderInput, RotateCcw } from 'lucide-react';
import { BuildExportView } from './components/BuildExportView';
import { DesktopView } from './components/DesktopView';
import { ImportModal } from './components/ImportModal';
import { SecurityAuditView } from './components/SecurityAuditView';
import { ServiceEditor } from './components/ServiceEditor';
import { StackTopology } from './components/StackTopology';
import { AuditFinding, BuildOptions, ComposeService, ComposeStack } from './types/compose';
import {
  auditComposeStack,
  COMPANION_TEMPLATES,
  downloadBundleZip,
  generateBundleFiles,
  generateStrongPassword,
  INITIAL_KALI_YAML,
  isSecretKey,
  parseComposeYaml,
} from './utils/composeEngine';

type ActiveTab = 'overview' | 'configure' | 'audit' | 'build' | 'desktop';

const STORAGE_STACK_KEY = 'composeforge_stack_v1';
const STORAGE_OPTIONS_KEY = 'composeforge_options_v1';

const DEFAULT_OPTIONS: BuildOptions = {
  externalizeSecrets: false,
  useCustomBuild: true,
  includeSetupScript: true,
  enableSelkies: true,
  kaliRollingSources: true,
  kernelTarget: '7.1.5',
  nativeNoQemu: true,
  prebakedTools: ['kali-linux-default'],
};

function loadInitialStack(): ComposeStack {
  try {
    const saved = localStorage.getItem(STORAGE_STACK_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as ComposeStack;
      if (parsed && Array.isArray(parsed.services) && parsed.services.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage read errors and fall back to attached Kali stack
  }
  return parseComposeYaml(INITIAL_KALI_YAML, 'docker-compose_869a2b28.yaml');
}

function loadInitialOptions(): BuildOptions {
  try {
    const saved = localStorage.getItem(STORAGE_OPTIONS_KEY);
    if (saved) {
      return { ...DEFAULT_OPTIONS, ...(JSON.parse(saved) as Partial<BuildOptions>) };
    }
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_OPTIONS;
}

export default function App() {
  const [stack, setStack] = useState<ComposeStack>(loadInitialStack);
  const [buildOptions, setBuildOptions] = useState<BuildOptions>(loadInitialOptions);
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [selectedServiceId, setSelectedServiceId] = useState<string>(() => stack.services[0]?.id ?? '');
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_STACK_KEY, JSON.stringify(stack));
    } catch {
      // Ignore quota errors
    }
  }, [stack]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_OPTIONS_KEY, JSON.stringify(buildOptions));
    } catch {
      // Ignore quota errors
    }
  }, [buildOptions]);

  useEffect(() => {
    if (!stack.services.some((s) => s.id === selectedServiceId)) {
      setSelectedServiceId(stack.services[0]?.id ?? '');
    }
  }, [stack.services, selectedServiceId]);

  const showNotice = (message: string) => {
    setNotice(message);
    setTimeout(() => {
      setNotice((curr) => (curr === message ? null : curr));
    }, 3200);
  };

  const selectedService =
    stack.services.find((s) => s.id === selectedServiceId) ?? stack.services[0];

  const findings = useMemo(
    () => auditComposeStack(stack, buildOptions),
    [stack, buildOptions],
  );

  const bundleFiles = useMemo(
    () => generateBundleFiles(stack, buildOptions),
    [stack, buildOptions],
  );

  const handleUpdateService = (updated: ComposeService) => {
    setStack((prev) => ({
      ...prev,
      services: prev.services.map((s) => (s.id === updated.id ? updated : s)),
    }));
  };

  const handleAddCompanion = (templateKey: string) => {
    const tpl = COMPANION_TEMPLATES.find((t) => t.key === templateKey);
    if (!tpl) return;
    const newSvc = tpl.buildService();
    setStack((prev) => ({
      ...prev,
      services: [...prev.services, newSvc],
    }));
    setSelectedServiceId(newSvc.id);
    showNotice(`Added ${tpl.label} (${newSvc.name}) to stack.`);
  };

  const handleRemoveService = (serviceId: string) => {
    setStack((prev) => {
      if (prev.services.length <= 1) return prev;
      const target = prev.services.find((s) => s.id === serviceId);
      if (target) {
        showNotice(`Removed ${target.name} from stack.`);
      }
      return {
        ...prev,
        services: prev.services.filter((s) => s.id !== serviceId),
      };
    });
  };

  const handleToggleBuildOption = (
    key: 'externalizeSecrets' | 'useCustomBuild' | 'includeSetupScript' | 'enableSelkies' | 'kaliRollingSources' | 'kernelTarget' | 'nativeNoQemu',
  ) => {
    setBuildOptions((prev) => {
      if (key === 'kernelTarget') {
        return { ...prev, kernelTarget: prev.kernelTarget === '7.1.5' ? 'host' : '7.1.5' };
      }
      return {
        ...prev,
        [key]: !prev[key],
      };
    });
  };

  const handleTogglePrebakedTool = (pkg: string) => {
    setBuildOptions((prev) => {
      const exists = prev.prebakedTools.includes(pkg);
      return {
        ...prev,
        prebakedTools: exists
          ? prev.prebakedTools.filter((p) => p !== pkg)
          : [...prev.prebakedTools, pkg],
      };
    });
  };

  const handleApplyFix = (finding: AuditFinding) => {
    if (finding.fixActionId === 'externalize-secrets') {
      setStack((prev) => ({
        ...prev,
        services: prev.services.map((svc) =>
          svc.name === finding.serviceName
            ? {
                ...svc,
                environment: svc.environment.map((env) => {
                  if (!isSecretKey(env.key)) return env;
                  const isWeak =
                    env.value.toLowerCase() === 'changeme' ||
                    env.value.toLowerCase() === 'password' ||
                    env.value.length < 10;
                  return isWeak ? { ...env, value: generateStrongPassword() } : env;
                }),
              }
            : svc,
        ),
      }));
      setBuildOptions((prev) => ({ ...prev, externalizeSecrets: true }));
      showNotice('Rotated weak credential and externalized secrets to .env.');
      return;
    }

    if (finding.fixActionId === 'bind-localhost') {
      setStack((prev) => ({
        ...prev,
        services: prev.services.map((svc) =>
          svc.name === finding.serviceName
            ? {
                ...svc,
                ports: svc.ports.map((p) =>
                  !p.hostIp || p.hostIp === '0.0.0.0' ? { ...p, hostIp: '127.0.0.1' } : p,
                ),
              }
            : svc,
        ),
      }));
      showNotice(`Bound ${finding.serviceName} ports to 127.0.0.1.`);
      return;
    }

    if (finding.fixActionId === 'enable-custom-build') {
      setBuildOptions((prev) => ({ ...prev, useCustomBuild: true }));
      showNotice('Switched stack to pre-baked Dockerfile build.');
      return;
    }

    if (finding.fixActionId === 'set-shm-1gb') {
      setStack((prev) => ({
        ...prev,
        services: prev.services.map((svc) =>
          svc.name === finding.serviceName ? { ...svc, shmSize: '1gb' } : svc,
        ),
      }));
      showNotice(`Set shm_size to 1gb on ${finding.serviceName}.`);
    }
  };

  const handleImportYaml = (rawYaml: string, label: string) => {
    const parsed = parseComposeYaml(rawYaml, label);
    setStack(parsed);
    setSelectedServiceId(parsed.services[0]?.id ?? '');
    setActiveTab('overview');
    showNotice(`Loaded ${parsed.services.length} service(s) from ${label}.`);
  };

  const handleResetDefault = () => {
    const fresh = parseComposeYaml(INITIAL_KALI_YAML, 'docker-compose_869a2b28.yaml');
    setStack(fresh);
    setBuildOptions(DEFAULT_OPTIONS);
    setSelectedServiceId(fresh.services[0]?.id ?? '');
    setActiveTab('overview');
    showNotice('Restored original Kali Linux Compose specification.');
  };

  const handleDownloadBundle = async () => {
    await downloadBundleZip(stack, buildOptions);
    showNotice(`Downloaded ${stack.stackName}-bundle.zip.`);
  };

  const warningCount = findings.filter((f) => f.severity === 'warning').length;

  const pageMeta: Record<ActiveTab, { heading: string; subtitle: string }> = {
    overview: {
      heading: 'Stack Topology & Build Strategy',
      subtitle: `Source: ${stack.sourceLabel} · ${stack.services.length} service${stack.services.length === 1 ? '' : 's'} configured`,
    },
    configure: {
      heading: selectedService ? `Configure ${selectedService.name}` : 'Configure Service',
      subtitle: 'Edit container image, Kali metapackages, environment secrets, ports, and volumes.',
    },
    audit: {
      heading: 'Security & Preflight Audit',
      subtitle: `${warningCount} warning${warningCount === 1 ? '' : 's'} · Automated static checks across credentials, ports, and runtime limits`,
    },
    build: {
      heading: 'Build Artifacts & CLI Runbook',
      subtitle: 'Inspect generated docker-compose.yaml, Dockerfile, .env, and setup.sh before exporting.',
    },
    desktop: {
      heading: 'Live Kali XFCE Desktop (Selkies & noVNC)',
      subtitle: 'Boot the configured Kali Linux XFCE 4.18 workspace and stream it live over Selkies or noVNC.',
    },
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#overview"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('overview');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            ComposeForge
          </a>

          <nav aria-label="Primary workspace views" className="hidden md:flex items-center gap-7 text-sm font-medium">
            {(
              [
                { id: 'overview', label: 'Overview' },
                { id: 'configure', label: 'Configure' },
                { id: 'audit', label: 'Security Audit' },
                { id: 'build', label: 'Build & Run' },
                { id: 'desktop', label: 'Desktop' },
              ] as const
            ).map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-sky-700 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleDownloadBundle}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Download Bundle
            </button>
          </div>
        </div>

        {/* Mobile navigation strip */}
        <div className="md:hidden border-t border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto">
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'configure', label: 'Configure' },
              { id: 'audit', label: 'Audit' },
              { id: 'build', label: 'Build & Run' },
              { id: 'desktop', label: 'Desktop' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                activeTab === item.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Workspace Frame */}
      <div className="flex-1 max-w-[1440px] w-full mx-auto flex flex-col lg:flex-row">
        {/* Workspace Sidebar (256px) */}
        <aside className="lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white px-5 py-6 flex flex-col justify-between gap-6">
          <div className="space-y-6">
            <div>
              <p className="text-xs font-medium text-slate-400">Active Stack</p>
              <p className="mt-1 text-sm font-semibold text-slate-900 truncate">{stack.stackName}</p>
              <p className="mt-0.5 text-xs font-mono text-slate-500 truncate">{stack.sourceLabel}</p>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-400 mb-2">Services</p>
              <div className="space-y-1">
                {stack.services.map((svc) => {
                  const active = svc.id === selectedService?.id;
                  return (
                    <button
                      key={svc.id}
                      type="button"
                      onClick={() => {
                        setSelectedServiceId(svc.id);
                        setActiveTab('configure');
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors flex items-center justify-between gap-2 ${
                        active
                          ? 'bg-slate-100 text-slate-900 font-medium'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <span className="font-mono truncate">{svc.name}</span>
                      <span className="font-mono text-slate-400 tabular-nums shrink-0">
                        {svc.ports.length > 0 ? `:${svc.ports[0].hostPort}` : 'int'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 space-y-2">
            <button
              type="button"
              onClick={() => setIsImportOpen(true)}
              className="w-full inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap"
            >
              <FolderInput className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              Import YAML or DOCX
            </button>
            <button
              type="button"
              onClick={handleResetDefault}
              className="w-full inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              Reset Attached Stack
            </button>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="flex-1 min-w-0 px-6 py-7 lg:px-8">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs text-slate-500">
                <span>Stacks</span>
                <span className="mx-1.5" aria-hidden="true">/</span>
                <span className="font-mono text-slate-700">{stack.stackName}</span>
                <span className="mx-1.5" aria-hidden="true">/</span>
                <span className="capitalize">{activeTab}</span>
              </p>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
                {pageMeta[activeTab].heading}
              </h1>
              <p className="mt-1 text-sm text-slate-500">{pageMeta[activeTab].subtitle}</p>
            </div>

            {notice && (
              <div
                role="status"
                aria-live="polite"
                className="px-3.5 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg shadow-sm"
              >
                {notice}
              </div>
            )}
          </div>

          {activeTab === 'overview' && (
            <StackTopology
              stack={stack}
              findings={findings}
              buildOptions={buildOptions}
              selectedServiceId={selectedService?.id ?? ''}
              onSelectService={setSelectedServiceId}
              onOpenConfigure={(id) => {
                setSelectedServiceId(id);
                setActiveTab('configure');
              }}
              onOpenAudit={() => setActiveTab('audit')}
              onOpenBuild={() => setActiveTab('build')}
              onOpenDesktop={() => setActiveTab('desktop')}
              onAddCompanion={handleAddCompanion}
              onRemoveService={handleRemoveService}
              onToggleBuildOption={handleToggleBuildOption}
            />
          )}

          {activeTab === 'configure' && selectedService && (
            <ServiceEditor
              service={selectedService}
              buildOptions={buildOptions}
              onChange={handleUpdateService}
              onTogglePrebakedTool={handleTogglePrebakedTool}
            />
          )}

          {activeTab === 'audit' && (
            <SecurityAuditView findings={findings} onApplyFix={handleApplyFix} />
          )}

          {activeTab === 'build' && (
            <BuildExportView
              stack={stack}
              bundleFiles={bundleFiles}
              buildOptions={buildOptions}
              onToggleBuildOption={handleToggleBuildOption}
              onDownloadBundle={handleDownloadBundle}
            />
          )}

          {activeTab === 'desktop' && (
            <DesktopView
              stack={stack}
              buildOptions={buildOptions}
              bundleFiles={bundleFiles}
            />
          )}
        </main>
      </div>

      <ImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImportYaml={handleImportYaml}
      />
    </div>
  );
}
