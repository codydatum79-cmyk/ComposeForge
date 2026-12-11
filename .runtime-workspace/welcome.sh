#!/usr/bin/env bash
clear
echo "=================================================================="
echo "  Kali Linux XFCE 4.18 Desktop  (kali-linux)"
echo "  Image: lscr.io/linuxserver/kali-linux:latest"
echo "  User: kali  |  Timezone: America/Los_Angeles  |  SHM: 1gb"
echo "  Config Volume: /app/applet/kali-config -> /config"
echo "  Metapackage: kali-linux-default"
echo "  Streaming: Selkies WebSocket + noVNC (RFB)"
echo "=================================================================="
echo ""
echo "Security & diagnostic tools ready in PATH:"
echo "  nmap, tshark, tcpdump, hydra, john, sqlmap, gobuster, aircrack-ng, scapy"
echo ""
echo "Workspace artifacts in /app/applet/.runtime-workspace:"
ls -1 "/app/applet/.runtime-workspace"
echo ""
exec bash
