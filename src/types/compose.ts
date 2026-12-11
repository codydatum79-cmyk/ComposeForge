export interface EnvEntry {
  id: string;
  key: string;
  value: string;
}

export interface PortMapping {
  id: string;
  hostIp: string;
  hostPort: string;
  containerPort: string;
  protocol: 'tcp' | 'udp';
}

export interface VolumeMapping {
  id: string;
  source: string;
  target: string;
  mode?: 'rw' | 'ro';
}

export interface ComposeService {
  id: string;
  name: string;
  image: string;
  containerName: string;
  platform: string;
  environment: EnvEntry[];
  volumes: VolumeMapping[];
  ports: PortMapping[];
  shmSize: string;
  capAdd: string[];
  restart: 'no' | 'always' | 'unless-stopped' | 'on-failure';
  networkMode?: string;
  dependsOn?: string[];
  command?: string;
  useCustomBuild?: boolean;
  buildContext?: string;
  buildDockerfile?: string;
}

export interface ComposeStack {
  id: string;
  stackName: string;
  sourceLabel: string;
  services: ComposeService[];
  networks: string[];
  namedVolumes: string[];
}

export type AuditSeverity = 'warning' | 'notice' | 'verified';

export interface AuditFinding {
  id: string;
  serviceName: string;
  severity: AuditSeverity;
  category: 'Credentials' | 'Network' | 'Capabilities' | 'Runtime' | 'Persistence' | 'Build';
  title: string;
  detail: string;
  recommendation: string;
  fixLabel?: string;
  fixActionId?: 'externalize-secrets' | 'bind-localhost' | 'enable-custom-build' | 'set-shm-1gb';
}

export interface BuildOptions {
  externalizeSecrets: boolean;
  useCustomBuild: boolean;
  includeSetupScript: boolean;
  enableSelkies: boolean;
  kaliRollingSources: boolean;
  kernelTarget: 'host' | '7.1.5';
  nativeNoQemu: boolean;
  prebakedTools: string[];
}

export interface BundleFiles {
  composeYaml: string;
  dockerfile: string | null;
  kaliSources: string | null;
  kernelUpgradeScript: string | null;
  envFile: string;
  envExampleFile: string;
  setupScript: string;
  readmeMd: string;
}
