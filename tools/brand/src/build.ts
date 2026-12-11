// Gerador dos visuais do README: SVGs animados, sem dependências.
// Uso: npm run brand (na raiz). O Node 26 executa este TypeScript direto.
//
// Regras do kit visual do portfólio:
// - desenhar na largura em que o README é lido (~830 px no GitHub);
// - nenhum texto abaixo de 13 unidades (~10 px na tela);
// - animação só em CSS (o GitHub bloqueia scripts em SVG);
// - prefers-reduced-motion desliga o movimento, e o estado final é completo.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fontsDir = join(here, "..", "fonts");
const outDir = join(here, "..", "..", "..", "assets");

// ---------------------------------------------------------------------------
// Tokens de design: a única fonte de verdade de cores e medidas
// ---------------------------------------------------------------------------
const tokens = {
  bg: "#070B18",
  surface: "#0E1529",
  line: "#1E2A47",
  text: "#F1F5FF",
  muted: "#93A0BD",
  faint: "#5B6785",
  cyan: "#22D3EE",
  violet: "#8B5CF6",
  violetText: "#A78BFA",
  allow: "#34D399",
  stepUp: "#FBBF24",
  block: "#F87171",
} as const;

const monoAdvance = 0.602; // largura de um caractere do DejaVu Sans Mono, em "em"
const loop = 9; // duração do ciclo das animações, em segundos

type Decision = "allow" | "stepUp" | "block";

interface Event {
  title: string;
  detail: string;
  risk: number;
  decision: Decision;
}

interface Copy {
  eyebrow: string;
  tagline: [string, string];
  chips: string[];
  panelTitle: string;
  panelScale: string;
  decision: Record<Decision, string>;
  events: Event[];
  bannerDesc: string;
  flowEyebrow: string;
  flowTitle: string;
  flowDesc: string;
  request: { step: string; title: string; items: string[] };
  signals: { step: string; title: string; items: string[] };
  engine: { step: string; title: string; score: string };
  outcomes: Record<Decision, string>;
  analyst: { label: string; text: string; async: string };
}

