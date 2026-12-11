import { dump as yamlDump, load as yamlLoad } from 'js-yaml';
import JSZip from 'jszip';
import {
  AuditFinding,
  BuildOptions,
  BundleFiles,
  ComposeService,
  ComposeStack,
  EnvEntry,
  PortMapping,
  VolumeMapping,
} from '../types/compose';

export const INITIAL_KALI_YAML = `services:
  kali-linux:
    image: lscr.io/linuxserver/kali-linux:latest
    container_name: kali-linux
    platform: linux/amd64
    environment:
      - PUID=1000
      - PGID=1000
      - TZ=America/Los_Angeles
      - CUSTOM_USER=kali
      - PASSWORD=changeme
      - DOCKER_MODS=linuxserver/mods:universal-package-install
      - INSTALL_PACKAGES=kali-linux-default
    volumes:
      - ./kali-config:/config
    ports:
      - 3000:3000
      - 3001:3001
    shm_size: "1gb"
    cap_add:
      - NET_ADMIN
    restart: unless-stopped`;

export const KALI_SOURCES_CONTENT = `# See https://www.kali.org/docs/general-use/kali-apt-sources/
Types: deb
URIs: http://http.kali.org/kali/
Suites: kali-rolling
Components: main contrib non-free non-free-firmware
Signed-By: /usr/share/keyrings/kali-archive-keyring.gpg
`;

export const KALI_METAPACKAGES = [
  { id: 'kali-linux-default', label: 'kali-linux-default', size: '~2.9 GB', summary: 'Standard Kali desktop toolset' },
  { id: 'kali-linux-headless', label: 'kali-linux-headless', size: '~1.4 GB', summary: 'CLI tools without extra GUI apps' },
  { id: 'kali-tools-top10', label: 'kali-tools-top10', size: '~480 MB', summary: 'Nmap, Metasploit, Wireshark, Burp, Hydra' },
  { id: 'kali-tools-web', label: 'kali-tools-web', size: '~890 MB', summary: 'Web application assessment suite' },
  { id: 'kali-tools-wireless', label: 'kali-tools-wireless', size: '~420 MB', summary: 'Aircrack-ng, Kismet, Wifite utilities' },
  { id: 'kali-tools-forensics', label: 'kali-tools-forensics', size: '~1.1 GB', summary: 'Autopsy, Binwalk, Sleuthkit, Volatility' },
];

export const COMPANION_TEMPLATES: Array<{
  key: string;
  label: string;
  description: string;
  buildService: () => ComposeService;
}> = [
  {
    key: 'caddy',
    label: 'Caddy TLS Proxy',
    description: 'Terminates local HTTPS in front of Kali Webtop port 3000.',
    buildService: () => ({
      id: uid('svc'),
      name: 'caddy-proxy',
      image: 'caddy:2-alpine',
      containerName: 'kali-caddy-proxy',
      platform: 'linux/amd64',
      environment: [],
      volumes: [
        { id: uid('vol'), source: './Caddyfile', target: '/etc/caddy/Caddyfile', mode: 'ro' },
        { id: uid('vol'), source: 'caddy_data', target: '/data' },
      ],
      ports: [
        { id: uid('port'), hostIp: '127.0.0.1', hostPort: '8443', containerPort: '443', protocol: 'tcp' },
      ],
      shmSize: '',
      capAdd: [],
      restart: 'unless-stopped',
      dependsOn: ['kali-linux'],
    }),
  },
  {
    key: 'gluetun',
    label: 'Gluetun VPN Sidecar',
    description: 'Isolated WireGuard/OpenVPN tunnel with built-in firewall kill-switch.',
    buildService: () => ({
      id: uid('svc'),
      name: 'gluetun-vpn',
      image: 'qmcgaw/gluetun:latest',
      containerName: 'gluetun-vpn',
      platform: 'linux/amd64',
      environment: [
        { id: uid('env'), key: 'VPN_SERVICE_PROVIDER', value: 'custom' },
        { id: uid('env'), key: 'VPN_TYPE', value: 'wireguard' },
        { id: uid('env'), key: 'TZ', value: 'America/Los_Angeles' },
      ],
      volumes: [{ id: uid('vol'), source: './gluetun', target: '/gluetun' }],
      ports: [],
      shmSize: '',
      capAdd: ['NET_ADMIN'],
      restart: 'unless-stopped',
    }),
  },
  {
    key: 'portainer',
    label: 'Portainer CE',
    description: 'Web UI for inspecting container logs, volumes, and console sessions.',
    buildService: () => ({
      id: uid('svc'),
      name: 'portainer',
      image: 'portainer/portainer-ce:latest',
      containerName: 'portainer',
      platform: 'linux/amd64',
      environment: [],
      volumes: [
        { id: uid('vol'), source: '/var/run/docker.sock', target: '/var/run/docker.sock' },
        { id: uid('vol'), source: 'portainer_data', target: '/data' },
      ],
      ports: [
        { id: uid('port'), hostIp: '127.0.0.1', hostPort: '9443', containerPort: '9443', protocol: 'tcp' },
      ],
      shmSize: '',
      capAdd: [],
      restart: 'unless-stopped',
    }),
  },
  {
    key: 'selkies',
    label: 'Selkies-GStreamer',
    description: 'Low-latency WebRTC and WebSocket desktop streaming sidecar for X11 sessions.',
    buildService: () => ({
      id: uid('svc'),
      name: 'selkies-gstreamer',
      image: 'ghcr.io/selkies-project/selkies-gstreamer/gst-web:latest',
      containerName: 'kali-selkies',
      platform: 'linux/amd64',
      environment: [
        { id: uid('env'), key: 'DISPLAY', value: ':0' },
        { id: uid('env'), key: 'SELKIES_ENCODER', value: 'x264enc' },
        { id: uid('env'), key: 'SELKIES_FRAMERATE', value: '30' },
        { id: uid('env'), key: 'SELKIES_VIDEO_BITRATE', value: '4000' },
        { id: uid('env'), key: 'SELKIES_ENABLE_RESIZE', value: 'true' },
        { id: uid('env'), key: 'SELKIES_AUDIO_ENABLED', value: 'true' },
      ],
      volumes: [{ id: uid('vol'), source: '/tmp/.X11-unix', target: '/tmp/.X11-unix' }],
      ports: [
        { id: uid('port'), hostIp: '127.0.0.1', hostPort: '8080', containerPort: '8080', protocol: 'tcp' },
      ],
      shmSize: '1gb',
      capAdd: [],
      restart: 'unless-stopped',
      dependsOn: ['kali-linux'],
    }),
  },
];

