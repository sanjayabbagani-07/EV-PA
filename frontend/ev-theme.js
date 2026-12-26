/* EV theme visuals: web background, interactive 3D holographic EV sphere, boot sequence, clock.
 * Visual & interaction layer only: reads real window.evVoiceState / window.evAssistantState / window.evTaskProgress, touches no stored data.
 * No fake progress or simulated audio activity. */
(() => { try {
  "use strict";
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches, TAU = Math.PI * 2;
  const EMBLEM = [[-24.5,-91.1,-30.9,-78.9,-33.9,-71.6,-35.2,-66.1,-36.1,-55.2,-36.1,-44.3,-35.5,-35.0,-35.0,-34.3,-32.7,-34.1,-28.2,-32.5,-22.0,-29.5,-11.8,-23.6,-11.4,-22.5,-12.3,-21.4,-20.5,-22.5,-29.8,-23.2,-49.3,-23.2,-50.2,-25.5,-51.1,-34.5,-50.9,-42.5,-50.0,-48.4,-50.0,-50.2,-50.7,-50.9,-49.5,-54.1,-49.5,-56.1,-54.3,-46.8,-56.1,-40.2,-57.0,-32.3,-56.6,-16.4,-55.9,-16.1,-52.5,-17.0,-43.4,-18.0,-28.9,-18.6,-12.3,-18.4,-11.4,-17.3,-11.4,-16.4,-12.3,-15.7,-27.0,-14.1,-45.0,-10.9,-64.8,-5.7,-70.0,-3.6,-68.2,3.9,-64.8,23.6,-61.8,36.4,-58.0,48.9,-54.1,57.5,-44.5,71.8,-42.3,74.3,-33.9,85.9,-33.6,85.7,-38.2,79.1,-38.4,78.2,-38.0,77.0,-38.2,76.8,-38.9,77.7,-39.5,76.8,-38.6,75.9,-43.6,65.0,-43.6,64.1,-44.5,62.7,-48.2,52.7,-51.4,39.8,-53.6,28.0,-55.9,12.5,-56.8,1.6,-55.0,0.2,-20.9,-11.6,-10.5,-14.1,-9.1,-13.0,-9.1,-12.3,-10.0,-11.4,-30.5,-2.3,-45.5,5.7,-47.7,7.5,-45.7,26.8,-42.7,42.7,-38.9,55.5,-34.8,65.0,-32.5,69.1,-37.0,55.2,-38.4,49.3,-38.2,48.6,-39.3,45.5,-39.5,43.0,-39.1,42.5,-38.6,43.0,-38.0,42.5,-38.0,39.5,-38.9,31.1,-39.8,9.5,-42.3,8.2,-30.0,0.7,-28.4,0.0,-27.3,0.2,-26.8,-0.7,-25.0,-0.5,-17.5,-5.7,-13.0,-8.2,-8.0,-10.2,-7.5,-9.1,-8.4,-8.2,-15.5,-3.4,-23.2,3.2,-23.6,14.3,-23.0,24.3,-21.8,27.3,-19.3,31.4,-14.1,37.5,-6.8,43.9,0.2,48.0,0.7,46.1,1.6,45.2,2.5,45.0,9.3,40.2,15.2,34.5,21.8,25.9,22.7,23.2,23.6,14.5,23.6,3.4,17.7,-2.0,7.5,-9.3,8.2,-10.2,9.1,-10.2,26.1,-0.2,39.8,9.1,38.9,30.0,37.0,47.7,33.9,61.6,31.6,68.6,28.9,75.0,28.4,77.3,31.8,71.6,37.0,57.7,37.7,56.8,37.7,55.5,38.9,54.1,38.9,53.0,40.2,50.7,43.0,42.0,45.7,27.5,47.7,7.5,43.6,4.8,33.2,-0.7,32.5,-0.7,28.9,-3.0,28.0,-3.0,23.4,-5.5,22.5,-5.5,20.7,-6.8,20.0,-6.6,18.2,-8.0,9.3,-11.8,8.9,-12.3,9.1,-13.2,10.0,-14.1,11.4,-14.1,23.9,-11.4,25.9,-10.0,29.3,-9.3,35.9,-6.6,39.5,-5.7,56.4,0.9,57.0,1.6,53.9,28.0,51.1,41.8,47.5,55.5,45.0,62.0,39.3,74.5,34.1,83.4,33.0,84.5,31.6,87.5,26.4,94.8,26.6,95.0,32.0,88.9,40.9,76.1,46.8,66.1,50.9,57.7,54.3,49.3,55.5,44.5,56.4,43.0,56.4,41.6,58.9,33.6,60.0,27.7,60.9,26.1,60.9,24.8,61.6,23.9,62.5,25.7,62.7,23.2,63.6,22.0,64.3,22.7,64.8,22.0,64.5,20.7,65.7,17.5,65.7,15.2,66.8,11.4,68.6,0.5,69.3,-1.1,69.1,-2.0,70.0,-3.6,63.0,-6.1,44.5,-10.9,29.8,-13.6,13.4,-15.5,10.7,-16.4,11.6,-18.6,15.9,-19.1,39.3,-18.4,50.5,-17.5,54.8,-16.6,56.6,-16.8,56.1,-17.7,56.6,-18.2,56.6,-21.4,56.1,-22.5,56.4,-24.5,55.7,-24.5,55.0,-25.2,55.0,-37.5,54.1,-43.6,51.4,-52.7,47.7,-59.5,47.5,-58.6,48.4,-56.4,50.0,-49.1,51.1,-38.6,50.9,-30.9,49.8,-23.6,49.3,-23.2,33.0,-23.2,24.8,-22.7,12.0,-20.9,10.9,-21.8,11.1,-22.3,10.7,-23.2,11.4,-24.1,16.8,-27.5,18.0,-27.7,19.8,-29.1,20.7,-29.1,22.3,-30.5,23.6,-30.5,26.8,-32.3,32.3,-34.1,35.2,-34.5,35.7,-36.1,36.4,-50.5,35.2,-64.8,34.3,-65.2,34.8,-65.7,34.5,-66.8,33.2,-67.3,33.0,-68.9,33.9,-70.2,33.4,-70.9,32.7,-70.2,32.3,-70.7,32.3,-72.5,31.6,-73.2,28.0,-84.5,25.0,-90.9,22.5,-95.0,22.3,-94.5,24.8,-88.2,24.8,-87.0,27.0,-79.8,29.3,-66.8,29.3,-51.6,27.7,-39.1,9.1,-25.5,7.7,-26.6,7.3,-28.0,10.5,-31.1,12.0,-33.4,9.5,-36.4,5.5,-40.0,4.8,-39.8,6.6,-36.6,7.0,-33.6,5.0,-31.1,3.6,-30.5,-3.4,-30.2,-5.7,-31.1,-7.3,-33.2,-7.0,-34.1,-8.2,-35.9,-4.5,-40.0,-5.2,-40.2,-7.0,-39.1,-12.0,-33.9,-12.0,-32.7,-7.7,-28.0,-8.0,-26.8,-8.9,-25.9,-10.7,-26.6,-27.0,-38.4,-28.0,-39.5,-29.5,-56.4,-29.5,-64.5,-28.4,-74.1,-28.9,-74.5,-29.3,-74.1,-29.3,-72.7,-29.8,-72.3,-30.5,-73.4],[-12.0,-3.0,-11.4,-2.5,-15.9,5.2,-15.7,10.2,-14.5,17.7,-13.0,21.1,-9.1,26.1,-5.7,29.3,-1.1,32.3,1.1,32.5,6.4,28.9,7.7,27.0,9.1,26.1,9.5,24.8,10.7,23.9,13.9,18.9,15.5,11.6,16.1,5.0,11.8,-2.5,12.3,-3.0,14.1,-1.6,19.5,4.1,19.1,18.0,18.4,22.5,13.0,30.7,8.0,35.5,0.7,40.9,-0.2,40.9,-2.7,39.3,-10.2,33.2,-15.2,27.5,-18.2,22.0,-19.1,13.0,-19.3,4.5,-18.9,3.6]];
  const $ = s => document.querySelector(s);

  /* ---- background: subtle EV web + drifting particles ---- */
  document.body.insertAdjacentHTML("afterbegin", '<canvas id="ev-bg" aria-hidden="true"></canvas><div class="ev-vig" aria-hidden="true"></div><div class="ev-scan" aria-hidden="true"></div>');
  const bg = $("#ev-bg"), bx = bg.getContext("2d"), layer = document.createElement("canvas");
  let bw = 0, bh = 0, dots = [];
  function sizeBg() {
    const d = Math.min(devicePixelRatio || 1, 2);
    bw = innerWidth; bh = innerHeight;
    bg.width = layer.width = bw * d; bg.height = layer.height = bh * d;
    bx.setTransform(d, 0, 0, d, 0, 0);
    const lx = layer.getContext("2d"); lx.setTransform(d, 0, 0, d, 0, 0); lx.clearRect(0, 0, bw, bh);
    lx.strokeStyle = "rgba(180,196,240,.065)"; lx.lineWidth = 1;
    [[0, bh, 1], [bw, 0, -1]].forEach(([ox, oy, s]) => {
      const R = Math.max(bw, bh) * .95;
      for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI / 2; lx.beginPath(); lx.moveTo(ox, oy); lx.lineTo(ox + s * Math.cos(a) * R, oy - s * Math.sin(a) * R); lx.stroke(); }
      for (let r = 1; r <= 7; r++) { lx.beginPath(); for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI / 2, rr = r * R / 7 * (1 - .04 * Math.sin(i * 1.7 + r)); const px = ox + s * Math.cos(a) * rr, py = oy - s * Math.sin(a) * rr; i ? lx.lineTo(px, py) : lx.moveTo(px, py); } lx.stroke(); }
    });
    dots = Array.from({ length: RM ? 0 : Math.round(Math.min(42, bw * bh / 24000)) }, (_, idx) => ({
      x: Math.random() * bw, y: Math.random() * bh, v: .10 + Math.random() * .26, r: .6 + Math.random() * 1.2,
      blue: idx % 3 === 0
    }));
    drawBg();
  }
  function drawBg() {
    bx.clearRect(0, 0, bw, bh); bx.drawImage(layer, 0, 0, bw, bh);
    for (const d of dots) {
      d.y -= d.v; if (d.y < -4) { d.y = bh + 4; d.x = Math.random() * bw; }
      bx.fillStyle = d.blue ? "rgba(79,134,255,.42)" : "rgba(255,59,70,.42)";
      bx.beginPath(); bx.arc(d.x, d.y, d.r, 0, TAU); bx.fill();
    }
  }
  addEventListener("resize", sizeBg); sizeBg();

  /* ---- Interactive 3D Holographic EV Sphere ---- */
  const orb = $(".welcome-orb");
  let rc = null, label = null, hintEl = null;
  if (orb) {
    orb.textContent = "";
    orb.setAttribute("role", "button");
    orb.setAttribute("tabindex", "0");
    orb.setAttribute("aria-label", "EV core — tap to talk");
    rc = document.createElement("canvas");
    rc.width = rc.height = 480;
    rc.setAttribute("aria-hidden", "true");
    orb.appendChild(rc);
    label = document.createElement("p");
    label.className = "ev-state";
    label.setAttribute("aria-live", "polite");
    label.textContent = "STANDBY";
    orb.insertAdjacentElement("afterend", label);
    hintEl = document.createElement("span");
    hintEl.className = "ev-orb-hint";
    hintEl.textContent = "TAP TO TALK";
    label.insertAdjacentElement("afterend", hintEl);

    const activateOrb = () => {
      const st = evState();
      if (st === "speaking") {
        try { window.EVNative?.cancelSpeech?.(); } catch {}
        try { window.speechSynthesis?.cancel?.(); } catch {}
        $("#tts-stop-button")?.click();
        return;
      }
      if (st === "executing" || st === "approval") {
        const drawer = $("#ev-floating-task");
        if (drawer && !drawer.hidden) { drawer.open = !drawer.open; drawer.querySelector("summary")?.focus(); }
        return;
      }
      $("#mic-btn")?.click();
    };
    orb.addEventListener("click", activateOrb);
    orb.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activateOrb(); }
    });
  }

  const STATE_TXT = {
    standby: "STANDBY",
    listening: "LISTENING",
    understanding: "UNDERSTANDING",
    planning: "PLANNING",
    thinking: "PROCESSING",
    speaking: "SPEAKING",
    approval: "AWAITING APPROVAL",
    executing: "EXECUTING",
    success: "COMPLETE",
    failed: "FAILED",
    blocked: "BLOCKED",
    unverified: "UNVERIFIED",
    cancelled: "CANCELLED"
  };
  const STATE_HINT = {
    standby: "TAP TO TALK",
    listening: "TAP TO STOP",
    understanding: "INTERPRETING REQUEST…",
    planning: "BUILDING ACTION PLAN…",
    thinking: "WORKING…",
    speaking: "TAP TO INTERRUPT",
    approval: "REVIEW APPROVAL",
    executing: "TAP FOR PROGRESS",
    success: "READY",
    failed: "TAP TO RETRY",
    blocked: "ACTION BLOCKED",
    unverified: "CHECK RESULT",
    cancelled: "TAP TO TALK"
  };
  const STATE_COLORS = {
    standby:       { pri: [255, 59, 70],  sec: [79, 134, 255],  act: 0.28, spd: 0.35 },
    listening:     { pri: [56, 189, 248], sec: [255, 59, 70],   act: 0.88, spd: 0.95 },
    understanding: { pri: [56, 189, 248], sec: [79, 134, 255],  act: 0.70, spd: 1.15 },
    planning:      { pri: [79, 134, 255], sec: [245, 158, 11],  act: 0.78, spd: 1.40 },
    thinking:      { pri: [79, 134, 255], sec: [255, 59, 70],   act: 0.72, spd: 1.35 },
    speaking:      { pri: [255, 59, 70],  sec: [56, 189, 248],  act: 0.96, spd: 1.10 },
    approval:      { pri: [245, 158, 11], sec: [255, 59, 70],   act: 0.82, spd: 0.60 },
    executing:     { pri: [79, 134, 255], sec: [56, 189, 248],  act: 0.92, spd: 1.55 },
    success:       { pri: [34, 197, 94],  sec: [79, 134, 255],  act: 0.80, spd: 0.70 },
    failed:        { pri: [255, 59, 70],  sec: [201, 32, 44],   act: 0.78, spd: 0.25 },
    blocked:       { pri: [255, 59, 70],  sec: [245, 158, 11],  act: 0.66, spd: 0.20 },
    unverified:    { pri: [245, 158, 11], sec: [79, 134, 255],  act: 0.56, spd: 0.45 },
    cancelled:     { pri: [148, 163, 184], sec: [79, 134, 255], act: 0.30, spd: 0.18 }
  };

  let successUntil = 0;
  let lastAssistantState = window.evAssistantState || "idle";
  addEventListener("ev:assistant-state", (e) => {
    const next = e.detail;
    if (next === "idle" && (lastAssistantState === "executing" || lastAssistantState === "solving" || lastAssistantState === "planning" || lastAssistantState === "understanding")) {
      const taskStatus = ($("#ev-floating-task-status")?.textContent || "").toLowerCase();
      if (taskStatus === "succeeded" || taskStatus === "completed") successUntil = performance.now() + 1800;
    }
    if (next === "success" || next === "completed") successUntil = performance.now() + 1800;
    lastAssistantState = next;
  });

  function evState() {
    const v = window.evVoiceState || {};
    if (v.speaking || (window.speechSynthesis && speechSynthesis.speaking)) return "speaking";
    if (v.listening) return "listening";
    if (window.evAssistantState === "approval") return "approval";
    if (window.evAssistantState === "executing") return "executing";
    if (window.evAssistantState === "planning") return "planning";
    if (window.evAssistantState === "understanding") return "understanding";
    if (window.evAssistantState === "failed") return "failed";
    if (window.evAssistantState === "blocked") return "blocked";
    if (window.evAssistantState === "unverified") return "unverified";
    if (window.evAssistantState === "cancelled") return "cancelled";
    if (v.processing || window.evAssistantState === "solving") return "thinking";
    if (performance.now() < successUntil) return "success";
    return "standby";
  }

  // Fibonacci sphere particle shell (deterministic, depth-sorted)
  const SHELL_PTS = Array.from({ length: 42 }, (_, i) => {
    const y = 1 - (i / 41) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = 2.399963229728653 * i;
    return { x: Math.cos(theta) * radius, y, z: Math.sin(theta) * radius, size: 1.4 + (i % 3) * 0.7, blue: i % 2 === 0 };
  });

  // Smoothed visual parameters (lerped every frame for organic transitions)
  let smoothAct = 0.28, smoothAudio = 0, phase = 0, lastTs = 0;
  let curPri = [255, 59, 70], curSec = [79, 134, 255];
  const lerp = (a, b, k) => a + (b - a) * k;
  const rgba = (rgb, a) => `rgba(${rgb[0]|0},${rgb[1]|0},${rgb[2]|0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

  function project3D(px, py, pz, rx, ry, cx, cy, R) {
    const cosY = Math.cos(ry), sinY = Math.sin(ry);
    const x1 = px * cosY - pz * sinY;
    const z1 = px * sinY + pz * cosY;
    const cosX = Math.cos(rx), sinX = Math.sin(rx);
    const y2 = py * cosX - z1 * sinX;
    const z2 = py * sinX + z1 * cosX;
    const persp = 3.1 / (3.1 - z2 * 0.65);
    return { x: cx + x1 * R * persp, y: cy + y2 * R * persp, z: z2, s: persp };
  }

  function drawSphereRing(x, cx, cy, R, tiltX, tiltY, rotZ, color, alpha, width, arcStart, arcEnd) {
    const steps = 64;
    x.beginPath();
    let started = false;
    for (let i = 0; i <= steps; i++) {
      const a = arcStart + (arcEnd - arcStart) * (i / steps);
      const px = Math.cos(a), py = Math.sin(a) * Math.cos(tiltX), pz = Math.sin(a) * Math.sin(tiltX);
      const cz = Math.cos(rotZ), sz = Math.sin(rotZ);
      const rx = px * cz - py * sz, ry = px * sz + py * cz;
      const p = project3D(rx, ry, pz, 0.18, tiltY, cx, cy, R);
      if (!started) { x.moveTo(p.x, p.y); started = true; } else x.lineTo(p.x, p.y);
    }
    x.strokeStyle = rgba(color, alpha);
    x.lineWidth = width;
    x.stroke();
  }

  function readRealAudioLevel(st) {
    const v = window.evVoiceState || {};
    if (st !== "listening" && st !== "speaking") return 0;
    if (typeof v.rmsDb === "number" && Number.isFinite(v.rmsDb)) {
      return Math.max(0, Math.min(1, (v.rmsDb + 45) / 42));
    }
    return 0;
  }

  function drawReactor(t, dt, st) {
    const x = rc.getContext("2d"), W = rc.width, cx = W / 2, cy = W / 2, baseR = W * 0.34;
    const cfg = STATE_COLORS[st] || STATE_COLORS.standby;
    const k = Math.min(1, dt * 6);
    smoothAct = lerp(smoothAct, cfg.act, k);
    for (let i = 0; i < 3; i++) {
      curPri[i] = lerp(curPri[i], cfg.pri[i], k);
      curSec[i] = lerp(curSec[i], cfg.sec[i], k);
    }
    const rawAudio = readRealAudioLevel(st);
    smoothAudio = Math.max(rawAudio, smoothAudio * 0.88);
    phase += dt * cfg.spd;

    const breathe = Math.sin(t * (1.8 + smoothAct * 2.4)) * 0.5 + 0.5;
    const R = baseR * (1 + 0.025 * breathe * smoothAct + 0.075 * smoothAudio);

    x.clearRect(0, 0, W, W);

    // 1. Outer atmospheric radial glow
    const halo = x.createRadialGradient(cx, cy, R * 0.15, cx, cy, R * 1.48);
    halo.addColorStop(0, rgba(curPri, 0.24 + 0.20 * smoothAct * breathe + 0.18 * smoothAudio));
    halo.addColorStop(0.55, rgba(curSec, 0.11 + 0.08 * smoothAct));
    halo.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = halo;
    x.beginPath(); x.arc(cx, cy, R * 1.48, 0, TAU); x.fill();

    // 2. Dimensional shaded sphere body
    const bodyGrad = x.createRadialGradient(cx - R * 0.28, cy - R * 0.28, R * 0.08, cx, cy, R);
    bodyGrad.addColorStop(0, "rgba(26,34,64,0.88)");
    bodyGrad.addColorStop(0.55, "rgba(10,12,26,0.92)");
    bodyGrad.addColorStop(0.88, rgba(curSec, 0.20 + 0.14 * smoothAct));
    bodyGrad.addColorStop(1, rgba(curPri, 0.42 + 0.25 * smoothAudio));
    x.fillStyle = bodyGrad;
    x.beginPath(); x.arc(cx, cy, R, 0, TAU); x.fill();

    // 3. Back-hemisphere particles
    const backPts = [], frontPts = [];
    for (const pt of SHELL_PTS) {
      const p = project3D(pt.x, pt.y, pt.z, 0.35 + Math.sin(phase * 0.3) * 0.12, phase * 0.72, cx, cy, R * 0.96);
      (p.z < 0 ? backPts : frontPts).push({ p, pt });
    }
    for (const { p, pt } of backPts) {
      x.fillStyle = rgba(pt.blue ? curSec : curPri, 0.20 + 0.16 * smoothAct);
      x.beginPath(); x.arc(p.x, p.y, pt.size * p.s * 0.85, 0, TAU); x.fill();
    }

    // 4. 3D Latitude / Longitude spherical wireframe
    x.lineWidth = 1.05;
    for (let lat = -2; lat <= 2; lat++) {
      const phi = lat * 0.48;
      const lr = Math.cos(phi), ly = Math.sin(phi);
      x.beginPath();
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * TAU;
        const p = project3D(Math.cos(a) * lr, ly, Math.sin(a) * lr, 0.34, phase * 0.55, cx, cy, R * 0.98);
        i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y);
      }
      x.strokeStyle = rgba(lat === 0 ? curPri : curSec, lat === 0 ? 0.36 : 0.18 + 0.08 * smoothAct);
      x.stroke();
    }
    for (let lon = 0; lon < 4; lon++) {
      const ang = (lon / 4) * Math.PI + phase * 0.55;
      x.beginPath();
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * TAU;
        const p = project3D(Math.cos(a) * Math.cos(ang), Math.sin(a), Math.cos(a) * Math.sin(ang), 0.34, 0, cx, cy, R * 0.98);
        i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y);
      }
      x.strokeStyle = rgba(curSec, 0.15 + 0.08 * smoothAct);
      x.stroke();
    }

    // 5. Specular spherical glass rim
    x.strokeStyle = rgba(curSec, 0.55 + 0.25 * smoothAct);
    x.lineWidth = 1.8;
    x.beginPath(); x.arc(cx, cy, R, 0, TAU); x.stroke();

    // 6. Real audio/state energy wave ring (active only during real listening/speaking/executing/approval)
    if (st === "listening" || st === "speaking" || st === "executing" || st === "approval") {
      const waveAmp = (st === "listening" || st === "speaking")
        ? (3 + 18 * smoothAudio + (smoothAudio < 0.05 ? 2.5 * breathe : 0))
        : (2 + 4 * breathe);
      x.beginPath();
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * TAU;
        const ripple = Math.sin(a * 6 + t * 5.2) * waveAmp * 0.55 + Math.cos(a * 3 - t * 3.1) * waveAmp * 0.45;
        const rr = R * 1.12 + ripple;
        const wx = cx + Math.cos(a) * rr, wy = cy + Math.sin(a) * rr;
        i ? x.lineTo(wx, wy) : x.moveTo(wx, wy);
      }
      x.closePath();
      x.strokeStyle = rgba(st === "speaking" ? curPri : curSec, 0.36 + 0.38 * Math.max(smoothAudio, smoothAct * 0.4));
      x.lineWidth = 2.1;
      x.stroke();
    }

    // 7. Three counter-rotating 3D gyroscopic orbital rings
    drawSphereRing(x, cx, cy, R * 1.24, 1.12, phase * 0.7, phase * 0.45, curSec, 0.72, 2.6, 0, TAU);
    drawSphereRing(x, cx, cy, R * 1.32, 0.78, -phase * 0.55, 1.05 - phase * 0.38, curPri, 0.78, 3.0, 0, Math.PI * 1.35);
    drawSphereRing(x, cx, cy, R * 1.18, 1.38, phase * 0.4, -phase * 0.65, curSec, 0.46, 1.6, 0.4, Math.PI * 1.7);

    // 8. Outer precision HUD tick ring + real task progress arc (when executing)
    const tickR = R * 1.38;
    x.lineWidth = 1.6;
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * TAU + phase * 0.12;
      const major = i % 4 === 0;
      const r1 = tickR, r2 = tickR + (major ? 10 : 5);
      x.strokeStyle = rgba(major ? curPri : curSec, major ? 0.55 : 0.25);
      x.beginPath(); x.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); x.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); x.stroke();
    }
    const realPct = typeof window.evTaskProgress === "number" && Number.isFinite(window.evTaskProgress)
      ? Math.max(0, Math.min(1, window.evTaskProgress))
      : null;
    if (st === "executing" && realPct !== null) {
      x.strokeStyle = rgba(curSec, 0.95);
      x.lineWidth = 4;
      x.beginPath(); x.arc(cx, cy, tickR + 14, -Math.PI / 2, -Math.PI / 2 + TAU * realPct); x.stroke();
    } else if (st === "executing" || st === "thinking" || st === "planning" || st === "understanding") {
      x.strokeStyle = rgba(curPri, 0.85);
      x.lineWidth = 3.5;
      const start = t * 2.2 - Math.PI / 2;
      x.beginPath(); x.arc(cx, cy, tickR + 14, start, start + 1.15); x.stroke();
    }

    // 9. Central volumetric core + official EV spider emblem
    const core = x.createRadialGradient(cx, cy, 4, cx, cy, R * 0.62);
    core.addColorStop(0, rgba(curPri, 0.42 + 0.22 * breathe + 0.20 * smoothAudio));
    core.addColorStop(0.65, rgba(curSec, 0.12));
    core.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = core;
    x.beginPath(); x.arc(cx, cy, R * 0.62, 0, TAU); x.fill();

    const s = R * 0.62 / 100;
    x.save();
    x.shadowColor = rgba(curPri, 0.95);
    x.shadowBlur = 10 + 16 * smoothAct * (0.65 + 0.35 * breathe) + 12 * smoothAudio;
    x.fillStyle = st === "listening" ? "#dbeeff" : st === "approval" ? "#ffe3a3" : st === "success" ? "#bbf7d0" : "#ff3b46";
    x.beginPath();
    for (const f of EMBLEM) {
      for (let i = 0; i < f.length; i += 2) {
        const px = cx + f[i] * s, py = cy + f[i + 1] * s;
        i ? x.lineTo(px, py) : x.moveTo(px, py);
      }
      x.closePath();
    }
    x.fill("evenodd");
    x.restore();

    // 10. Front-hemisphere holographic particles
    for (const { p, pt } of frontPts) {
      x.fillStyle = rgba(pt.blue ? curSec : curPri, 0.48 + 0.35 * smoothAct);
      x.beginPath(); x.arc(p.x, p.y, pt.size * p.s, 0, TAU); x.fill();
    }
  }

  /* ---- loop (30 fps active, paused when hidden or off-screen, static on reduced motion) ---- */
  function frame(ts) {
    if (!RM) requestAnimationFrame(frame);
    if (document.hidden) { lastTs = ts; return; }
    if (!RM && ts - lastTs < 32) return;
    const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0.033;
    lastTs = ts;
    if (!RM) drawBg();
    if (rc && rc.offsetParent !== null) {
      const st = evState();
      drawReactor(ts / 1000, dt, st);
      if (document.body.dataset.state !== st) {
        document.body.dataset.state = st;
        if (label) label.textContent = STATE_TXT[st] || "STANDBY";
        if (hintEl) hintEl.textContent = STATE_HINT[st] || "TAP TO TALK";
        if (orb) orb.setAttribute("aria-label", `EV core — ${STATE_TXT[st] || "standby"}. ${STATE_HINT[st] || "Tap to talk"}.`);
      }
    }
  }
  if (rc) drawReactor(0, 0.033, "standby");
  if (!RM) requestAnimationFrame(frame);
  else {
    addEventListener("ev:assistant-state", () => frame(performance.now()));
    addEventListener("ev:voice-state", () => frame(performance.now()));
  }

  /* ---- header clock (XSS-safe text nodes) ---- */
  const clear = $("#clear-btn");
  if (clear) {
    const c = document.createElement("div"); c.className = "ev-clock"; c.setAttribute("aria-hidden", "true");
    const time = document.createTextNode("");
    const date = document.createElement("small");
    c.append(time, date);
    clear.parentNode.insertBefore(c, clear);
    const tick = () => {
      const d = new Date();
      time.nodeValue = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      date.textContent = d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
    };
    tick(); setInterval(tick, 20000);
  }

  /* ---- boot sequence (once per session, tap to skip) ---- */
  let booted = false; try { booted = !!sessionStorage.getItem("ev_booted"); } catch {}
  if (!booted && !RM) {
    const b = document.createElement("div"); b.id = "ev-boot"; b.setAttribute("role", "status");
    const box = document.createElement("div"); box.className = "ev-boot-box";
    const title = document.createElement("div"); title.className = "ev-boot-title"; title.textContent = "EV";
    const log = document.createElement("pre"); log.id = "ev-boot-log";
    const skip = document.createElement("small"); skip.textContent = "TAP TO SKIP";
    box.append(title, log, skip); b.appendChild(box);
    document.body.appendChild(b);
    const lines = ["EV CORE // INITIALIZING", "NEURAL INTERFACE .................. READY", "VOICE & HOLOGRAPHIC CORE .......... READY", "SAFETY & APPROVAL GATES ........... ACTIVE", "WELCOME BACK."];
    let i = 0;
    const done = () => { if (!b.isConnected) return; b.style.opacity = "0"; setTimeout(() => b.remove(), 480); try { sessionStorage.setItem("ev_booted", "1"); } catch {} };
    const step = () => { if (!b.isConnected) return; if (i < lines.length) { log.textContent += lines[i++] + "\n"; setTimeout(step, 280); } else setTimeout(done, 380); };
    b.addEventListener("click", done); step();
  }
} catch (e) { console.warn("EV theme:", e); } })();