// ---------------------------------------------------------------------------
// Textos por idioma
// ---------------------------------------------------------------------------
const copy: Record<"en" | "pt-BR", Copy> = {
  en: {
    eyebrow: "PROJECT 01 · ADAPTIVE AUTHENTICATION",
    tagline: [
      "Every sign-in gets a risk score and is",
      "allowed, challenged or blocked in real time.",
    ],
    chips: ["RISK SCORING", "ANOMALY ML", "STEP-UP MFA", "PASSKEYS"],
    panelTitle: "RISK DECISIONS",
    panelScale: "score 0–1",
    decision: { allow: "ALLOW", stepUp: "STEP-UP MFA", block: "BLOCK" },
    events: [
      {
        title: "Known device",
        detail: "Sao Paulo · 09:41",
        risk: 0.08,
        decision: "allow",
      },
      {
        title: "New device, 03:12",
        detail: "Lisbon · 1h later",
        risk: 0.61,
        decision: "stepUp",
      },
      {
        title: "412 tries a minute",
        detail: "37 IPs · leaked list",
        risk: 0.97,
        decision: "block",
      },
    ],
    bannerDesc:
      "Adaptive authentication with AI-driven threat detection. Each sign-in gets a risk score: low risk is allowed, medium risk requires a second factor, high risk is blocked.",
    flowEyebrow: "HOW IT WORKS",
    flowTitle: "Every sign-in is judged in milliseconds",
    flowDesc:
      "A sign-in attempt goes through context checks and a risk engine made of rules and a machine learning model. A low score creates the session, a medium score requires a passkey or TOTP, a high score blocks the attempt. An LLM analyst summarizes incidents asynchronously, outside the login path.",
    request: {
      step: "01 · REQUEST",
      title: "Sign-in attempt",
      items: [
        "email + password",
        "device fingerprint",
        "IP address",
        "timestamp",
      ],
    },
    signals: {
      step: "02 · SIGNALS",
      title: "Context checks",
      items: [
        "New device",
        "Impossible travel",
        "Failure velocity",
        "IP reputation",
      ],
    },
    engine: {
      step: "03 · RISK ENGINE",
      title: "Rules + ML model",
      score: "RISK SCORE",
    },
    outcomes: {
      allow: "Session created",
      stepUp: "Passkey or TOTP",
      block: "Refused + alert",
    },
    analyst: {
      label: "LLM ANALYST",
      text: "Incident summary",
      async: "async · off the login path",
    },
  },
  "pt-BR": {
    eyebrow: "PROJETO 01 · AUTENTICAÇÃO ADAPTATIVA",
    tagline: [
      "Cada login recebe uma nota de risco e é",
      "liberado, desafiado ou bloqueado na hora.",
    ],
    chips: ["NOTA DE RISCO", "ML ANOMALIA", "MFA STEP-UP", "PASSKEYS"],
    panelTitle: "DECISÕES DE RISCO",
    panelScale: "nota 0–1",
    decision: { allow: "LIBERADO", stepUp: "MFA STEP-UP", block: "BLOQUEADO" },
    events: [
      {
        title: "Aparelho conhecido",
        detail: "São Paulo · 09:41",
        risk: 0.08,
        decision: "allow",
      },
      {
        title: "Novo aparelho",
        detail: "Lisboa · 03:12",
        risk: 0.61,
        decision: "stepUp",
      },
      {
        title: "412 tentativas/min",
        detail: "37 IPs · lista vazada",
        risk: 0.97,
        decision: "block",
      },
    ],
    bannerDesc:
      "Autenticação adaptativa com detecção de ameaças por IA. Cada login recebe uma nota de risco: risco baixo é liberado, risco médio exige um segundo fator, risco alto é bloqueado.",
    flowEyebrow: "COMO FUNCIONA",
    flowTitle: "Cada login é julgado em milissegundos",
    flowDesc:
      "Uma tentativa de login passa por verificações de contexto e por um motor de risco feito de regras e de um modelo de machine learning. Nota baixa cria a sessão, nota média exige passkey ou TOTP, nota alta bloqueia a tentativa. Um analista com LLM resume os incidentes de forma assíncrona, fora do caminho do login.",
    request: {
      step: "01 · REQUISIÇÃO",
      title: "Login recebido",
      items: ["e-mail + senha", "fingerprint", "endereço IP", "data e hora"],
    },
    signals: {
      step: "02 · SINAIS",
      title: "Contexto",
      items: [
        "Aparelho novo",
        "Viagem impossível",
        "Ritmo de falhas",
        "Reputação do IP",
      ],
    },
    engine: {
      step: "03 · MOTOR DE RISCO",
      title: "Regras + modelo ML",
      score: "NOTA DE RISCO",
    },
    outcomes: {
      allow: "Sessão criada",
      stepUp: "Passkey ou TOTP",
      block: "Recusado + alerta",
    },
    analyst: {
      label: "ANALISTA LLM",
      text: "Resumo do incidente",
      async: "assíncrono · fora do login",
    },
  },
};

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const esc = (s: string): string =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const monoWidth = (text: string, size: number): number =>
  text.length * size * monoAdvance;

const font = (family: string, file: string, weight: number): string => {
  const data = readFileSync(join(fontsDir, file)).toString("base64");
  return `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/woff;base64,${data}) format("woff");}`;
};

const fontFaces = [
  font("Brand Display", "inter-display-bold.woff", 700),
  font("Brand Sans", "inter-medium.woff", 500),
  font("Brand Sans", "inter-semibold.woff", 600),
  font("Brand Mono", "dejavu-sans-mono.woff", 400),
].join("");

const baseCss = `
${fontFaces}
.display{font-family:"Brand Display",system-ui,sans-serif;font-weight:700}
.sans{font-family:"Brand Sans",system-ui,sans-serif;font-weight:500}
.semi{font-family:"Brand Sans",system-ui,sans-serif;font-weight:600}
.mono{font-family:"Brand Mono",ui-monospace,monospace}
@media (prefers-reduced-motion: reduce){*{animation:none!important}}
`;

// O pre-commit remove espaços no fim das linhas e exige uma quebra final.
// O gerador já entrega assim, para o arquivo gerado ser idêntico ao commitado.
const tidy = (svg: string): string =>
  `${svg
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line, i, all) => line !== "" || all[i - 1] !== "")
    .join("\n")
    .trim()}\n`;