let counter = 0;
export function uid(prefix: string): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}_${counter}`;
}

export function generateStrongPassword(length = 20): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*_-';
  const array = new Uint32Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(array);
  } else {
    for (let i = 0; i < length; i++) {
      array[i] = Math.floor(Math.random() * chars.length);
    }
  }
  return Array.from(array, (n) => chars[n % chars.length]).join('');
}

export function isSecretKey(key: string): boolean {
  const upper = key.toUpperCase();
  return (
    upper.includes('PASSWORD') ||
    upper.includes('SECRET') ||
    upper.includes('TOKEN') ||
    upper.includes('API_KEY') ||
    upper.includes('PRIVATE_KEY')
  );
}

function parsePortString(raw: string | number): PortMapping {
  const str = String(raw).trim();
  let protocol: 'tcp' | 'udp' = 'tcp';
  let clean = str;
  if (clean.endsWith('/udp')) {
    protocol = 'udp';
    clean = clean.slice(0, -4);
  } else if (clean.endsWith('/tcp')) {
    clean = clean.slice(0, -4);
  }
  const parts = clean.split(':');
  if (parts.length === 3) {
    return {
      id: uid('port'),
      hostIp: parts[0],
      hostPort: parts[1],
      containerPort: parts[2],
      protocol,
    };
  }
  if (parts.length === 2) {
    return {
      id: uid('port'),
      hostIp: '',
      hostPort: parts[0],
      containerPort: parts[1],
      protocol,
    };
  }
  return {
    id: uid('port'),
    hostIp: '',
    hostPort: parts[0],
    containerPort: parts[0],
    protocol,
  };
}

function parseVolumeString(raw: string): VolumeMapping {
  const parts = raw.trim().split(':');
  if (parts.length >= 3) {
    return {
      id: uid('vol'),
      source: parts[0],
      target: parts[1],
      mode: parts[2] === 'ro' ? 'ro' : 'rw',
    };
  }
  if (parts.length === 2) {
    return {
      id: uid('vol'),
      source: parts[0],
      target: parts[1],
    };
  }
  return {
    id: uid('vol'),
    source: raw.trim(),
    target: raw.trim(),
  };
}

function parseEnvList(rawEnv: unknown): EnvEntry[] {
  if (Array.isArray(rawEnv)) {
    return rawEnv
      .map((item) => String(item))
      .map((line) => {
        const idx = line.indexOf('=');
        if (idx === -1) return { id: uid('env'), key: line.trim(), value: '' };
        return {
          id: uid('env'),
          key: line.slice(0, idx).trim(),
          value: line.slice(idx + 1),
        };
      });
  }
  if (rawEnv && typeof rawEnv === 'object') {
    return Object.entries(rawEnv as Record<string, unknown>).map(([key, val]) => ({
      id: uid('env'),
      key,
      value: val === null || val === undefined ? '' : String(val),
    }));
  }
  return [];
}

export function parseComposeYaml(rawYaml: string, sourceLabel = 'docker-compose.yaml'): ComposeStack {
  const doc = yamlLoad(rawYaml) as Record<string, unknown> | null;
  if (!doc || typeof doc !== 'object' || !doc.services || typeof doc.services !== 'object') {
    throw new Error('Invalid Compose YAML: expected a top-level "services:" mapping.');
  }

  const servicesObj = doc.services as Record<string, Record<string, unknown>>;
  const services: ComposeService[] = Object.entries(servicesObj).map(([name, cfg]) => {
    const portsRaw = Array.isArray(cfg.ports) ? cfg.ports : [];
    const volumesRaw = Array.isArray(cfg.volumes) ? cfg.volumes : [];
    const capAddRaw = Array.isArray(cfg.cap_add) ? cfg.cap_add.map(String) : [];
    const dependsOnRaw = Array.isArray(cfg.depends_on)
      ? cfg.depends_on.map(String)
      : cfg.depends_on && typeof cfg.depends_on === 'object'
        ? Object.keys(cfg.depends_on as Record<string, unknown>)
        : [];

    const restartVal = String(cfg.restart ?? 'unless-stopped');
    const restart: ComposeService['restart'] =
      restartVal === 'no' ||
      restartVal === 'always' ||
      restartVal === 'unless-stopped' ||
      restartVal === 'on-failure'
        ? restartVal
        : 'unless-stopped';

    const buildObj = cfg.build && typeof cfg.build === 'object' ? (cfg.build as Record<string, unknown>) : null;

    return {
      id: uid('svc'),
      name,
      image: String(cfg.image ?? ''),
      containerName: String(cfg.container_name ?? name),
      platform: String(cfg.platform ?? ''),
      environment: parseEnvList(cfg.environment),
      volumes: volumesRaw.map((v) => parseVolumeString(String(v))),
      ports: portsRaw.map((p) => parsePortString(p as string | number)),
      shmSize: cfg.shm_size ? String(cfg.shm_size) : '',
      capAdd: capAddRaw,
      restart,
      networkMode: cfg.network_mode ? String(cfg.network_mode) : undefined,
      dependsOn: dependsOnRaw.length > 0 ? dependsOnRaw : undefined,
      command: cfg.command ? String(cfg.command) : undefined,
      useCustomBuild: Boolean(cfg.build),
      buildContext: buildObj && buildObj.context ? String(buildObj.context) : typeof cfg.build === 'string' ? cfg.build : '.',
      buildDockerfile: buildObj && buildObj.dockerfile ? String(buildObj.dockerfile) : 'Dockerfile',
    };
  });

  const networks = doc.networks && typeof doc.networks === 'object' ? Object.keys(doc.networks as object) : [];
  const namedVolumes = doc.volumes && typeof doc.volumes === 'object' ? Object.keys(doc.volumes as object) : [];

  return {
    id: uid('stack'),
    stackName: services[0]?.name ? `${services[0].name}-stack` : 'compose-stack',
    sourceLabel,
    services,
    networks,
    namedVolumes,
  };
}

export async function extractYamlFromUploadedFile(file: File): Promise<{ content: string; label: string }> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const isZip = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;

  if (isZip || file.name.toLowerCase().endsWith('.docx')) {
    const zip = await JSZip.loadAsync(buffer);
    const docEntry = zip.file('word/document.xml');
    if (!docEntry) {
      throw new Error('Archive does not contain word/document.xml or Compose YAML.');
    }
    const xmlStr = await docEntry.async('text');
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlStr, 'application/xml');
    const paragraphs = Array.from(xmlDoc.getElementsByTagNameNS('*', 'p'));
    const lines = paragraphs.map((p) => {
      const texts = Array.from(p.getElementsByTagNameNS('*', 't')).map((t) => t.textContent ?? '');
      return texts.join('');
    });
    const extracted = lines.join('\n').trim();
    if (!extracted) {
      throw new Error('Could not find Compose YAML text inside the uploaded document.');
    }
    return { content: extracted, label: `${file.name} (extracted)` };
  }

  const text = new TextDecoder('utf-8').decode(bytes);
  return { content: text, label: file.name };
}

export function serializeComposeStack(
  stack: ComposeStack,
  options: Pick<BuildOptions, 'externalizeSecrets' | 'useCustomBuild' | 'enableSelkies' | 'nativeNoQemu'>,
): string {
  const servicesRecord: Record<string, Record<string, unknown>> = {};
  const detectedNamedVolumes = new Set<string>(stack.namedVolumes);

  for (const svc of stack.services) {
    const entry: Record<string, unknown> = {};
    const isKaliPrimary = svc.name === 'kali-linux' || svc.image.includes('kali-linux');

    if (options.useCustomBuild && isKaliPrimary) {
      entry.build = {
        context: svc.buildContext || '.',
        dockerfile: svc.buildDockerfile || 'Dockerfile',
      };
      if (svc.image) {
        entry.image = `${svc.containerName || svc.name}:local`;
      }
    } else if (svc.useCustomBuild) {
      entry.build = {
        context: svc.buildContext || '.',
        dockerfile: svc.buildDockerfile || 'Dockerfile',
      };
      if (svc.image) entry.image = svc.image;
    } else if (svc.image) {
      entry.image = svc.image;
    }

    if (svc.containerName) entry.container_name = svc.containerName;
    if (svc.platform && !options.nativeNoQemu) entry.platform = svc.platform;

    const envLines = svc.environment
      .filter((e) => {
        if (!e.key.trim()) return false;
        if (options.useCustomBuild && isKaliPrimary) {
          if (e.key === 'DOCKER_MODS' && e.value.includes('universal-package-install')) return false;
          if (e.key === 'INSTALL_PACKAGES') return false;
        }
        return true;
      })
      .map((e) => {
        if (options.externalizeSecrets && isSecretKey(e.key)) {
          return `${e.key}=\${${e.key}}`;
        }
        return `${e.key}=${e.value}`;
      });

    if (options.enableSelkies && isKaliPrimary) {
      const selkiesDefaults: Array<[string, string]> = [
        ['SELKIES_UI_TITLE', 'Kali Linux XFCE'],
        ['SELKIES_ENCODER', 'x264enc'],
        ['SELKIES_FRAMERATE', '30'],
        ['SELKIES_VIDEO_BITRATE', '4000'],
        ['SELKIES_AUDIO_ENABLED', 'true'],
        ['SELKIES_ENABLE_RESIZE', 'true'],
      ];
      for (const [k, v] of selkiesDefaults) {
        if (!envLines.some((line) => line.startsWith(`${k}=`))) {
          envLines.push(`${k}=${v}`);
        }
      }
    }

    if (envLines.length > 0) {
      entry.environment = envLines;
    }

    if (svc.volumes.length > 0) {
      entry.volumes = svc.volumes.map((v) => {
        if (
          v.source &&
          !v.source.startsWith('.') &&
          !v.source.startsWith('/') &&
          !v.source.startsWith('~')
        ) {
          detectedNamedVolumes.add(v.source);
        }
        return v.mode === 'ro' ? `${v.source}:${v.target}:ro` : `${v.source}:${v.target}`;
      });
    }

    if (svc.ports.length > 0 && !svc.networkMode?.startsWith('service:')) {
      entry.ports = svc.ports.map((p) => {
        const base = p.hostIp
          ? `${p.hostIp}:${p.hostPort}:${p.containerPort}`
          : `${p.hostPort}:${p.containerPort}`;
        return p.protocol === 'udp' ? `${base}/udp` : base;
      });
    }

    if (svc.shmSize) entry.shm_size = svc.shmSize;
    if (svc.capAdd.length > 0) entry.cap_add = [...svc.capAdd];
    if (svc.networkMode) entry.network_mode = svc.networkMode;
    if (svc.dependsOn && svc.dependsOn.length > 0) entry.depends_on = [...svc.dependsOn];
    if (svc.command) entry.command = svc.command;
    if (svc.restart) entry.restart = svc.restart;

    servicesRecord[svc.name] = entry;
  }

  const root: Record<string, unknown> = {
    services: servicesRecord,
  };

  if (detectedNamedVolumes.size > 0) {
    const vols: Record<string, Record<string, never>> = {};
    for (const v of detectedNamedVolumes) {
      vols[v] = {};
    }
    root.volumes = vols;
  }

  if (stack.networks.length > 0) {
    const nets: Record<string, Record<string, never>> = {};
    for (const n of stack.networks) {
      nets[n] = {};
    }
    root.networks = nets;
  }

  return yamlDump(root, {
    indent: 2,
    lineWidth: 120,
    noRefs: true,
  });
}

export function generateDockerfile(stack: ComposeStack, options: BuildOptions): string | null {
  if (!options.useCustomBuild) return null;
  const primary = stack.services.find((s) => s.name === 'kali-linux' || s.image.includes('kali')) ?? stack.services[0];
  if (!primary) return null;

  const baseImage = primary.image || 'lscr.io/linuxserver/kali-linux:latest';
  const installEnv = primary.environment.find((e) => e.key === 'INSTALL_PACKAGES')?.value ?? '';
  const pkgSet = new Set<string>(
    installEnv
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  for (const tool of options.prebakedTools) {
    pkgSet.add(tool);
  }
  const packages = Array.from(pkgSet);
  const packageBlock =
    packages.length > 0
      ? packages.map((pkg) => `      ${pkg}`).join(' \\\n')
      : '      kali-linux-default';

  const kaliSourcesBlock = options.kaliRollingSources
    ? `RUN mkdir -p /etc/apt/sources.list.d /usr/share/keyrings && \\
    curl -fsSL https://archive.kali.org/archive-keyring.gpg -o /usr/share/keyrings/kali-archive-keyring.gpg && \\
    printf '%s\\n' \\
      '# See https://www.kali.org/docs/general-use/kali-apt-sources/' \\
      'Types: deb' \\
      'URIs: http://http.kali.org/kali/' \\
      'Suites: kali-rolling' \\
      'Components: main contrib non-free non-free-firmware' \\
      'Signed-By: /usr/share/keyrings/kali-archive-keyring.gpg' \\
      > /etc/apt/sources.list.d/kali.sources

