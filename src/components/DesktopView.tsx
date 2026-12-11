import React, { useCallback, useEffect, useRef, useState } from 'react';
import RFB from '@novnc/novnc';
import {
  Activity,
  ClipboardPaste,
  FileText,
  FolderOpen,
  Maximize2,
  Monitor,
  Network,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  Terminal,
} from 'lucide-react';
import { BuildOptions, BundleFiles, ComposeStack } from '../types/compose';

interface DesktopViewProps {
  stack: ComposeStack;
  buildOptions: BuildOptions;
  bundleFiles: BundleFiles;
}

type RuntimeState = 'stopped' | 'building' | 'running' | 'error';
type StreamProtocol = 'selkies' | 'novnc';

interface RuntimeStatusResponse {
  state: RuntimeState;
  error: string | null;
  display: string;
  vncPort: number;
  resolution: string;
  desktopEnv?: string;
  selkiesActiveClients?: number;
  selkiesFps?: number;
  selkiesQuality?: number;
  toolsInstalled: boolean;
  kaliSourcesConfigured?: boolean;
  kernelRelease?: string;
  activeConfig: {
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
    selkiesEnabled?: boolean;
  } | null;
  buildLogs: string[];
}

export const DesktopView: React.FC<DesktopViewProps> = ({
  stack,
  buildOptions,
  bundleFiles,
}) => {
  const [status, setStatus] = useState<RuntimeStatusResponse>({
    state: 'stopped',
    error: null,
    display: ':99',
    vncPort: 5900,
    resolution: '1280x800',
    desktopEnv: 'Kali XFCE 4.18',
    toolsInstalled: true,
    activeConfig: null,
    buildLogs: [],
  });
  const [protocol, setProtocol] = useState<StreamProtocol>('selkies');
  const [vncState, setVncState] = useState<'disconnected' | 'connecting' | 'connected' | 'auth_required'>('disconnected');
  const [vncError, setVncError] = useState<string | null>(null);
  const [manualPassword, setManualPassword] = useState('');
  const [scaleViewport, setScaleViewport] = useState(true);
  const [reconnectTick, setReconnectTick] = useState(0);

  // Selkies WebSocket state
  const [selkiesState, setSelkiesState] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [selkiesMeta, setSelkiesMeta] = useState({ width: 1280, height: 800, fps: 24, quality: 5 });
  const [measuredFps, setMeasuredFps] = useState(0);
  const [clipboardText, setClipboardText] = useState('');
  const [showClipboardBox, setShowClipboardBox] = useState(false);

  const viewportWrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const rfbRef = useRef<RFB | null>(null);
  const rfbDisconnectedRef = useRef(true);
  const selkiesCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const selkiesWsRef = useRef<WebSocket | null>(null);
  const logsEndRef = useRef<HTMLDivElement | null>(null);
  const frameCounterRef = useRef(0);

  const safeDisconnectRfb = useCallback(() => {
    const rfb = rfbRef.current;
    rfbRef.current = null;
    if (rfb && !rfbDisconnectedRef.current) {
      rfbDisconnectedRef.current = true;
      try {
        rfb.disconnect();
      } catch {
        // Ignore if RFB already transitioned to disconnected
      }
    }
  }, []);

  const primarySvc = stack.services[0];
  const configuredUser = primarySvc?.environment.find((e) => e.key === 'CUSTOM_USER')?.value || 'kali';
  const configuredPassword = primarySvc?.environment.find((e) => e.key === 'PASSWORD')?.value || '';
  const configuredTz = primarySvc?.environment.find((e) => e.key === 'TZ')?.value || 'America/Los_Angeles';
  const configuredPackages =
    primarySvc?.environment.find((e) => e.key === 'INSTALL_PACKAGES')?.value ||
    buildOptions.prebakedTools.join(' ') ||
    'kali-linux-default';

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/runtime/status');
      if (!res.ok) return;
      const data = (await res.json()) as RuntimeStatusResponse;
      setStatus(data);
    } catch {
      // Ignore transient polling errors
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    const intervalMs = status.state === 'building' ? 800 : 4000;
    const timer = setInterval(() => {
      void fetchStatus();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [status.state, fetchStatus]);

  useEffect(() => {
    if (logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [status.buildLogs.length]);

  const handleBuildAndStart = async () => {
    setVncError(null);
    safeDisconnectRfb();
    if (selkiesWsRef.current) {
      selkiesWsRef.current.close();
      selkiesWsRef.current = null;
    }

    const ports = (primarySvc?.ports ?? []).map((p) =>
      p.hostIp ? `${p.hostIp}:${p.hostPort}:${p.containerPort}` : `${p.hostPort}:${p.containerPort}`,
    );

    const res = await fetch('/api/runtime/build-and-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        stackName: stack.stackName,
        composeYaml: bundleFiles.composeYaml,
        dockerfile: bundleFiles.dockerfile,
        kaliSources: bundleFiles.kaliSources,
        kernelUpgradeScript: bundleFiles.kernelUpgradeScript,
        envFile: bundleFiles.envFile,
        setupScript: bundleFiles.setupScript,
        config: {
          containerName: primarySvc?.containerName || primarySvc?.name || 'kali-linux',
          image: primarySvc?.image || 'lscr.io/linuxserver/kali-linux:latest',
          customUser: configuredUser,
          password: configuredPassword,
          tz: configuredTz,
          installPackages: configuredPackages,
          shmSize: primarySvc?.shmSize || '1gb',
          capAdd: primarySvc?.capAdd || ['NET_ADMIN'],
          ports,
          selkiesEnabled: buildOptions.enableSelkies,
        },
      }),
    });

    if (res.ok) {
      setStatus((prev) => ({ ...prev, state: 'building', error: null }));
      setReconnectTick((t) => t + 1);
    }
  };

  const handleStop = async () => {
    safeDisconnectRfb();
    if (selkiesWsRef.current) {
      selkiesWsRef.current.close();
      selkiesWsRef.current = null;
    }
    setVncState('disconnected');
    setSelkiesState('disconnected');
    await fetch('/api/runtime/stop', { method: 'POST' });
    void fetchStatus();
  };

  const handleLaunchApp = async (app: 'terminal' | 'files' | 'htop' | 'nmap' | 'mousepad') => {
    await fetch('/api/runtime/launch-app', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app }),
    });
  };

  const handleFullscreen = () => {
    if (!viewportWrapperRef.current) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void viewportWrapperRef.current.requestFullscreen();
    }
  };

  // Selkies WebSocket Connection & Frame Renderer
  useEffect(() => {
    if (status.state !== 'running' || protocol !== 'selkies') {
      if (selkiesWsRef.current) {
        selkiesWsRef.current.close();
        selkiesWsRef.current = null;
      }
      setSelkiesState('disconnected');
      setMeasuredFps(0);
      return;
    }

    setSelkiesState('connecting');
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/selkies-ws`);
    ws.binaryType = 'blob';
    selkiesWsRef.current = ws;

    let drawing = false;
    let cancelled = false;

    const fpsTimer = setInterval(() => {
      setMeasuredFps(frameCounterRef.current);
      frameCounterRef.current = 0;
    }, 1000);

    ws.onopen = () => {
      if (!cancelled) setSelkiesState('connected');
    };

    ws.onmessage = async (event) => {
      if (cancelled) return;
      if (typeof event.data === 'string') {
        try {
          const meta = JSON.parse(event.data) as {
            type?: string;
            width?: number;
            height?: number;
            fps?: number;
            quality?: number;
          };
          if (meta.type === 'meta') {
            setSelkiesMeta({
              width: meta.width ?? 1280,
              height: meta.height ?? 800,
              fps: meta.fps ?? 24,
              quality: meta.quality ?? 5,
            });
          }
        } catch {
          // Ignore malformed meta packet
        }
        return;
      }

      if (drawing || !selkiesCanvasRef.current) return;
      drawing = true;
      try {
        const bitmap = await createImageBitmap(event.data as Blob);
        const canvas = selkiesCanvasRef.current;
        if (canvas && !cancelled) {
          if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
          }
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(bitmap, 0, 0);
          frameCounterRef.current += 1;
        }
        bitmap.close();
      } catch {
        // Ignore dropped frame decode errors
      } finally {
        drawing = false;
      }
    };

    ws.onclose = () => {
      if (!cancelled) setSelkiesState('disconnected');
    };

    return () => {
      cancelled = true;
      clearInterval(fpsTimer);
      ws.close();
      if (selkiesWsRef.current === ws) {
        selkiesWsRef.current = null;
      }
    };
  }, [status.state, protocol, reconnectTick]);

  // noVNC RFB Connection
  useEffect(() => {
    if (status.state !== 'running' || protocol !== 'novnc' || !canvasHostRef.current) {
      safeDisconnectRfb();
      setVncState('disconnected');
      return;
    }

    let cancelled = false;
    let activeRfb: RFB | null = null;
    let cleanupListeners: (() => void) | null = null;

    const connectNoVnc = async () => {
      const hostEl = canvasHostRef.current;
      if (!hostEl) return;

      setVncState('connecting');
      setVncError(null);

      try {
        await fetch('/api/runtime/sync-vnc-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: configuredPassword }),
        });
      } catch {
        // Proceed with connection attempt even if sync check fails
      }

      if (cancelled || !canvasHostRef.current) return;
      hostEl.innerHTML = '';

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/websockify`;

      const rfb = new RFB(hostEl, wsUrl, {
        shared: true,
        credentials: configuredPassword ? { password: configuredPassword.slice(0, 8) } : undefined,
      });

      rfbDisconnectedRef.current = false;
      rfb.scaleViewport = scaleViewport;
      rfb.resizeSession = false;
      rfb.background = '#0f172a';
      rfb.focusOnClick = true;

      const onConnect = () => {
        if (cancelled) return;
        rfbDisconnectedRef.current = false;
        setVncState('connected');
        setVncError(null);
      };

      const onDisconnect = (e: CustomEvent<Record<string, unknown>>) => {
        rfbDisconnectedRef.current = true;
        if (cancelled) return;
        setVncState('disconnected');
        const clean = Boolean(e.detail?.clean);
        if (!clean) {
          setVncError('VNC stream disconnected. Click Reconnect to reattach.');
        }
      };

      const onCredentialsRequired = () => {
        if (!cancelled) setVncState('auth_required');
      };

      const onSecurityFailure = (e: CustomEvent<Record<string, unknown>>) => {
        rfbDisconnectedRef.current = true;
        if (cancelled) return;
        setVncState('disconnected');
        const reason = typeof e.detail?.reason === 'string' ? e.detail.reason : 'Authentication failed.';
        setVncError(`VNC security failure: ${reason}`);
      };

      rfb.addEventListener('connect', onConnect);
      rfb.addEventListener('disconnect', onDisconnect);
      rfb.addEventListener('credentialsrequired', onCredentialsRequired);
      rfb.addEventListener('securityfailure', onSecurityFailure);

      activeRfb = rfb;
      rfbRef.current = rfb;

      cleanupListeners = () => {
        rfb.removeEventListener('connect', onConnect);
        rfb.removeEventListener('disconnect', onDisconnect);
        rfb.removeEventListener('credentialsrequired', onCredentialsRequired);
        rfb.removeEventListener('securityfailure', onSecurityFailure);
      };
    };

    void connectNoVnc();

    return () => {
      cancelled = true;
      cleanupListeners?.();
      if (activeRfb && !rfbDisconnectedRef.current) {
        rfbDisconnectedRef.current = true;
        try {
          activeRfb.disconnect();
        } catch {
          // Ignore already disconnected instance
        }
      }
      if (rfbRef.current === activeRfb) {
        rfbRef.current = null;
      }
    };
  }, [status.state, protocol, reconnectTick, configuredPassword, safeDisconnectRfb]);

  useEffect(() => {
    if (rfbRef.current && !rfbDisconnectedRef.current) {
      rfbRef.current.scaleViewport = scaleViewport;
    }
  }, [scaleViewport]);

  const sendSelkiesMsg = (payload: Record<string, unknown>) => {
    const ws = selkiesWsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const mapPointerCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = selkiesCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: Math.round((e.clientX - rect.left) * scaleX),
      y: Math.round((e.clientY - rect.top) * scaleY),
    };
  };

  const handleSubmitPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (rfbRef.current && manualPassword) {
      rfbRef.current.sendCredentials({ password: manualPassword.slice(0, 8) });
      setManualPassword('');
    }
  };

  const handleSendClipboard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!clipboardText) return;
    if (protocol === 'selkies') {
      sendSelkiesMsg({ type: 'type_text', text: clipboardText });
    } else if (rfbRef.current) {
      rfbRef.current.clipboardPasteFrom(clipboardText);
    }
    setClipboardText('');
    setShowClipboardBox(false);
  };

  const activeConnectionLabel =
    protocol === 'selkies'
      ? selkiesState === 'connected'
        ? `Selkies Live (${measuredFps} fps)`
        : selkiesState === 'connecting'
          ? 'Selkies Connecting'
          : 'Selkies Idle'
      : vncState === 'connected'
        ? 'noVNC Connected'
        : vncState === 'connecting'
          ? 'noVNC Connecting'
          : vncState === 'auth_required'
            ? 'VNC Auth Required'
            : 'noVNC Idle';

  return (
    <div className="space-y-6">
      {/* Control Toolbar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500">
            <span
              className={`font-medium ${
                status.state === 'running'
                  ? 'text-emerald-700'
                  : status.state === 'building'
                    ? 'text-sky-700'
                    : status.state === 'error'
                      ? 'text-red-700'
                      : 'text-slate-600'
              }`}
            >
              Runtime: {status.state === 'running' ? 'Running' : status.state === 'building' ? 'Building' : status.state === 'error' ? 'Error' : 'Stopped'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-700">
              {status.desktopEnv || 'Kali XFCE 4.18'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {selkiesMeta.width}x{selkiesMeta.height}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{activeConnectionLabel}</span>
          </div>
          <p className="text-xs text-slate-500">
            Live Xvfb + XFCE 4.18 (Whisker Menu, Thunar, Arc-Dark, Kali tools) streamed via Selkies WebSocket (<code className="text-slate-700">/selkies-ws</code>) and noVNC (<code className="text-slate-700">/websockify</code>).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Transport Protocol Switcher */}
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg" role="group" aria-label="Streaming transport">
            <button
              type="button"
              onClick={() => setProtocol('selkies')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                protocol === 'selkies'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Selkies Stream
            </button>
            <button
              type="button"
              onClick={() => setProtocol('novnc')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                protocol === 'novnc'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              noVNC (RFB)
            </button>
          </div>

          {status.state === 'running' ? (
            <>
              <button
                type="button"
                onClick={() => void handleLaunchApp('terminal')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                <Terminal className="w-3.5 h-3.5" />
                Terminal
              </button>
              <button
                type="button"
                onClick={() => void handleLaunchApp('files')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Thunar
              </button>
              <button
                type="button"
                onClick={() => void handleLaunchApp('nmap')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                <Network className="w-3.5 h-3.5" />
                Nmap
              </button>
              <button
                type="button"
                onClick={() => void handleLaunchApp('htop')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                <Activity className="w-3.5 h-3.5" />
                Tasks
              </button>
              <button
                type="button"
                onClick={() => void handleLaunchApp('mousepad')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                Compose File
              </button>
              <button
                type="button"
                onClick={() => void handleBuildAndStart()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reboot XFCE
              </button>
              <button
                type="button"
                onClick={() => void handleStop()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={status.state === 'building'}
              onClick={() => void handleBuildAndStart()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:bg-slate-400 rounded-lg transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {status.state === 'building' ? 'Booting Kali XFCE...' : 'Build & Boot Kali XFCE'}
            </button>
          )}
        </div>
      </section>

      {/* Live Desktop Viewport */}
      <section
        ref={viewportWrapperRef}
        className="bg-slate-950 border border-slate-200 rounded-xl overflow-hidden flex flex-col"
      >
        {/* Viewport Header Strip */}
        <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
          <div className="flex items-center gap-2 font-mono">
            <Monitor className="w-3.5 h-3.5 text-sky-400" />
            <span>
              {protocol === 'selkies' ? 'Selkies WebSocket' : 'noVNC RFB'} · {configuredUser}@{primarySvc?.containerName || 'kali-linux'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            {protocol === 'selkies' && status.state === 'running' && (
              <>
                <label className="inline-flex items-center gap-1.5 text-slate-300">
                  <span>FPS</span>
                  <select
                    value={selkiesMeta.fps}
                    onChange={(e) =>
                      sendSelkiesMsg({ type: 'set_stream_opts', fps: Number(e.target.value) })
                    }
                    className="bg-slate-800 border border-slate-700 text-slate-100 rounded px-1.5 py-0.5 font-mono text-xs"
                  >
                    <option value={15}>15</option>
                    <option value={24}>24</option>
                    <option value={30}>30</option>
                    <option value={60}>60</option>
                  </select>
                </label>

                <label className="inline-flex items-center gap-1.5 text-slate-300">
                  <span>Quality</span>
                  <select
                    value={selkiesMeta.quality}
                    onChange={(e) =>
                      sendSelkiesMsg({ type: 'set_stream_opts', quality: Number(e.target.value) })
                    }
                    className="bg-slate-800 border border-slate-700 text-slate-100 rounded px-1.5 py-0.5 font-mono text-xs"
                  >
                    <option value={3}>Ultra</option>
                    <option value={5}>Balanced</option>
                    <option value={9}>Compact</option>
                  </select>
                </label>
              </>
            )}

            <button
              type="button"
              onClick={() => setShowClipboardBox((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white whitespace-nowrap"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              Send Text
            </button>

            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-300">
              <input
                type="checkbox"
                checked={scaleViewport}
                onChange={(e) => setScaleViewport(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-sky-500"
              />
              <span>Scale to fit</span>
            </label>

            {status.state === 'running' && (
              <>
                <button
                  type="button"
                  onClick={() => setReconnectTick((t) => t + 1)}
                  className="text-xs font-mono text-slate-300 hover:text-white underline underline-offset-2 whitespace-nowrap"
                >
                  Reconnect
                </button>
                <button
                  type="button"
                  onClick={handleFullscreen}
                  className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white whitespace-nowrap"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  Fullscreen
                </button>
              </>
            )}
          </div>
        </div>

        {/* Clipboard / Text Input Strip */}
        {showClipboardBox && status.state === 'running' && (
          <form
            onSubmit={handleSendClipboard}
            className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center gap-2"
          >
            <input
              type="text"
              value={clipboardText}
              onChange={(e) => setClipboardText(e.target.value)}
              placeholder="Type or paste command text to send into active desktop window..."
              className="flex-1 px-3 py-1.5 text-xs font-mono bg-slate-950 text-slate-100 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md whitespace-nowrap"
            >
              Send to Desktop
            </button>
          </form>
        )}

        {/* Canvas or Launch State */}
        <div className="relative w-full min-h-[580px] bg-slate-950 flex items-center justify-center">
          {status.state === 'running' ? (
            protocol === 'selkies' ? (
              <div className="w-full h-[640px] flex items-center justify-center overflow-auto bg-slate-950">
                <canvas
                  ref={selkiesCanvasRef}
                  tabIndex={0}
                  onContextMenu={(e) => e.preventDefault()}
                  onMouseMove={(e) => {
                    const { x, y } = mapPointerCoords(e);
                    sendSelkiesMsg({ type: 'mouse_move', x, y });
                  }}
                  onMouseDown={(e) => {
                    e.currentTarget.focus();
                    const { x, y } = mapPointerCoords(e);
                    sendSelkiesMsg({ type: 'mouse_down', x, y, button: e.button });
                  }}
                  onMouseUp={(e) => {
                    const { x, y } = mapPointerCoords(e);
                    sendSelkiesMsg({ type: 'mouse_up', x, y, button: e.button });
                  }}
                  onWheel={(e) => {
                    sendSelkiesMsg({ type: 'wheel', deltaY: e.deltaY });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'F11' || e.key === 'F5') return;
                    e.preventDefault();
                    sendSelkiesMsg({ type: 'key_down', key: e.key });
                  }}
                  onKeyUp={(e) => {
                    e.preventDefault();
                    sendSelkiesMsg({ type: 'key_up', key: e.key });
                  }}
                  className={`outline-none cursor-crosshair ${
                    scaleViewport ? 'max-w-full max-h-full object-contain' : ''
                  }`}
                />
              </div>
            ) : (
              <>
                <div
                  ref={canvasHostRef}
                  className="w-full h-[640px] flex items-center justify-center overflow-hidden"
                />

                {vncState === 'auth_required' && (
                  <div className="absolute inset-0 bg-slate-950/85 flex items-center justify-center p-4">
                    <form
                      onSubmit={handleSubmitPassword}
                      className="bg-white border border-slate-200 rounded-xl p-6 w-full max-w-sm space-y-4"
                    >
                      <h3 className="text-base font-semibold text-slate-900">VNC Authentication</h3>
                      <p className="text-xs text-slate-500">
                        Enter the VNC password configured in your Compose environment.
                      </p>
                      <input
                        type="password"
                        value={manualPassword}
                        onChange={(e) => setManualPassword(e.target.value)}
                        placeholder="Password"
                        autoFocus
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                      />
                      <button
                        type="submit"
                        className="w-full px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                      >
                        Unlock Desktop
                      </button>
                    </form>
                  </div>
                )}

                {vncError && (
                  <div className="absolute bottom-4 left-4 right-4 max-w-lg mx-auto bg-slate-900/95 border border-amber-500/40 text-amber-200 px-4 py-3 rounded-lg text-xs flex items-center justify-between gap-3">
                    <span>{vncError}</span>
                    <button
                      type="button"
                      onClick={() => setReconnectTick((t) => t + 1)}
                      className="px-2.5 py-1 bg-amber-600 text-white rounded font-medium whitespace-nowrap"
                    >
                      Reconnect
                    </button>
                  </div>
                )}
              </>
            )
          ) : (
            <div className="max-w-lg text-center px-6 py-12 space-y-4">
              {status.state === 'error' ? (
                <ShieldAlert className="w-10 h-10 text-red-400 mx-auto" />
              ) : (
                <Monitor className="w-10 h-10 text-sky-400 mx-auto" />
              )}
              <h3 className="text-lg font-semibold text-white">
                {status.state === 'building'
                  ? 'Booting Kali Linux XFCE 4.18 Desktop...'
                  : status.state === 'error'
                    ? 'Desktop Runtime Error'
                    : 'Ready to Boot Kali Linux XFCE Desktop'}
              </h3>
              <p className="text-sm text-slate-400 leading-relaxed">
                {status.state === 'error' && status.error
                  ? status.error
                  : 'Boots a live Xvfb + XFCE 4.18 desktop (Whisker Menu, Thunar, Arc-Dark, nmap, tshark, hydra, sqlmap, gobuster) with both Selkies WebSocket and noVNC streaming.'}
              </p>
              {status.state !== 'building' && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => void handleBuildAndStart()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors"
                  >
                    <Play className="w-4 h-4" />
                    Build &amp; Boot Kali XFCE
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Runtime Build Log & Session Details */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Runtime &amp; XFCE Boot Output</h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {status.buildLogs.length} lines
            </span>
          </div>
          <div className="bg-slate-950 text-slate-200 p-4 font-mono text-xs h-52 overflow-y-auto space-y-1">
            {status.buildLogs.length === 0 ? (
              <p className="text-slate-500">
                No runtime logs yet. Click &ldquo;Build &amp; Boot Kali XFCE&rdquo; to start the XFCE 4.18 desktop.
              </p>
            ) : (
              status.buildLogs.map((line, i) => (
                <div key={i} className="whitespace-pre-wrap break-words leading-5">
                  {line}
                </div>
              ))
            )}
            <div ref={logsEndRef} />
          </div>
        </div>

        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">Active Session Parameters</h2>
          <dl className="divide-y divide-slate-200 text-xs">
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-500">Desktop</dt>
              <dd className="font-mono text-slate-900">XFCE 4.18 (Arc-Dark)</dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-500">User</dt>
              <dd className="font-mono text-slate-900">{configuredUser}</dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-500">Timezone</dt>
              <dd className="font-mono text-slate-900">{configuredTz}</dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-500">APT Sources</dt>
              <dd className="font-mono text-slate-900">
                {status.kaliSourcesConfigured ? 'kali-rolling (DEB822)' : 'debian bookworm'}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-500">Runtime Kernel</dt>
              <dd className="font-mono text-slate-900">
                {status.kernelRelease || 'host-shared'} ({buildOptions.kernelTarget} target)
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-500">Execution Mode</dt>
              <dd className="font-mono text-slate-900">Native x86_64 (No QEMU)</dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-500">Selkies Endpoint</dt>
              <dd className="font-mono text-slate-900">/selkies-ws ({measuredFps} fps)</dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-slate-500">noVNC Endpoint</dt>
              <dd className="font-mono text-slate-900">/websockify → :5900</dd>
            </div>
          </dl>
        </div>
      </section>
    </div>
  );
};