const chip = (
  x: number,
  y: number,
  label: string,
  color: string,
): { svg: string; width: number } => {
  const size = 13;
  const width = Math.round(monoWidth(label, size) + 26);
  const svg = `
    <g transform="translate(${x} ${y})">
      <rect width="${width}" height="32" rx="16" fill="${color}" fill-opacity="0.08" stroke="${color}" stroke-opacity="0.4"/>
      <text x="${width / 2}" y="21" text-anchor="middle" class="mono" font-size="${size}" fill="${color}">${esc(label)}</text>
    </g>`;
  return { svg, width };
};

const pill = (
  right: number,
  y: number,
  label: string,
  color: string,
): string => {
  const size = 13;
  const width = Math.round(monoWidth(label, size) + 22);
  return `
    <g transform="translate(${right - width} ${y})">
      <rect width="${width}" height="28" rx="14" fill="${color}" fill-opacity="0.14" stroke="${color}" stroke-opacity="0.6"/>
      <text x="${width / 2}" y="19" text-anchor="middle" class="mono" font-size="${size}" fill="${color}">${esc(label)}</text>
    </g>`;
};

const shield = (cx: number, cy: number, scale: number): string => `
  <g transform="translate(${cx} ${cy}) scale(${scale})">
    <path d="M0 -46 L38 -32 V2 C38 26 21 41 0 50 C-21 41 -38 26 -38 2 V-32 Z"
      fill="${tokens.surface}" stroke="url(#accent)" stroke-width="3.2" stroke-linejoin="round"/>
    <path d="M0 -30 L24 -21 V1 C24 16 13 26 0 32 C-13 26 -24 16 -24 1 V-21 Z"
      fill="url(#accent)" fill-opacity="0.12"/>
    <circle cy="-4" r="8" fill="none" stroke="${tokens.text}" stroke-width="3"/>
    <path d="M0 4 V16" stroke="${tokens.text}" stroke-width="3" stroke-linecap="round"/>
  </g>`;

const defs = `
  <linearGradient id="accent" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${tokens.cyan}"/>
    <stop offset="1" stop-color="${tokens.violet}"/>
  </linearGradient>
  <linearGradient id="accentH" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="${tokens.cyan}"/>
    <stop offset="1" stop-color="${tokens.violet}"/>
  </linearGradient>
  <radialGradient id="glowCyan" cx="0.5" cy="0.5" r="0.5">
    <stop offset="0" stop-color="${tokens.cyan}" stop-opacity="0.28"/>
    <stop offset="1" stop-color="${tokens.cyan}" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="glowViolet" cx="0.5" cy="0.5" r="0.5">
    <stop offset="0" stop-color="${tokens.violet}" stop-opacity="0.26"/>
    <stop offset="1" stop-color="${tokens.violet}" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="sweep" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="${tokens.cyan}" stop-opacity="0"/>
    <stop offset="1" stop-color="${tokens.cyan}" stop-opacity="0.45"/>
  </linearGradient>
  <linearGradient id="riskScale" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="${tokens.allow}"/>
    <stop offset="0.5" stop-color="${tokens.stepUp}"/>
    <stop offset="1" stop-color="${tokens.block}"/>
  </linearGradient>
  <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
    <path d="M32 0 H0 V32" fill="none" stroke="#FFFFFF" stroke-opacity="0.045"/>
  </pattern>
  <radialGradient id="gridFade" cx="0.35" cy="0.4" r="0.75">
    <stop offset="0" stop-color="#FFFFFF"/>
    <stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
  </radialGradient>
  <mask id="gridMask"><rect width="100%" height="100%" fill="url(#gridFade)"/></mask>`;

const backdrop = (w: number, h: number, glows: string): string => `
  <rect width="${w}" height="${h}" rx="24" fill="${tokens.bg}"/>
  <g clip-path="url(#frame)">
    ${glows}
    <rect width="${w}" height="${h}" fill="url(#grid)" mask="url(#gridMask)"/>
  </g>
  <rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="23.5" fill="none" stroke="#FFFFFF" stroke-opacity="0.08"/>`;

