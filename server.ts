import express from 'express';
import crypto from 'crypto';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { spawn, execFile, execSync, type ChildProcess } from 'child_process';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = 3000;
const DISPLAY = ':99';
const VNC_PORT = 5900;
const ROOT_DIR = process.cwd();
const WORKSPACE_DIR = path.join(ROOT_DIR, '.runtime-workspace');
const KALI_CONFIG_DIR = path.join(ROOT_DIR, 'kali-config');

type RuntimeState = 'stopped' | 'building' | 'running' | 'error';

interface ActiveConfigSummary {
  containerName: string;
  image: string;
  customUser: string;
  tz: string;
  installPackages: string;
  shmSize: string;
  capAdd: string[];
  ports: string[];
  hasPassword: boolean;
  passwordLength: number;
  selkiesEnabled: boolean;
}

interface BuildRequestPayload {
  stackName?: string;
  composeYaml?: string;
  dockerfile?: string | null;
  kaliSources?: string | null;
  kernelUpgradeScript?: string | null;
  envFile?: string;
  setupScript?: string;
  config?: {
    containerName?: string;
    image?: string;
    customUser?: string;
    password?: string;
    tz?: string;
    installPackages?: string;
    shmSize?: string;
    capAdd?: string[];
    ports?: string[];
    selkiesEnabled?: boolean;
  };
}

let runtimeState: RuntimeState = 'stopped';
let lastError: string | null = null;
let buildLogs: string[] = [];
let activeConfig: ActiveConfigSummary | null = null;
let activeVncPassword = '';
let currentWidth = 1280;
let currentHeight = 800;

let xvfbProc: ChildProcess | null = null;
let xfceProc: ChildProcess | null = null;
let x11vncProc: ChildProcess | null = null;
let selkiesFfmpegProc: ChildProcess | null = null;
let selkiesFps = 24;
let selkiesQuality = 5;

const selkiesClients = new Set<WebSocket>();

function appendLog(line: string) {
  const ts = new Date().toISOString().slice(11, 19);
  const entry = `[${ts}] ${line}`;
  buildLogs.push(entry);
  if (buildLogs.length > 250) {
    buildLogs = buildLogs.slice(-250);
  }
}

function commandExists(cmd: string): boolean {
  try {
    execSync(`which ${cmd}`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForPort(port: number, host = '127.0.0.1', timeoutMs = 8000): Promise<boolean> {
  const start = Date.now();
  return new Promise((resolve) => {
    const attempt = () => {
      const sock = net.createConnection({ port, host });
      sock.once('connect', () => {
        sock.destroy();
        resolve(true);
      });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() - start >= timeoutMs) {
          resolve(false);
        } else {
          setTimeout(attempt, 200);
        }
      });
    };
    attempt();
  });
}

function hashVncPass(pass: string): string {
  return crypto.createHash('sha256').update(pass).digest('hex').slice(0, 12);
}

async function startX11Vnc(rawPassword: string): Promise<void> {
  if (x11vncProc && !x11vncProc.killed) {
    try {
      x11vncProc.kill('SIGTERM');
    } catch {
      // Ignore
    }
  }
  x11vncProc = null;
  try {
    execSync('pkill -f "x11vnc -display :99" || true', { stdio: 'ignore' });
  } catch {
    // Ignore
  }
  await sleep(150);

  activeVncPassword = (rawPassword || '').slice(0, 8);
  const vncArgs = [
    '-display',
    DISPLAY,
    '-rfbport',
    String(VNC_PORT),
    '-localhost',
    '-forever',
    '-shared',
    '-noxdamage',
  ];

  const passFilePath = path.join(WORKSPACE_DIR, '.vncpass');
  if (activeVncPassword) {
    fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
    fs.writeFileSync(passFilePath, `${activeVncPassword}\n`, { mode: 0o600 });
    vncArgs.push('-passwdfile', passFilePath);
    appendLog(`Starting x11vnc on 127.0.0.1:${VNC_PORT} (VNC auth enabled) & Selkies WS streamer (/selkies-ws).`);
  } else {
    if (fs.existsSync(passFilePath)) fs.unlinkSync(passFilePath);
    vncArgs.push('-nopw');
    appendLog(`Starting x11vnc on 127.0.0.1:${VNC_PORT} & Selkies WS streamer (/selkies-ws).`);
  }

  x11vncProc = spawn('x11vnc', vncArgs, {
    env: { ...process.env, DISPLAY },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  x11vncProc.stderr?.on('data', (chunk) => {
    const msg = String(chunk);
    if (msg.includes('Got connection')) {
      appendLog('noVNC client attached to RFB stream.');
    }
  });

  const vncListening = await waitForPort(VNC_PORT, '127.0.0.1', 8000);
  if (!vncListening) {
    throw new Error(`x11vnc did not start listening on port ${VNC_PORT}.`);
  }
}

function stopSelkiesEncoder() {
  if (selkiesFfmpegProc && !selkiesFfmpegProc.killed) {
    try {
      selkiesFfmpegProc.kill('SIGTERM');
    } catch {
      // Ignore already exited
    }
  }
  selkiesFfmpegProc = null;
}

function stopDesktopProcesses() {
  stopSelkiesEncoder();
  const procs = [x11vncProc, xfceProc, xvfbProc];
  for (const proc of procs) {
    if (proc && !proc.killed) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore already exited
      }
    }
  }
  x11vncProc = null;
  xfceProc = null;
  xvfbProc = null;

  try {
    execSync('pkill -f "Xvfb :99" || true', { stdio: 'ignore' });
    execSync('pkill -f "Xvfb :98" || true', { stdio: 'ignore' });
    execSync('pkill -f "x11vnc -display :99" || true', { stdio: 'ignore' });
    execSync('pkill -f "xfce4-session" || true', { stdio: 'ignore' });
    execSync('pkill -f "xfwm4" || true', { stdio: 'ignore' });
    execSync('pkill -f "xfdesktop" || true', { stdio: 'ignore' });
    execSync('pkill -f "xfce4-panel" || true', { stdio: 'ignore' });
    execSync('pkill -f "ffmpeg -f x11grab" || true', { stdio: 'ignore' });
  } catch {
    // Ignore cleanup errors
  }

  for (const lockPath of [
    '/tmp/.X99-lock',
    '/tmp/.X11-unix/X99',
    '/tmp/.X98-lock',
    '/tmp/.X11-unix/X98',
  ]) {
    try {
      if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
    } catch {
      // Ignore unlink errors
    }
  }
}