`
    : '';

  return `# Pre-baked image build for ${primary.containerName || primary.name}
# Eliminates runtime package download delay on container startup
FROM ${baseImage}

ENV DEBIAN_FRONTEND=noninteractive

${kaliSourcesBlock}RUN apt-get update && \\
    apt-get full-upgrade -y && \\
    apt-get install -y --no-install-recommends \\
${packageBlock} && \\
    apt-get clean && \\
    rm -rf /var/lib/apt/lists/*
`;
}

export function generateKernelUpgradeScript(options: BuildOptions): string | null {
  if (options.kernelTarget !== '7.1.5') return null;
  return `#!/usr/bin/env bash
set -euo pipefail

# Native bare-metal Linux kernel 7.1.5 build (no QEMU / no VM).
# Run directly on your native Linux Docker host to compile and install
# Linux 7.1.5 .deb packages and update GRUB.

KERNEL_VER="7.1.5"
TARBALL="linux-\${KERNEL_VER}.tar.xz"
URL="https://cdn.kernel.org/pub/linux/kernel/v7.x/\${TARBALL}"

echo "Installing native kernel build prerequisites..."
sudo apt-get update
sudo apt-get install -y build-essential bc bison flex libssl-dev libelf-dev dwarves cpio zstd curl xz-utils debhelper-compat

mkdir -p /tmp/kernel-build
cd /tmp/kernel-build

if [ ! -f "\${TARBALL}" ]; then
  echo "Downloading Linux \${KERNEL_VER} from kernel.org..."
  curl -fLO "\${URL}"
fi

rm -rf "linux-\${KERNEL_VER}"
tar -xf "\${TARBALL}"
cd "linux-\${KERNEL_VER}"

if [ -f "/boot/config-\$(uname -r)" ]; then
  cp "/boot/config-\$(uname -r)" .config
  yes "" | make olddefconfig
else
  make defconfig
fi

scripts/config --disable SYSTEM_TRUSTED_KEYS || true
scripts/config --disable SYSTEM_REVOCATION_KEYS || true
scripts/config --set-str SYSTEM_TRUSTED_KEYS "" || true

echo "Compiling native Linux \${KERNEL_VER} Debian packages..."
make -j"\$(nproc)" bindeb-pkg LOCALVERSION=-kali-native

echo "Installing generated linux-image and linux-headers .deb packages..."
sudo dpkg -i ../linux-image-\${KERNEL_VER}*.deb ../linux-headers-\${KERNEL_VER}*.deb
sudo update-grub || true
echo "Reboot your Linux host to boot directly into Linux \${KERNEL_VER}."
`;
}

export function generateEnvFiles(stack: ComposeStack): { envFile: string; envExampleFile: string } {
  const secretEntries: EnvEntry[] = [];
  for (const svc of stack.services) {
    for (const env of svc.environment) {
      if (isSecretKey(env.key) && !secretEntries.some((s) => s.key === env.key)) {
        secretEntries.push(env);
      }
    }
  }

  if (secretEntries.length === 0) {
    return {
      envFile: '# No externalized secret variables configured.\n',
      envExampleFile: '# No externalized secret variables configured.\n',
    };
  }

  const envLines = [
    '# Local environment secrets for Docker Compose (do not commit to git)',
    ...secretEntries.map((e) => `${e.key}=${e.value}`),
    '',
  ];
  const exampleLines = [
    '# Copy to .env and replace placeholder values before running docker compose up -d',
    ...secretEntries.map((e) => `${e.key}=REPLACE_WITH_STRONG_${e.key}`),
    '',
  ];
  return {
    envFile: envLines.join('\n'),
    envExampleFile: exampleLines.join('\n'),
  };
}

export function generateSetupScript(stack: ComposeStack, options: BuildOptions): string {
  const primary = stack.services[0];
  const puid = primary?.environment.find((e) => e.key === 'PUID')?.value || '1000';
  const pgid = primary?.environment.find((e) => e.key === 'PGID')?.value || '1000';

  const localDirs = new Set<string>();
  for (const svc of stack.services) {
    for (const vol of svc.volumes) {
      if (vol.source.startsWith('./') && !vol.source.endsWith('.yml') && !vol.source.endsWith('.yaml') && !vol.source.includes('Caddyfile')) {
        localDirs.add(vol.source);
      }
    }
  }

  const mkdirLines = Array.from(localDirs).map((d) => `mkdir -p "${d}" && chown -R ${puid}:${pgid} "${d}" || true`);

  return `#!/usr/bin/env bash
set -euo pipefail

echo "Checking Docker Compose v2 availability..."
if ! docker compose version >/dev/null 2>&1; then
  echo "Error: Docker Compose v2 plugin is required (docker compose)."
  exit 1
fi

${mkdirLines.length > 0 ? `# Prepare persistent bind-mount directories\n${mkdirLines.join('\n')}` : '# No relative bind-mount directories to initialize'}

${options.externalizeSecrets ? 'if [ ! -f .env ]; then\n  cp .env.example .env\n  echo "Created .env from .env.example — verify credentials before exposing ports."\nfi\n' : ''}
${options.useCustomBuild ? 'echo "Building custom pre-baked container image..."\ndocker compose build\n' : 'echo "Pulling container images..."\ndocker compose pull\n'}
echo "Starting stack in detached mode..."
docker compose up -d

echo ""
echo "Stack is starting. Inspect progress with:"
echo "  docker compose logs -f"
`;
}

export function generateReadme(stack: ComposeStack, options: BuildOptions): string {
  const primary = stack.services[0];
  const ports = primary?.ports ?? [];
  const webUrl = ports.find((p) => p.containerPort === '3000');
  const httpsUrl = ports.find((p) => p.containerPort === '3001');

  const accessLines: string[] = [];
  if (webUrl) {
    const host = webUrl.hostIp || 'localhost';
    accessLines.push(`- Webtop HTTP: \`http://${host}:${webUrl.hostPort}\``);
  }
  if (httpsUrl) {
    const host = httpsUrl.hostIp || 'localhost';
    accessLines.push(`- Webtop HTTPS (KasmVNC): \`https://${host}:${httpsUrl.hostPort}\``);
  }

  return `# ${stack.stackName}

Generated by ComposeForge from \`${stack.sourceLabel}\`.

## Services (${stack.services.length})

${stack.services.map((s) => `- **${s.name}** (\`${s.image || 'custom build'}\`)`).join('\n')}

## Quick Start

\`\`\`bash
chmod +x setup.sh
./setup.sh
\`\`\`

Or run manually:

\`\`\`bash
${options.useCustomBuild ? 'docker compose build\n' : 'docker compose pull\n'}docker compose up -d
docker compose logs -f
\`\`\`

## Endpoints

${accessLines.length > 0 ? accessLines.join('\n') : '- Inspect `docker compose ps` for mapped ports.'}
`;
}

export function generateBundleFiles(stack: ComposeStack, options: BuildOptions): BundleFiles {
  const composeYaml = serializeComposeStack(stack, options);
  const dockerfile = generateDockerfile(stack, options);
  const kaliSources = options.kaliRollingSources ? KALI_SOURCES_CONTENT : null;
  const kernelUpgradeScript = generateKernelUpgradeScript(options);
  const { envFile, envExampleFile } = generateEnvFiles(stack);
  const setupScript = generateSetupScript(stack, options);
  const readmeMd = generateReadme(stack, options);
  return {
    composeYaml,
    dockerfile,
    kaliSources,
    kernelUpgradeScript,
    envFile,
    envExampleFile,
    setupScript,
    readmeMd,
  };
}

export async function downloadBundleZip(stack: ComposeStack, options: BuildOptions): Promise<void> {
  const files = generateBundleFiles(stack, options);
  const zip = new JSZip();
  zip.file('docker-compose.yaml', files.composeYaml);
  if (files.dockerfile) {
    zip.file('Dockerfile', files.dockerfile);
  }
  if (files.kaliSources) {
    zip.file('kali.sources', files.kaliSources);
  }
  if (files.kernelUpgradeScript) {
    zip.file('kernel-7.1.5-host-build.sh', files.kernelUpgradeScript, { unixPermissions: '755' });
  }
  if (options.externalizeSecrets) {
    zip.file('.env', files.envFile);
    zip.file('.env.example', files.envExampleFile);
  }
  if (options.includeSetupScript) {
    zip.file('setup.sh', files.setupScript, { unixPermissions: '755' });
  }
  zip.file('README.md', files.readmeMd);

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${stack.stackName || 'docker-stack'}-bundle.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function auditComposeStack(stack: ComposeStack, options: BuildOptions): AuditFinding[] {
  const findings: AuditFinding[] = [];

  for (const svc of stack.services) {
    const passEnv = svc.environment.find((e) => isSecretKey(e.key));
    if (passEnv) {
      const isWeak =
        passEnv.value.toLowerCase() === 'changeme' ||
        passEnv.value.toLowerCase() === 'password' ||
        passEnv.value.length < 10;

      if (!options.externalizeSecrets || isWeak) {
        findings.push({
          id: `audit_cred_${svc.id}`,
          serviceName: svc.name,
          severity: 'warning',
          category: 'Credentials',
          title: isWeak
            ? `Weak default credential on ${passEnv.key}`
            : `Plaintext ${passEnv.key} embedded in Compose YAML`,
          detail: isWeak
            ? `${svc.name} currently uses "${passEnv.value}" in plaintext inside docker-compose.yaml. Anyone on the local network reaching port 3000/3001 can attempt login.`
            : `${svc.name} embeds ${passEnv.key} directly in docker-compose.yaml instead of referencing a .env file.`,
          recommendation: 'Externalize secrets to .env (${PASSWORD}) and rotate to a 20-character random credential.',
          fixLabel: 'Externalize & Rotate',
          fixActionId: 'externalize-secrets',
        });
      } else {
        findings.push({
          id: `audit_cred_ok_${svc.id}`,
          serviceName: svc.name,
          severity: 'verified',
          category: 'Credentials',
          title: `${passEnv.key} externalized to .env`,
          detail: `Compose YAML references \${${passEnv.key}} and keeps the credential isolated in .env.`,
          recommendation: 'Keep .env excluded from version control (.gitignore).',
        });
      }
    }

    const wildcardPorts = svc.ports.filter((p) => !p.hostIp || p.hostIp === '0.0.0.0');
    if (wildcardPorts.length > 0 && !svc.networkMode?.startsWith('service:')) {
      findings.push({
        id: `audit_ports_${svc.id}`,
        serviceName: svc.name,
        severity: 'warning',
        category: 'Network',
        title: `Wildcard 0.0.0.0 binding on ${wildcardPorts.map((p) => p.hostPort).join(', ')}`,
        detail: `Ports ${wildcardPorts.map((p) => `${p.hostPort}:${p.containerPort}`).join(', ')} listen on every host network interface, exposing the desktop UI across LAN/Wi-Fi.`,
        recommendation: 'Bind ports to 127.0.0.1 for local-only access or place Caddy/Tailscale in front.',
        fixLabel: 'Bind to 127.0.0.1',
        fixActionId: 'bind-localhost',
      });
    } else if (svc.ports.length > 0) {
      findings.push({
        id: `audit_ports_ok_${svc.id}`,
        serviceName: svc.name,
        severity: 'verified',
        category: 'Network',
        title: `Host ports scoped to ${svc.ports.map((p) => `${p.hostIp}:${p.hostPort}`).join(', ')}`,
        detail: 'Webtop/service endpoints are restricted to explicit host interface bindings.',
        recommendation: 'Forward via SSH tunnel or HTTPS reverse proxy when remote access is needed.',
      });
    }

    if (svc.capAdd.includes('NET_ADMIN')) {
      findings.push({
        id: `audit_cap_${svc.id}`,
        serviceName: svc.name,
        severity: 'notice',
        category: 'Capabilities',
        title: 'NET_ADMIN Linux capability granted',
        detail: 'Allows packet manipulation, WireGuard/OpenVPN interfaces, and raw network tooling inside the container namespace.',
        recommendation: 'Required for Kali network diagnostics and VPN clients; remove if running pure web/code workflows.',
      });
    }

    if (svc.image.includes('kali-linux') || svc.name === 'kali-linux') {
      if (!svc.shmSize || svc.shmSize === '64m' || svc.shmSize === '64mb') {
        findings.push({
          id: `audit_shm_${svc.id}`,
          serviceName: svc.name,
          severity: 'warning',
          category: 'Runtime',
          title: 'Insufficient shared memory (shm_size)',
          detail: 'Default 64 MB /dev/shm causes Chromium and KasmVNC desktop sessions to crash under load.',
          recommendation: 'Set shm_size to at least "1gb".',
          fixLabel: 'Set shm_size: 1gb',
          fixActionId: 'set-shm-1gb',
        });
      } else {
        findings.push({
          id: `audit_shm_ok_${svc.id}`,
          serviceName: svc.name,
          severity: 'verified',
          category: 'Runtime',
          title: `Shared memory allocated (${svc.shmSize})`,
          detail: 'Provides stable /dev/shm headroom for KasmVNC rendering and desktop browsers.',
          recommendation: 'Increase to "2gb" if running multiple browser tabs or Burp Suite alongside desktop apps.',
        });
      }

      const hasUniversalMod = svc.environment.some(
        (e) => e.key === 'DOCKER_MODS' && e.value.includes('universal-package-install'),
      );
      if (hasUniversalMod && !options.useCustomBuild) {
        findings.push({
          id: `audit_build_${svc.id}`,
          serviceName: svc.name,
          severity: 'notice',
          category: 'Build',
          title: 'Runtime package installation via DOCKER_MODS',
          detail: 'Installing kali-linux-default at container boot downloads ~2.9 GB via apt on initial startup (5–15 minutes).',
          recommendation: 'Switch to a pre-baked Dockerfile build so packages are cached in an immutable local image layer.',
          fixLabel: 'Enable Dockerfile Build',
          fixActionId: 'enable-custom-build',
        });
      } else if (options.useCustomBuild) {
        findings.push({
          id: `audit_build_ok_${svc.id}`,
          serviceName: svc.name,
          severity: 'verified',
          category: 'Build',
          title: 'Pre-baked Dockerfile build enabled',
          detail: 'Packages are compiled into a cached local image layer via docker compose build for instant container restarts.',
          recommendation: 'Run docker compose build --pull occasionally to pick up upstream base image patches.',
        });
      }

      if (options.enableSelkies) {
        findings.push({
          id: `audit_selkies_${svc.id}`,
          serviceName: svc.name,
          severity: 'verified',
          category: 'Runtime',
          title: 'Selkies WebRTC/WebSocket desktop streaming configured',
          detail: 'SELKIES_* environment flags are injected for low-latency XFCE desktop streaming with dynamic display resizing.',
          recommendation: 'Keep shm_size at 1gb or higher for smooth hardware/software encoder ring buffers.',
        });
      }

      if (options.kernelTarget === '7.1.5') {
        findings.push({
          id: `audit_kernel_${svc.id}`,
          serviceName: svc.name,
          severity: 'notice',
          category: 'Runtime',
          title: 'Linux kernel 7.1.5 requires native host kernel upgrade',
          detail: 'Docker containers and gVisor sandboxes share the host Linux kernel (uname -r) and cannot swap kernels from inside a container. Included kernel-7.1.5-host-build.sh compiles Linux 7.1.5 natively without QEMU.',
          recommendation: 'Run kernel-7.1.5-host-build.sh directly on your Linux Docker host and reboot.',
        });
      }

      if (options.nativeNoQemu) {
        findings.push({
          id: `audit_native_${svc.id}`,
          serviceName: svc.name,
          severity: 'verified',
          category: 'Build',
          title: 'Native architecture build (no QEMU emulation)',
          detail: 'Omits forced cross-architecture platform overrides in Compose so Docker builds and runs natively on the host CPU without QEMU binfmt overhead.',
          recommendation: 'Ensure your host architecture matches your chosen container image tags.',
        });
      }
    }

    if (svc.volumes.length > 0) {
      findings.push({
        id: `audit_vol_${svc.id}`,
        serviceName: svc.name,
        severity: 'verified',
        category: 'Persistence',
        title: `Persistent storage mounted (${svc.volumes.map((v) => v.target).join(', ')})`,
        detail: `Host data survives container recreation (${svc.volumes.map((v) => `${v.source} → ${v.target}`).join(', ')}).`,
        recommendation: 'Back up ./kali-config periodically and verify PUID/PGID matches host user ownership.',
      });
    }
  }

  return findings;
}