const svgOpen = (w: number, h: number, title: string, desc: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="t d">
  <title id="t">${esc(title)}</title>
  <desc id="d">${esc(desc)}</desc>`;

// ---------------------------------------------------------------------------
// Banner (1120 x 420)
// ---------------------------------------------------------------------------
function banner(c: Copy): string {
  const w = 1120;
  const h = 420;
  const ex = 122; // centro do emblema
  const ey = 210;
  const r1 = 86;
  const r2 = 60;

  let cx = 250;
  const chipSvg = c.chips
    .map((label, i) => {
      const color = i % 2 === 0 ? tokens.cyan : tokens.violetText;
      const item = chip(cx, 300, label, color);
      cx += item.width + 8;
      return item.svg;
    })
    .join("");

  // Painel de decisões
  const px = 742;
  const py = 46;
  const pw = 350;
  const ph = 328;
  const rows = c.events
    .map((e, i) => {
      const y = py + 66 + i * 86;
      const x0 = px + 14;
      const cw = pw - 28;
      const tx = x0 + 38;
      const trackW = cw - 52;
      const color = tokens[e.decision];
      return `
      <g class="r${i}">
        <rect x="${x0}" y="${y}" width="${cw}" height="76" rx="14" fill="#FFFFFF" fill-opacity="0.03" stroke="#FFFFFF" stroke-opacity="0.07"/>
        <circle cx="${x0 + 20}" cy="${y + 25}" r="6" fill="${color}"/>
        <text x="${tx}" y="${y + 31}" class="semi" font-size="16.5" fill="${tokens.text}">${esc(e.title)}</text>
        <text x="${tx}" y="${y + 53}" class="mono" font-size="13" fill="${tokens.muted}">${esc(e.detail)}</text>
        ${pill(x0 + cw - 14, y + 12, c.decision[e.decision], color)}
        <text x="${x0 + cw - 14}" y="${y + 54}" text-anchor="end" class="mono" font-size="13" fill="${color}">${e.risk.toFixed(2)}</text>
        <rect x="${tx}" y="${y + 63}" width="${trackW}" height="4" rx="2" fill="#FFFFFF" fill-opacity="0.08"/>
        <rect class="b${i}" x="${tx}" y="${y + 63}" width="${Math.max(6, trackW * e.risk)}" height="4" rx="2" fill="${color}"/>
      </g>`;
    })
    .join("");

  const rowCss = c.events
    .map((_, i) => {
      const start = 6 + i * 9;
      return `
  @keyframes rowIn${i}{0%,${start}%{opacity:0;transform:translateX(14px)}${start + 7}%,88%{opacity:1;transform:none}96%,100%{opacity:0;transform:none}}
  @keyframes barIn${i}{0%,${start + 4}%{transform:scaleX(0)}${start + 16}%,100%{transform:scaleX(1)}}
  .r${i}{animation:rowIn${i} ${loop}s cubic-bezier(.2,.7,.2,1) infinite}
  .b${i}{transform-box:fill-box;transform-origin:left center;animation:barIn${i} ${loop}s cubic-bezier(.3,.8,.2,1) infinite}`;
    })
    .join("");

  const css = `${baseCss}
  .sweep{transform-box:view-box;transform-origin:${ex}px ${ey}px;animation:spin 4s linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
  .pulse{transform-box:fill-box;transform-origin:center;animation:pulse 3s ease-out infinite}
  .pulse2{animation-delay:1.5s}
  @keyframes pulse{0%{transform:scale(.7);opacity:.7}100%{transform:scale(1.35);opacity:0}}
  .live{animation:blink 1.6s ease-in-out infinite}
  @keyframes blink{50%{opacity:.25}}
  .scan{animation:scan 6s ease-in-out infinite}
  @keyframes scan{0%{transform:translateX(-400px)}100%{transform:translateX(1300px)}}
  ${rowCss}`;

  return tidy(`${svgOpen(w, h, "sentinel-auth", c.bannerDesc)}
  <style>${css}</style>
  <defs>${defs}
    <clipPath id="frame"><rect width="${w}" height="${h}" rx="24"/></clipPath>
    <clipPath id="radar"><circle cx="${ex}" cy="${ey}" r="${r1}"/></clipPath>
    <linearGradient id="scanGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="${tokens.cyan}" stop-opacity="0"/>
      <stop offset="0.5" stop-color="${tokens.cyan}" stop-opacity="0.045"/>
      <stop offset="1" stop-color="${tokens.cyan}" stop-opacity="0"/>
    </linearGradient>
  </defs>
  ${backdrop(
    w,
    h,
    `
    <circle cx="140" cy="110" r="340" fill="url(#glowCyan)"/>
    <circle cx="1000" cy="400" r="380" fill="url(#glowViolet)"/>
    <rect class="scan" x="0" y="0" width="240" height="${h}" fill="url(#scanGrad)"/>`,
  )}
  <g clip-path="url(#frame)">
    <circle cx="${ex}" cy="${ey}" r="${r1}" fill="none" stroke="${tokens.line}"/>
    <circle cx="${ex}" cy="${ey}" r="${r2}" fill="none" stroke="${tokens.line}"/>
    <path d="M${ex - r1} ${ey} H${ex + r1} M${ex} ${ey - r1} V${ey + r1}" stroke="${tokens.line}" stroke-dasharray="2 6"/>
    <g clip-path="url(#radar)">
      <path class="sweep" d="M${ex} ${ey} L${ex + r1} ${ey} A${r1} ${r1} 0 0 0 ${ex + r1 * 0.71} ${ey - r1 * 0.71} Z" fill="url(#sweep)"/>
    </g>
    <circle class="pulse" cx="${ex}" cy="${ey}" r="64" fill="none" stroke="${tokens.cyan}" stroke-opacity="0.6"/>
    <circle class="pulse pulse2" cx="${ex}" cy="${ey}" r="64" fill="none" stroke="${tokens.violet}" stroke-opacity="0.6"/>
    ${shield(ex, ey, 0.95)}
  </g>
  <text x="250" y="124" class="mono" font-size="14" fill="${tokens.cyan}" letter-spacing="2">${esc(c.eyebrow)}</text>
  <text x="247" y="196" class="display" font-size="66" fill="${tokens.text}" letter-spacing="-1.6">sentinel<tspan fill="url(#accentH)">-auth</tspan></text>
  <text x="250" y="242" class="sans" font-size="22" fill="${tokens.muted}">${esc(c.tagline[0])}</text>
  <text x="250" y="272" class="sans" font-size="22" fill="${tokens.muted}">${esc(c.tagline[1])}</text>
  ${chipSvg}
  <rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="18" fill="${tokens.surface}" fill-opacity="0.78" stroke="#FFFFFF" stroke-opacity="0.1"/>
  <circle class="live" cx="${px + 26}" cy="${py + 31}" r="5" fill="${tokens.allow}"/>
  <text x="${px + 42}" y="${py + 36}" class="mono" font-size="14" fill="${tokens.text}" letter-spacing="1.4">${esc(c.panelTitle)}</text>
  <text x="${px + pw - 20}" y="${py + 36}" text-anchor="end" class="mono" font-size="13" fill="${tokens.faint}">${esc(c.panelScale)}</text>
  <path d="M${px} ${py + 54} H${px + pw}" stroke="#FFFFFF" stroke-opacity="0.08"/>
  ${rows}
</svg>`);
}

// ---------------------------------------------------------------------------
// Fluxo (1120 x 530): como cada login é julgado
// ---------------------------------------------------------------------------
function flow(c: Copy): string {
  const w = 1120;
  const h = 530;

  const card = (
    x: number,
    y: number,
    cw: number,
    ch: number,
    step: string,
    title: string,
    body: string,
  ): string => `
    <rect x="${x}" y="${y}" width="${cw}" height="${ch}" rx="18" fill="${tokens.surface}" stroke="#FFFFFF" stroke-opacity="0.1"/>
    <text x="${x + 22}" y="${y + 34}" class="mono" font-size="13" fill="${tokens.cyan}" letter-spacing="1.6">${esc(step)}</text>
    <text x="${x + 22}" y="${y + 64}" class="semi" font-size="22" fill="${tokens.text}">${esc(title)}</text>
    <path d="M${x + 22} ${y + 84} H${x + cw - 22}" stroke="#FFFFFF" stroke-opacity="0.08"/>
    ${body}`;

  const top = 140;

  // 1. Tentativa
  const c1x = 32;
  const c1w = 222;
  const c1 = card(
    c1x,
    top,
    c1w,
    232,
    c.request.step,
    c.request.title,
    c.request.items
      .map(
        (t, i) =>
          `<text x="${c1x + 22}" y="${top + 114 + i * 30}" class="mono" font-size="14.5" fill="${tokens.muted}">${esc(t)}</text>`,
      )
      .join("\n    "),
  );

  // 2. Sinais
  const c2x = 286;
  const c2w = 240;
  const c2 = card(
    c2x,
    top,
    c2w,
    232,
    c.signals.step,
    c.signals.title,
    c.signals.items
      .map(
        (s, i) => `
    <circle class="sig s${i}" cx="${c2x + 28}" cy="${top + 109 + i * 30}" r="5" fill="${tokens.cyan}"/>
    <text x="${c2x + 44}" y="${top + 114 + i * 30}" class="mono" font-size="14.5" fill="${tokens.muted}">${esc(s)}</text>`,
      )
      .join(""),
  );

  // 3. Motor de risco com medidor
  const c3x = 558;
  const c3w = 262;
  const c3y = 118;
  const c3h = 284;
  const gx = c3x + c3w / 2;
  const gy = 318;
  const r = 72;
  const scores = c.events
    .map(
      (e, i) =>
        `<text class="mono v${i}" x="${gx}" y="${gy + 52}" text-anchor="middle" font-size="26" fill="${tokens[e.decision]}">${e.risk.toFixed(2)}</text>`,
    )
    .join("\n    ");
  const arc = `M${gx - r} ${gy} A${r} ${r} 0 0 1 ${gx + r} ${gy}`;
  const c3 = card(
    c3x,
    c3y,
    c3w,
    c3h,
    c.engine.step,
    c.engine.title,
    `
    <path d="${arc}" fill="none" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="13" stroke-linecap="round"/>
    <path d="${arc}" fill="none" stroke="url(#riskScale)" stroke-width="13" stroke-linecap="round" stroke-opacity="0.9"/>
    <path class="needle" d="M${gx} ${gy} L${gx - r + 16} ${gy}" stroke="${tokens.text}" stroke-width="4" stroke-linecap="round"/>
    <circle cx="${gx}" cy="${gy}" r="9" fill="${tokens.text}"/>
    <circle cx="${gx}" cy="${gy}" r="4" fill="${tokens.surface}"/>
    ${scores}
    <text x="${gx}" y="${gy + 74}" text-anchor="middle" class="mono" font-size="13" fill="${tokens.faint}" letter-spacing="1.4">${esc(c.engine.score)}</text>`,
  );

  // 4. Decisões
  const dx = 870;
  const dw = 218;
  const dh = 76;
  const order: Decision[] = ["allow", "stepUp", "block"];
  const dy = (i: number): number => 106 + i * 92;
  const outcomes = order
    .map((d, i) => {
      const y = dy(i);
      const color = tokens[d];
      return `
    <rect x="${dx}" y="${y}" width="${dw}" height="${dh}" rx="16" fill="${color}" fill-opacity="0.06" stroke="${color}" stroke-opacity="0.28"/>
    <rect class="h${i}" x="${dx}" y="${y}" width="${dw}" height="${dh}" rx="16" fill="${color}" fill-opacity="0.13" stroke="${color}" stroke-width="1.8"/>
    <text x="${dx + 22}" y="${y + 32}" class="mono" font-size="14.5" fill="${color}" letter-spacing="1.2">${esc(c.decision[d])}</text>
    <text x="${dx + 22}" y="${y + 57}" class="sans" font-size="17" fill="${tokens.muted}">${esc(c.outcomes[d])}</text>`;
    })
    .join("");

  // Conectores
  const conn = (d: string): string => `
    <path d="${d}" fill="none" stroke="${tokens.line}" stroke-width="2"/>
    <path class="flowline" d="${d}" fill="none" stroke="url(#accentH)" stroke-width="2" stroke-dasharray="6 10"/>`;
  const midY = top + 116;
  const c3r = c3x + c3w;
  const mid = (i: number): number => dy(i) + dh / 2;
  const paths = [
    conn(`M${c1x + c1w} ${midY} H${c2x}`),
    conn(`M${c2x + c2w} ${midY} H${c3x}`),
    conn(
      `M${c3r} ${midY - 20} C${c3r + 26} ${midY - 20} ${dx - 26} ${mid(0)} ${dx} ${mid(0)}`,
    ),
    conn(`M${c3r} ${mid(1)} H${dx}`),
    conn(
      `M${c3r} ${midY + 40} C${c3r + 26} ${midY + 40} ${dx - 26} ${mid(2)} ${dx} ${mid(2)}`,
    ),
  ].join("");

  // Analista com LLM: assíncrono, fora do caminho do login
  const ly = 412;
  const analyst = `
    <path d="M${gx} ${c3y + c3h} V${ly + dh / 2} H${dx}" fill="none" stroke="${tokens.violet}" stroke-opacity="0.6" stroke-width="2" stroke-dasharray="3 6"/>
    <text x="${gx - 12}" y="${ly + 22}" text-anchor="end" class="mono" font-size="13" fill="${tokens.faint}">${esc(c.analyst.async)}</text>
    <rect x="${dx}" y="${ly}" width="${dw}" height="${dh}" rx="16" fill="${tokens.violet}" fill-opacity="0.08" stroke="${tokens.violet}" stroke-opacity="0.5" stroke-dasharray="4 4"/>
    <text x="${dx + 22}" y="${ly + 32}" class="mono" font-size="14.5" fill="${tokens.violetText}" letter-spacing="1.2">${esc(c.analyst.label)}</text>
    <text x="${dx + 22}" y="${ly + 57}" class="sans" font-size="17" fill="${tokens.muted}">${esc(c.analyst.text)}</text>`;

  // Animação sincronizada: 3 fases de 3 s (liberar, step-up, bloquear)
  const a = c.events.map((e) => e.risk * 180);
  const css = `${baseCss}
  .flowline{animation:dash 1.2s linear infinite}
  @keyframes dash{to{stroke-dashoffset:-32}}
  .needle{transform-box:view-box;transform-origin:${gx}px ${gy}px;transform:rotate(${a[2]}deg);animation:needle ${loop}s cubic-bezier(.5,0,.2,1) infinite}
  @keyframes needle{
    0%{transform:rotate(0deg)} 8%,30%{transform:rotate(${a[0]}deg)}
    36%{transform:rotate(${a[0]}deg)} 44%,63%{transform:rotate(${a[1]}deg)}
    69%{transform:rotate(${a[1]}deg)} 77%,94%{transform:rotate(${a[2]}deg)}
    100%{transform:rotate(0deg)}}
  .v0,.v1,.h0,.h1{opacity:0}
  .v0,.h0{animation:show0 ${loop}s infinite}
  .v1,.h1{animation:show1 ${loop}s infinite}
  .v2,.h2{animation:show2 ${loop}s infinite}
  @keyframes show0{0%,6%{opacity:0}9%,32%{opacity:1}35%,100%{opacity:0}}
  @keyframes show1{0%,40%{opacity:0}44%,65%{opacity:1}68%,100%{opacity:0}}
  @keyframes show2{0%,73%{opacity:0}77%,96%{opacity:1}99%,100%{opacity:0}}
  .sig{opacity:.25;animation:sig ${loop / 3}s ease-in-out infinite}
  .s1{animation-delay:.25s}.s2{animation-delay:.5s}.s3{animation-delay:.75s}
  @keyframes sig{0%,100%{opacity:.25}30%,60%{opacity:1}}`;

  return tidy(`${svgOpen(w, h, c.flowTitle, c.flowDesc)}
  <style>${css}</style>
  <defs>${defs}
    <clipPath id="frame"><rect width="${w}" height="${h}" rx="24"/></clipPath>
  </defs>
  ${backdrop(
    w,
    h,
    `
    <circle cx="690" cy="240" r="400" fill="url(#glowViolet)"/>
    <circle cx="120" cy="60" r="300" fill="url(#glowCyan)"/>`,
  )}
  <text x="32" y="58" class="mono" font-size="14" fill="${tokens.cyan}" letter-spacing="2">${esc(c.flowEyebrow)}</text>
  <text x="32" y="94" class="display" font-size="31" fill="${tokens.text}" letter-spacing="-0.5">${esc(c.flowTitle)}</text>
  ${paths}
  ${c1}
  ${c2}
  ${c3}
  ${outcomes}
  ${analyst}
</svg>`);
}

// ---------------------------------------------------------------------------
// Saída: um banner e um diagrama por idioma
// ---------------------------------------------------------------------------
mkdirSync(outDir, { recursive: true });
for (const [locale, c] of Object.entries(copy)) {
  const suffix = locale === "en" ? "" : `.${locale}`;
  writeFileSync(join(outDir, `banner${suffix}.svg`), banner(c));
  writeFileSync(join(outDir, `how-it-works${suffix}.svg`), flow(c));
  console.log(`assets/banner${suffix}.svg e assets/how-it-works${suffix}.svg`);
}