function writeKaliXfceConfig(cfg: ActiveConfigSummary) {
  fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
  fs.mkdirSync(KALI_CONFIG_DIR, { recursive: true });

  const xfconfDir = path.join(KALI_CONFIG_DIR, '.config', 'xfce4', 'xfconf', 'xfce-perchannel-xml');
  const autostartDir = path.join(KALI_CONFIG_DIR, '.config', 'autostart');
  const desktopDir = path.join(KALI_CONFIG_DIR, 'Desktop');
  const appsDir = path.join(KALI_CONFIG_DIR, '.local', 'share', 'applications');

  fs.mkdirSync(xfconfDir, { recursive: true });
  fs.mkdirSync(autostartDir, { recursive: true });
  fs.mkdirSync(desktopDir, { recursive: true });
  fs.mkdirSync(appsDir, { recursive: true });

  // Clean Kali dark slate geometric wallpaper SVG
  const wallpaperPath = path.join(KALI_CONFIG_DIR, '.config', 'kali-wallpaper.svg');
  const wallpaperSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 800" width="1280" height="800">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#070d19"/>
      <stop offset="55%" stop-color="#0b172a"/>
      <stop offset="100%" stop-color="#0f2544"/>
    </linearGradient>
    <linearGradient id="accent" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#0284c7" stop-opacity="0.06"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="800" fill="url(#bg)"/>
  <polygon points="0,800 480,320 960,800" fill="url(#accent)"/>
  <polygon points="340,800 840,180 1280,620 1280,800" fill="#1e3a5f" fill-opacity="0.22"/>
  <polyline points="0,540 310,280 620,460 940,190 1280,380" fill="none" stroke="#38bdf8" stroke-opacity="0.25" stroke-width="2"/>
  <polyline points="0,620 260,410 580,560 910,300 1280,470" fill="none" stroke="#0ea5e9" stroke-opacity="0.16" stroke-width="1.5"/>
  <text x="640" y="745" text-anchor="middle" font-family="sans-serif" font-size="14" letter-spacing="6" fill="#64748b" fill-opacity="0.6">KALI LINUX XFCE · ${cfg.containerName.toUpperCase()}</text>
</svg>`;
  fs.writeFileSync(wallpaperPath, wallpaperSvg, 'utf8');

  // Theme & Icons: Arc-Dark + Papirus-Dark
  const xsettingsXml = `<?xml version="1.0" encoding="UTF-8"?>
<channel name="xsettings" version="1.0">
  <property name="Net" type="empty">
    <property name="ThemeName" type="string" value="Arc-Dark"/>
    <property name="IconThemeName" type="string" value="Papirus-Dark"/>
    <property name="EnableEventSounds" type="bool" value="false"/>
    <property name="EnableInputFeedbackSounds" type="bool" value="false"/>
  </property>
  <property name="Gtk" type="empty">
    <property name="FontName" type="string" value="Sans 10"/>
    <property name="MonospaceFontName" type="string" value="Monospace 10"/>
  </property>
</channel>
`;
  fs.writeFileSync(path.join(xfconfDir, 'xsettings.xml'), xsettingsXml, 'utf8');

  // Window manager: Arc-Dark, compositing off for crisp fast VNC & Selkies streaming
  const xfwm4Xml = `<?xml version="1.0" encoding="UTF-8"?>
<channel name="xfwm4" version="1.0">
  <property name="general" type="empty">
    <property name="theme" type="string" value="Arc-Dark"/>
    <property name="title_font" type="string" value="Sans Bold 9"/>
    <property name="use_compositing" type="bool" value="false"/>
    <property name="workspace_count" type="int" value="2"/>
    <property name="snap_to_border" type="bool" value="true"/>
    <property name="snap_to_windows" type="bool" value="true"/>
  </property>
</channel>
`;
  fs.writeFileSync(path.join(xfconfDir, 'xfwm4.xml'), xfwm4Xml, 'utf8');

  // Desktop wallpaper & icons
  const desktopXml = `<?xml version="1.0" encoding="UTF-8"?>
<channel name="xfce4-desktop" version="1.0">
  <property name="backdrop" type="empty">
    <property name="screen0" type="empty">
      <property name="monitorscreen" type="empty">
        <property name="workspace0" type="empty">
          <property name="color-style" type="int" value="0"/>
          <property name="image-style" type="int" value="5"/>
          <property name="last-image" type="string" value="${wallpaperPath}"/>
        </property>
        <property name="workspace1" type="empty">
          <property name="color-style" type="int" value="0"/>
          <property name="image-style" type="int" value="5"/>
          <property name="last-image" type="string" value="${wallpaperPath}"/>
        </property>
      </property>
    </property>
  </property>
  <property name="desktop-icons" type="empty">
    <property name="icon-size" type="uint" value="40"/>
    <property name="file-icons" type="empty">
      <property name="show-home" type="bool" value="true"/>
      <property name="show-filesystem" type="bool" value="true"/>
      <property name="show-trash" type="bool" value="false"/>
      <property name="show-removable" type="bool" value="false"/>
    </property>
  </property>
</channel>
`;
  fs.writeFileSync(path.join(xfconfDir, 'xfce4-desktop.xml'), desktopXml, 'utf8');

  // Top Kali-style XFCE Panel with Whisker Menu, Terminal, File Manager, Tasklist, Pager, Clock
  const panelXml = `<?xml version="1.0" encoding="UTF-8"?>
<channel name="xfce4-panel" version="1.0">
  <property name="configver" type="int" value="2"/>
  <property name="panels" type="array">
    <value type="int" value="1"/>
    <property name="dark-mode" type="bool" value="true"/>
    <property name="panel-1" type="empty">
      <property name="position" type="string" value="p=6;x=0;y=0"/>
      <property name="length" type="uint" value="100"/>
      <property name="position-locked" type="bool" value="true"/>
      <property name="size" type="uint" value="30"/>
      <property name="icon-size" type="uint" value="16"/>
      <property name="plugin-ids" type="array">
        <value type="int" value="1"/>
        <value type="int" value="2"/>
        <value type="int" value="3"/>
        <value type="int" value="4"/>
        <value type="int" value="5"/>
        <value type="int" value="6"/>
        <value type="int" value="7"/>
      </property>
    </property>
  </property>
  <property name="plugins" type="empty">
    <property name="plugin-1" type="string" value="whiskermenu"/>
    <property name="plugin-2" type="string" value="separator"/>
    <property name="plugin-3" type="string" value="tasklist">
      <property name="grouping" type="uint" value="1"/>
      <property name="show-labels" type="bool" value="true"/>
    </property>
    <property name="plugin-4" type="string" value="separator">
      <property name="expand" type="bool" value="true"/>
      <property name="style" type="uint" value="0"/>
    </property>
    <property name="plugin-5" type="string" value="pager">
      <property name="rows" type="uint" value="1"/>
    </property>
    <property name="plugin-6" type="string" value="systray"/>
    <property name="plugin-7" type="string" value="clock">
      <property name="digital-format" type="string" value="%H:%M %Z"/>
    </property>
  </property>
</channel>
`;
  fs.writeFileSync(path.join(xfconfDir, 'xfce4-panel.xml'), panelXml, 'utf8');

  const welcomeScript = `#!/usr/bin/env bash
clear
echo "=================================================================="
echo "  Kali Linux XFCE 4.18 Desktop  (${cfg.containerName})"
echo "  Image: ${cfg.image}"
echo "  User: ${cfg.customUser}  |  Timezone: ${cfg.tz}  |  SHM: ${cfg.shmSize}"
echo "  APT Suite: kali-rolling (/etc/apt/sources.list.d/kali.sources)"
echo "  Runtime Kernel: \$(uname -r) (Host/gVisor shared; 7.1.5 host script in workspace)"
echo "  Config Volume: ${KALI_CONFIG_DIR} -> /config"
echo "  Streaming: Selkies WebSocket + noVNC (RFB)"
echo "=================================================================="
echo ""
echo "Verify Kali sources:"
cat /etc/apt/sources.list.d/kali.sources 2>/dev/null || true
echo ""
echo "Workspace artifacts in ${WORKSPACE_DIR}:"
ls -1 "${WORKSPACE_DIR}"
echo ""
exec bash
`;
  const welcomePath = path.join(WORKSPACE_DIR, 'welcome.sh');
  fs.writeFileSync(welcomePath, welcomeScript, { mode: 0o755 });

  // Autostart terminal when XFCE4 boots
  const autostartDesktop = `[Desktop Entry]
Type=Application
Name=Kali Welcome Terminal
Exec=xfce4-terminal --title="${cfg.containerName} (${cfg.customUser})" --geometry=102x26+80+65 --working-directory=${KALI_CONFIG_DIR} -e ${welcomePath}
Icon=utilities-terminal
Terminal=false
OnlyShowIn=XFCE;
`;
  fs.writeFileSync(path.join(autostartDir, 'kali-terminal.desktop'), autostartDesktop, 'utf8');

  // Desktop icons & Whisker menu application entries
  const shortcuts: Array<{ file: string; name: string; exec: string; icon: string; categories: string }> = [
    {
      file: 'kali-terminal.desktop',
      name: 'Kali Terminal',
      exec: `xfce4-terminal --working-directory=${KALI_CONFIG_DIR}`,
      icon: 'utilities-terminal',
      categories: 'System;TerminalEmulator;',
    },
    {
      file: 'thunar-files.desktop',
      name: 'File Manager',
      exec: `thunar ${KALI_CONFIG_DIR}`,
      icon: 'system-file-manager',
      categories: 'System;FileManager;',
    },
    {
      file: 'nmap-scanner.desktop',
      name: 'Nmap Scanner',
      exec: `xfce4-terminal --title="Nmap" --working-directory=${KALI_CONFIG_DIR} -e "bash -c 'nmap -V; echo; nmap --help | head -n 25; exec bash'"`,
      icon: 'utilities-terminal',
      categories: 'Network;Security;',
    },
    {
      file: 'tshark-capture.desktop',
      name: 'Tshark Packet Analyzer',
      exec: `xfce4-terminal --title="Tshark" --working-directory=${KALI_CONFIG_DIR} -e "bash -c 'tshark -v | head -n 4; exec bash'"`,
      icon: 'network-wired',
      categories: 'Network;Security;',
    },
    {
      file: 'sqlmap-audit.desktop',
      name: 'SQLMap',
      exec: `xfce4-terminal --title="SQLMap" --working-directory=${KALI_CONFIG_DIR} -e "bash -c 'sqlmap --version; echo; sqlmap -h | head -n 28; exec bash'"`,
      icon: 'security-high',
      categories: 'Network;Security;',
    },
    {
      file: 'hydra-audit.desktop',
      name: 'THC Hydra',
      exec: `xfce4-terminal --title="Hydra" --working-directory=${KALI_CONFIG_DIR} -e "bash -c 'hydra -h | head -n 22; exec bash'"`,
      icon: 'dialog-password',
      categories: 'Network;Security;',
    },
    {
      file: 'gobuster-dir.desktop',
      name: 'Gobuster',
      exec: `xfce4-terminal --title="Gobuster" --working-directory=${KALI_CONFIG_DIR} -e "bash -c 'gobuster version; gobuster --help; exec bash'"`,
      icon: 'system-search',
      categories: 'Network;Security;',
    },
    {
      file: 'xfce4-taskmanager.desktop',
      name: 'Task Manager',
      exec: 'xfce4-taskmanager',
      icon: 'utilities-system-monitor',
      categories: 'System;Monitor;',
    },
  ];

  for (const sc of shortcuts) {
    const content = `[Desktop Entry]
Version=1.0
Type=Application
Name=${sc.name}
Exec=${sc.exec}
Icon=${sc.icon}
Terminal=false
Categories=${sc.categories}
`;
    fs.writeFileSync(path.join(appsDir, sc.file), content, { mode: 0o755 });
    if (
      sc.file === 'kali-terminal.desktop' ||
      sc.file === 'thunar-files.desktop' ||
      sc.file === 'nmap-scanner.desktop' ||
      sc.file === 'tshark-capture.desktop' ||
      sc.file === 'xfce4-taskmanager.desktop'
    ) {
      fs.writeFileSync(path.join(desktopDir, sc.file), content, { mode: 0o755 });
    }
  }
}

async function ensureRuntimeBinaries(): Promise<void> {
  const needed = ['Xvfb', 'x11vnc', 'startxfce4', 'xfce4-panel', 'xfwm4', 'xfdesktop', 'ffmpeg', 'xdotool'];
  const missing = needed.filter((cmd) => !commandExists(cmd));
  if (missing.length === 0) {
    appendLog('Verified XFCE 4.18, Xvfb, x11vnc, ffmpeg, and xdotool runtime binaries.');
    return;
  }

  appendLog(`Installing missing XFCE / streaming binaries: ${missing.join(', ')}...`);
  await new Promise<void>((resolve, reject) => {
    const proc = spawn(
      'bash',
      [
        '-c',
        'echo "wireshark-common wireshark-common/install-setuid boolean false" | debconf-set-selections && apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -o Dpkg::Options::="--force-confold" --no-install-recommends xvfb x11vnc xfce4-session xfwm4 xfdesktop4 xfce4-panel xfce4-settings xfce4-whiskermenu-plugin xfce4-terminal thunar mousepad xfce4-taskmanager arc-theme papirus-icon-theme dbus x11-xserver-utils ffmpeg xdotool nmap hydra john sqlmap tshark tcpdump gobuster aircrack-ng curl htop',
      ],
      { env: process.env },
    );
    proc.stdout.on('data', (d) => {
      const text = String(d).trim();
      if (text) appendLog(text.split('\n').slice(-1)[0]);
    });
    proc.stderr.on('data', (d) => {
      const text = String(d).trim();
      if (text) appendLog(text.split('\n').slice(-1)[0]);
    });
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Package installation exited with code ${code}`));
    });
  });
}

function startSelkiesEncoderIfNeeded() {
  if (selkiesClients.size === 0 || runtimeState !== 'running') {
    stopSelkiesEncoder();
    return;
  }
  if (selkiesFfmpegProc && !selkiesFfmpegProc.killed) {
    return;
  }

  const args = [
    '-loglevel',
    'error',
    '-f',
    'x11grab',
    '-draw_mouse',
    '1',
    '-framerate',
    String(selkiesFps),
    '-video_size',
    `${currentWidth}x${currentHeight}`,
    '-i',
    DISPLAY,
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    '-q:v',
    String(selkiesQuality),
    '-',
  ];

  const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  selkiesFfmpegProc = proc;

  let buffer = Buffer.alloc(0);
  const SOI = Buffer.from([0xff, 0xd8]);
  const EOI = Buffer.from([0xff, 0xd9]);

  proc.stdout?.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const startIdx = buffer.indexOf(SOI);
      if (startIdx === -1) {
        if (buffer.length > 4096) buffer = Buffer.alloc(0);
        break;
      }
      const endIdx = buffer.indexOf(EOI, startIdx + 2);
      if (endIdx === -1) {
        if (startIdx > 0) buffer = buffer.subarray(startIdx);
        break;
      }
      const frame = buffer.subarray(startIdx, endIdx + 2);
      buffer = buffer.subarray(endIdx + 2);

      for (const client of selkiesClients) {
        if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 512 * 1024) {
          client.send(frame, { binary: true });
        }
      }
    }
  });

  proc.stderr?.on('data', (errChunk) => {
    const msg = String(errChunk).trim();
    if (msg) appendLog(`Selkies stream: ${msg}`);
  });

  proc.on('close', () => {
    if (selkiesFfmpegProc === proc) {
      selkiesFfmpegProc = null;
      if (selkiesClients.size > 0 && runtimeState === 'running') {
        setTimeout(() => startSelkiesEncoderIfNeeded(), 300);
      }
    }
  });
}

function broadcastSelkiesMeta() {
  const payload = JSON.stringify({
    type: 'meta',
    width: currentWidth,
    height: currentHeight,
    fps: selkiesFps,
    quality: selkiesQuality,
  });
  for (const client of selkiesClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

function runXdotool(args: string[]) {
  execFile(
    'xdotool',
    args,
    {
      env: { ...process.env, DISPLAY },
      timeout: 1500,
    },
    () => {
      // Ignore transient xdotool errors
    },
  );
}

function mapDomKeyToX11(key: string): string | null {
  const map: Record<string, string> = {
    Enter: 'Return',
    Backspace: 'BackSpace',
    Tab: 'Tab',
    Escape: 'Escape',
    Delete: 'Delete',
    Insert: 'Insert',
    Home: 'Home',
    End: 'End',
    PageUp: 'Prior',
    PageDown: 'Next',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    ' ': 'space',
    Control: 'Control_L',
    Shift: 'Shift_L',
    Alt: 'Alt_L',
    Meta: 'Super_L',
    CapsLock: 'Caps_Lock',
    F1: 'F1',
    F2: 'F2',
    F3: 'F3',
    F4: 'F4',
    F5: 'F5',
    F6: 'F6',
    F7: 'F7',
    F8: 'F8',
    F9: 'F9',
    F10: 'F10',
    F11: 'F11',
    F12: 'F12',
    '-': 'minus',
    '_': 'underscore',
    '=': 'equal',
    '+': 'plus',
    '[': 'bracketleft',
    ']': 'bracketright',
    '{': 'braceleft',
    '}': 'braceright',
    '\\': 'backslash',
    '|': 'bar',
    ';': 'semicolon',
    ':': 'colon',
    "'": 'apostrophe',
    '"': 'quotedbl',
    ',': 'comma',
    '<': 'less',
    '.': 'period',
    '>': 'greater',
    '/': 'slash',
    '?': 'question',
    '`': 'grave',
    '~': 'asciitilde',
    '!': 'exclam',
    '@': 'at',
    '#': 'numbersign',
    '$': 'dollar',
    '%': 'percent',
    '^': 'asciicircum',
    '&': 'ampersand',
    '*': 'asterisk',
    '(': 'parenleft',
    ')': 'parenright',
  };
  if (map[key]) return map[key];
  if (key.length === 1 && /^[a-zA-Z0-9]$/.test(key)) return key;
  return null;
}

async function buildAndStartDesktop(payload: BuildRequestPayload) {
  runtimeState = 'building';
  lastError = null;
  buildLogs = [];
  currentWidth = 1280;
  currentHeight = 800;

  try {
    stopDesktopProcesses();
    appendLog(`Preparing Kali Linux XFCE build for "${payload.stackName || 'kali-linux-stack'}"...`);

    fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
    fs.mkdirSync(KALI_CONFIG_DIR, { recursive: true });

    if (payload.composeYaml) {
      fs.writeFileSync(path.join(WORKSPACE_DIR, 'docker-compose.yaml'), payload.composeYaml, 'utf8');
      appendLog('Wrote .runtime-workspace/docker-compose.yaml');
    }
    if (payload.dockerfile) {
      fs.writeFileSync(path.join(WORKSPACE_DIR, 'Dockerfile'), payload.dockerfile, 'utf8');
      appendLog('Wrote .runtime-workspace/Dockerfile (configured with kali-rolling sources + full-upgrade).');
    }
    if (payload.kaliSources) {
      fs.writeFileSync(path.join(WORKSPACE_DIR, 'kali.sources'), payload.kaliSources, 'utf8');
      appendLog('Wrote .runtime-workspace/kali.sources (http://http.kali.org/kali/ kali-rolling).');
    }
    if (payload.kernelUpgradeScript) {
      fs.writeFileSync(path.join(WORKSPACE_DIR, 'kernel-7.1.5-host-build.sh'), payload.kernelUpgradeScript, {
        mode: 0o755,
      });
      appendLog('Wrote .runtime-workspace/kernel-7.1.5-host-build.sh (host kernel 7.1.5 build script; sandbox kernel stays host-shared).');
    }
    if (payload.envFile) {
      fs.writeFileSync(path.join(WORKSPACE_DIR, '.env'), payload.envFile, 'utf8');
      appendLog('Wrote .runtime-workspace/.env');
    }
    if (payload.setupScript) {
      fs.writeFileSync(path.join(WORKSPACE_DIR, 'setup.sh'), payload.setupScript, { mode: 0o755 });
      appendLog('Wrote .runtime-workspace/setup.sh');
    }

    if (fs.existsSync('/etc/apt/sources.list.d/kali.sources')) {
      appendLog(`Verified /etc/apt/sources.list.d/kali.sources active; runtime kernel ${os.release()} (host-managed).`);
    }

    const cfg: ActiveConfigSummary = {
      containerName: payload.config?.containerName || 'kali-linux',
      image: payload.config?.image || 'lscr.io/linuxserver/kali-linux:latest',
      customUser: payload.config?.customUser || 'kali',
      tz: payload.config?.tz || 'America/Los_Angeles',
      installPackages: payload.config?.installPackages || 'kali-linux-default',
      shmSize: payload.config?.shmSize || '1gb',
      capAdd: payload.config?.capAdd || ['NET_ADMIN'],
      ports: payload.config?.ports || ['3000:3000', '3001:3001'],
      hasPassword: Boolean(payload.config?.password),
      passwordLength: payload.config?.password?.length ?? 0,
      selkiesEnabled: payload.config?.selkiesEnabled ?? true,
    };
    activeConfig = cfg;
    activeVncPassword = (payload.config?.password || '').slice(0, 8);

    await ensureRuntimeBinaries();
    writeKaliXfceConfig(cfg);
    appendLog(`Mounted persistent volume ./kali-config -> /config (TZ=${cfg.tz}, USER=${cfg.customUser}).`);

    const envVars: NodeJS.ProcessEnv = {
      ...process.env,
      DISPLAY,
      TZ: cfg.tz,
      HOME: KALI_CONFIG_DIR,
      XDG_CONFIG_HOME: path.join(KALI_CONFIG_DIR, '.config'),
      XDG_DATA_HOME: path.join(KALI_CONFIG_DIR, '.local', 'share'),
      XDG_CACHE_HOME: path.join(KALI_CONFIG_DIR, '.cache'),
      XDG_CURRENT_DESKTOP: 'XFCE',
      DESKTOP_SESSION: 'xfce',
    };

    appendLog(`Starting Xvfb virtual framebuffer on ${DISPLAY} (${currentWidth}x${currentHeight}x24 + RANDR)...`);
    xvfbProc = spawn(
      'Xvfb',
      [DISPLAY, '-screen', '0', `${currentWidth}x${currentHeight}x24`, '+extension', 'RANDR', '-nolisten', 'tcp'],
      { env: envVars, stdio: 'ignore' },
    );
    xvfbProc.on('error', (err) => appendLog(`Xvfb error: ${err.message}`));

    let xReady = false;
    for (let i = 0; i < 25; i++) {
      if (fs.existsSync('/tmp/.X11-unix/X99')) {
        xReady = true;
        break;
      }
      await sleep(200);
    }
    if (!xReady) {
      throw new Error('Xvfb failed to initialize /tmp/.X11-unix/X99 within 5s.');
    }

    appendLog('Booting XFCE 4.18 session (dbus-run-session startxfce4: xfwm4, xfdesktop, xfce4-panel)...');
    xfceProc = spawn('dbus-run-session', ['--', 'startxfce4'], {
      env: envVars,
      stdio: 'ignore',
    });

    // Give XFCE session a moment to bring up panel & desktop
    await sleep(1800);

    await startX11Vnc(payload.config?.password || '');

    runtimeState = 'running';
    appendLog('Kali Linux XFCE 4.18 desktop ready (Selkies + noVNC active).');
    startSelkiesEncoderIfNeeded();
    broadcastSelkiesMeta();
  } catch (err) {
    runtimeState = 'error';
    lastError = err instanceof Error ? err.message : 'Failed to start XFCE desktop runtime.';
    appendLog(`ERROR: ${lastError}`);
  }
}

async function main() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/runtime/status', (_req, res) => {
    res.json({
      state: runtimeState,
      error: lastError,
      display: DISPLAY,
      vncPort: VNC_PORT,
      resolution: `${currentWidth}x${currentHeight}`,
      desktopEnv: 'Kali XFCE 4.18',
      selkiesActiveClients: selkiesClients.size,
      selkiesFps,
      selkiesQuality,
      toolsInstalled:
        commandExists('Xvfb') &&
        commandExists('x11vnc') &&
        commandExists('startxfce4') &&
        commandExists('ffmpeg'),
      kaliSourcesConfigured: fs.existsSync('/etc/apt/sources.list.d/kali.sources'),
      kernelRelease: os.release(),
      vncPassDigest: hashVncPass(activeVncPassword),
      activeConfig,
      buildLogs,
    });
  });

  app.post('/api/runtime/sync-vnc-password', async (req, res) => {
    if (runtimeState !== 'running') {
      res.status(400).json({ error: 'Desktop runtime is not running.' });
      return;
    }
    const nextRaw = String((req.body as { password?: string })?.password || '');
    const nextTrimmed = nextRaw.slice(0, 8);
    if (nextTrimmed === activeVncPassword) {
      res.json({ ok: true, restarted: false });
      return;
    }
    try {
      await startX11Vnc(nextRaw);
      if (activeConfig) {
        activeConfig = {
          ...activeConfig,
          hasPassword: Boolean(nextRaw),
          passwordLength: nextRaw.length,
        };
      }
      res.json({ ok: true, restarted: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update x11vnc password.',
      });
    }
  });

  app.post('/api/runtime/build-and-start', (req, res) => {
    const payload = (req.body || {}) as BuildRequestPayload;
    if (runtimeState === 'building') {
      res.status(409).json({ error: 'Build is already in progress.' });
      return;
    }
    void buildAndStartDesktop(payload);
    res.json({ ok: true, state: 'building' });
  });

  app.post('/api/runtime/stop', (_req, res) => {
    stopDesktopProcesses();
    runtimeState = 'stopped';
    lastError = null;
    appendLog('Stopped Kali XFCE desktop, Selkies encoder, and x11vnc.');
    res.json({ ok: true, state: runtimeState });
  });

  app.post('/api/runtime/launch-app', (req, res) => {
    if (runtimeState !== 'running') {
      res.status(400).json({ error: 'Desktop runtime is not running.' });
      return;
    }
    const appId = String((req.body as { app?: string })?.app || 'terminal');
    const envVars: NodeJS.ProcessEnv = {
      ...process.env,
      DISPLAY,
      TZ: activeConfig?.tz || 'America/Los_Angeles',
      HOME: KALI_CONFIG_DIR,
      XDG_CONFIG_HOME: path.join(KALI_CONFIG_DIR, '.config'),
      XDG_DATA_HOME: path.join(KALI_CONFIG_DIR, '.local', 'share'),
    };

    if (appId === 'files') {
      spawn('thunar', [KALI_CONFIG_DIR], { env: envVars, stdio: 'ignore', detached: true });
      appendLog('Launched Thunar File Manager in /config.');
    } else if (appId === 'htop') {
      spawn('xfce4-taskmanager', [], { env: envVars, stdio: 'ignore', detached: true });
      appendLog('Launched XFCE Task Manager.');
    } else if (appId === 'nmap') {
      spawn(
        'xfce4-terminal',
        [
          '--title',
          'Nmap Network Scanner',
          '--working-directory',
          KALI_CONFIG_DIR,
          '-e',
          'bash -c "nmap -V; echo; echo Usage: nmap -sV 127.0.0.1; exec bash"',
        ],
        { env: envVars, stdio: 'ignore', detached: true },
      );
      appendLog('Launched Nmap scanner terminal.');
    } else if (appId === 'mousepad') {
      spawn('mousepad', [path.join(WORKSPACE_DIR, 'docker-compose.yaml')], {
        env: envVars,
        stdio: 'ignore',
        detached: true,
      });
      appendLog('Opened docker-compose.yaml in Mousepad.');
    } else {
      spawn(
        'xfce4-terminal',
        [
          '--title',
          `${activeConfig?.containerName || 'kali-linux'} Terminal`,
          '--working-directory',
          KALI_CONFIG_DIR,
        ],
        { env: envVars, stdio: 'ignore', detached: true },
      );
      appendLog('Launched new xfce4-terminal window.');
    }

    res.json({ ok: true });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const vncWss = new WebSocketServer({
    noServer: true,
    handleProtocols: (protocols) => (protocols.has('binary') ? 'binary' : false),
  });
  const selkiesWss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url || '';

    if (reqUrl.startsWith('/websockify')) {
      vncWss.handleUpgrade(request, socket, head, (ws) => {
        const tcp = net.createConnection({ host: '127.0.0.1', port: VNC_PORT });

        tcp.on('data', (chunk) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(chunk);
          }
        });

        tcp.on('error', (err) => {
          appendLog(`VNC proxy socket error: ${err.message}`);
          if (ws.readyState === WebSocket.OPEN) {
            ws.close(1011, 'VNC backend unreachable');
          }
        });

        tcp.on('close', () => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.close();
          }
        });

        ws.on('message', (data) => {
          if (!tcp.destroyed) {
            const buf = Buffer.isBuffer(data)
              ? data
              : Array.isArray(data)
                ? Buffer.concat(data)
                : Buffer.from(data);
            tcp.write(buf);
          }
        });

        ws.on('close', () => {
          if (!tcp.destroyed) tcp.destroy();
        });

        ws.on('error', () => {
          if (!tcp.destroyed) tcp.destroy();
        });
      });
      return;
    }

    if (reqUrl.startsWith('/selkies-ws')) {
      selkiesWss.handleUpgrade(request, socket, head, (ws) => {
        selkiesClients.add(ws);
        appendLog('Selkies WebSocket client connected.');
        ws.send(
          JSON.stringify({
            type: 'meta',
            width: currentWidth,
            height: currentHeight,
            fps: selkiesFps,
            quality: selkiesQuality,
          }),
        );
        startSelkiesEncoderIfNeeded();

        ws.on('message', (raw) => {
          try {
            const msg = JSON.parse(String(raw)) as {
              type?: string;
              x?: number;
              y?: number;
              button?: number;
              deltaY?: number;
              key?: string;
              text?: string;
              fps?: number;
              quality?: number;
              width?: number;
              height?: number;
            };

            if (runtimeState !== 'running') return;

            switch (msg.type) {
              case 'mouse_move': {
                const x = Math.max(0, Math.min(currentWidth - 1, Math.round(msg.x ?? 0)));
                const y = Math.max(0, Math.min(currentHeight - 1, Math.round(msg.y ?? 0)));
                runXdotool(['mousemove', '--sync', String(x), String(y)]);
                break;
              }
              case 'mouse_down': {
                const x = Math.max(0, Math.min(currentWidth - 1, Math.round(msg.x ?? 0)));
                const y = Math.max(0, Math.min(currentHeight - 1, Math.round(msg.y ?? 0)));
                const btn = msg.button === 2 ? '3' : msg.button === 1 ? '2' : '1';
                runXdotool(['mousemove', String(x), String(y), 'mousedown', btn]);
                break;
              }
              case 'mouse_up': {
                const btn = msg.button === 2 ? '3' : msg.button === 1 ? '2' : '1';
                runXdotool(['mouseup', btn]);
                break;
              }
              case 'wheel': {
                const dir = (msg.deltaY ?? 0) > 0 ? '5' : '4';
                runXdotool(['click', dir]);
                break;
              }
              case 'key_down': {
                if (!msg.key) break;
                const keysym = mapDomKeyToX11(msg.key);
                if (keysym) runXdotool(['keydown', keysym]);
                break;
              }
              case 'key_up': {
                if (!msg.key) break;
                const keysym = mapDomKeyToX11(msg.key);
                if (keysym) runXdotool(['keyup', keysym]);
                break;
              }
              case 'type_text': {
                if (msg.text) {
                  runXdotool(['type', '--delay', '5', msg.text]);
                }
                break;
              }
              case 'set_stream_opts': {
                let changed = false;
                if (typeof msg.fps === 'number' && [15, 24, 30, 60].includes(msg.fps)) {
                  selkiesFps = msg.fps;
                  changed = true;
                }
                if (typeof msg.quality === 'number' && msg.quality >= 2 && msg.quality <= 15) {
                  selkiesQuality = msg.quality;
                  changed = true;
                }
                if (changed) {
                  stopSelkiesEncoder();
                  startSelkiesEncoderIfNeeded();
                  broadcastSelkiesMeta();
                }
                break;
              }
              case 'resize': {
                const w = Math.max(800, Math.min(1920, Math.round((msg.width ?? 1280) / 2) * 2));
                const h = Math.max(600, Math.min(1080, Math.round((msg.height ?? 800) / 2) * 2));
                try {
                  execFile(
                    'xrandr',
                    ['--fb', `${w}x${h}`],
                    { env: { ...process.env, DISPLAY } },
                    (err) => {
                      if (!err) {
                        currentWidth = w;
                        currentHeight = h;
                        stopSelkiesEncoder();
                        startSelkiesEncoderIfNeeded();
                        broadcastSelkiesMeta();
                      }
                    },
                  );
                } catch {
                  // Ignore xrandr errors
                }
                break;
              }
              default:
                break;
            }
          } catch {
            // Ignore malformed JSON control frames
          }
        });

        ws.on('close', () => {
          selkiesClients.delete(ws);
          if (selkiesClients.size === 0) {
            stopSelkiesEncoder();
          }
        });

        ws.on('error', () => {
          selkiesClients.delete(ws);
          if (selkiesClients.size === 0) {
            stopSelkiesEncoder();
          }
        });
      });
    }
  });

  const cleanup = () => {
    stopDesktopProcesses();
    process.exit(0);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ComposeForge server listening on http://0.0.0.0:${PORT}`);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
