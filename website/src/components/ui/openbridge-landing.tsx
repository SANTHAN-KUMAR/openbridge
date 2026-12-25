"use client"

import * as React from "react"
import logoWhiteUrl from "../../../assets/logo-white.svg"
import "./openbridge-landing.css"

/* OpenBridge landing page.
   The hero is a cobalt field of live toggle switches, edge to edge. The word OPENBRIDGE is spelled
   by the switches that are on, in hand-drawn letters one switch per cell, and it flips on in a wave
   when the page appears. Switches lean towards a mouse, and press-and-drag flips them like a paint
   tool; what you flip stays flipped. The copy sits in quiet zones the board leaves empty.
   Below: OpenBridge specimens shown as live interfaces, the request pipeline as scroll steps,
   a CLI reference with the demo, and the install lifecycle. */

export type OpenBridgeLandingProps = {
  /** Minimum height of the hero. A definite length, never a percentage. */
  height?: string
  /** The word the board spells, in the letters the board knows. */
  word?: string
  /** Letter index where the second line starts when the word stacks (OPEN / BRIDGE). */
  splitAt?: number
  name?: string
  /** Repository URL used by every GitHub link. */
  repo?: string
  className?: string
  style?: React.CSSProperties
}

const DISPLAY = "\"Funnel Display\",\"Funnel Sans\",\"Segoe UI\",system-ui,sans-serif"
const SANS = "\"Funnel Sans\",\"Segoe UI\",system-ui,sans-serif"
const MONO = "\"Martian Mono\",ui-monospace,\"SF Mono\",Menlo,Consolas,monospace"

const useIso = typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect

// #region motion
/* Pure helpers, exported so the geometry can be checked without a browser. */

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

/** Frame-rate independent approach of cur to target, with time constant tau seconds. */
export function damp(cur: number, target: number, dt: number, tau: number): number {
  return cur + (target - cur) * (1 - Math.exp(-dt / tau))
}

export function easeInOut(t: number): number {
  const x = clamp01(t)
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
}

/** How long one switch takes to flip, in seconds. */
export const FLIP = 0.34

/** Hand-drawn letters, 7 switches wide and 11 tall, two-switch strokes. */
export const GLYPHS: Record<string, string[]> = {
  K: ["##...##", "##..##.", "##..##.", "##.##..", "####...", "###....", "####...", "##.##..", "##..##.", "##..##.", "##...##"],
  E: ["#######", "#######", "##.....", "##.....", "######.", "######.", "##.....", "##.....", "##.....", "#######", "#######"],
  D: ["#####..", "######.", "##..###", "##...##", "##...##", "##...##", "##...##", "##...##", "##..###", "######.", "#####.."],
  H: ["##...##", "##...##", "##...##", "##...##", "#######", "#######", "##...##", "##...##", "##...##", "##...##", "##...##"],
  A: ["..###..", ".#####.", "###.###", "##...##", "##...##", "#######", "#######", "##...##", "##...##", "##...##", "##...##"],
  R: ["######.", "#######", "##...##", "##...##", "#######", "######.", "##.##..", "##..##.", "##..##.", "##...##", "##...##"],
  O: [".#####.", "##...##", "##...##", "##...##", "##...##", "##...##", "##...##", "##...##", "##...##", "##...##", ".#####."],
  P: ["######.", "#######", "##...##", "##...##", "#######", "######.", "##.....", "##.....", "##.....", "##.....", "##....."],
  N: ["##...##", "###..##", "####.##", "####.##", "##.####", "##..###", "##..###", "##...##", "##...##", "##...##", "##...##"],
  B: ["######.", "#######", "##...##", "##...##", "#######", "######.", "##...##", "##...##", "##...##", "#######", "######."],
  I: ["#######", "#######", "..###..", "..###..", "..###..", "..###..", "..###..", "..###..", "..###..", "#######", "#######"],
  G: [".#####.", "##...##", "##.....", "##.....", "##.....", "##..###", "##...##", "##...##", "##...##", "##...##", ".#####."],
}
export const GW = 7
export const GH = 11

export type Rect = { x: number; y: number; w: number; h: number }
export type BoardLayout = {
  /** Cell pitch in device pixels (a whole number) and in CSS pixels. */
  pDev: number
  pitch: number
  cols: number
  rows: number
  /** Grid origin in CSS pixels (the top-left of cell 0,0). */
  ox: number
  oy: number
  /** Letter cells, as row * cols + col. */
  lit: number[]
  /** Cells the copy keeps empty. */
  quiet: Uint8Array
  /** Bounding box of the word in CSS pixels. */
  word: Rect
  lines: number
}

/** The word as a bitmap: one line when there is room, else split over two lines (at splitAt when given). */
export function wordBitmap(word: string, lines: number, splitAt?: number): { w: number; h: number; on: [number, number][] } {
  const letters = Array.from(word.toUpperCase()).filter((ch) => GLYPHS[ch])
  const per = lines === 1 ? letters.length : splitAt && splitAt > 0 && splitAt < letters.length ? splitAt : Math.ceil(letters.length / 2)
  const rowsOf = [letters.slice(0, per), letters.slice(per)].filter((r) => r.length)
  const w = Math.max(...rowsOf.map((r) => r.length * GW + (r.length - 1)))
  const h = rowsOf.length * GH + (rowsOf.length - 1) * 2
  const on: [number, number][] = []
  rowsOf.forEach((r, li) => {
    const lw = r.length * GW + (r.length - 1)
    const x0 = Math.floor((w - lw) / 2)
    r.forEach((ch, i) => {
      GLYPHS[ch].forEach((row, y) => {
        for (let x = 0; x < GW; x++) if (row[x] === "#") on.push([x0 + i * (GW + 1) + x, li * (GH + 2) + y])
      })
    })
  })
  return { w, h, on }
}

const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** Lays the board out over a W x H hero. `quiet` are the copy's boxes in hero CSS pixels: the board leaves
    every cell that touches one empty, and the word sits in the largest free band. */
export function layoutBoard(W: number, H: number, quiet: Rect[], dpr: number, word: string, splitAt?: number): BoardLayout {
  // on phones the copy spans the column, so its quiet zones run edge to edge (no slivers of switches beside it)
  if (W < 600) quiet = quiet.map((q) => ({ x: 0, y: q.y, w: W, h: q.h }))
  // The word sits in the largest full-width band free of copy. Classifying zones by screen half breaks
  // on phones, where the stacked copy starts above the midpoint and would be mistaken for header copy.
  const intervals = quiet
    .map((q): [number, number] => [Math.max(0, q.y), Math.min(H, q.y + q.h)])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const [s, e] of intervals) {
    const lastIv = merged[merged.length - 1]
    if (lastIv && s <= lastIv[1]) lastIv[1] = Math.max(lastIv[1], e)
    else merged.push([s, e])
  }
  let bandTop = 0
  let bandBottom = H
  let bestGap = -1
  let prevEnd = 0
  for (const [s, e] of [...merged, [H, H]]) {
    if (s - prevEnd > bestGap) {
      bestGap = s - prevEnd
      bandTop = prevEnd
      bandBottom = s
    }
    prevEnd = Math.max(prevEnd, e)
  }
  if (bestGap < 40) {
    bandTop = 0
    bandBottom = H
  }
  const band = Math.max(40, bandBottom - bandTop)
  let best: { pitch: number; lines: number } = { pitch: 0, lines: 1 }
  for (const lines of [1, 2]) {
    const bm = wordBitmap(word, lines, splitAt)
    const pw = (W * (lines === 1 ? 0.9 : 0.86)) / bm.w
    const ph = band / (bm.h + 2)
    const p = Math.min(pw, ph, 34)
    // the name reads best on one line: stack it only when that makes the switches clearly bigger (phones)
    if (p > best.pitch * 1.35) best = { pitch: p, lines }
  }
  const bm = wordBitmap(word, best.lines, splitAt)
  let pDev = Math.max(6, Math.floor(best.pitch * dpr))
  // device-pixel rounding must never push the word off the sides of a narrow hero
  const maxDevByWidth = Math.floor((W * 0.96 * dpr) / bm.w)
  if (maxDevByWidth >= 6) pDev = Math.min(pDev, maxDevByWidth)
  const pitch = pDev / dpr
  const cols = Math.floor(W / pitch)
  const ox = (W - cols * pitch) / 2
  // rows are placed so the word is centred in the band, then the grid repeats up and down from it
  const wordTopWanted = bandTop + (band - bm.h * pitch) / 2
  const firstRow = Math.ceil(wordTopWanted / pitch)
  const oy = wordTopWanted - firstRow * pitch
  const rows = Math.floor((H - oy) / pitch)
  const c0 = Math.floor((cols - bm.w) / 2)
  const quietMask = new Uint8Array(cols * rows)
  const pad = pitch * 0.9
  const zones = quiet.map((q) => ({ x: q.x - pad, y: q.y - pad, w: q.w + pad * 2, h: q.h + pad * 2 }))
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const cell = { x: ox + c * pitch, y: oy + r * pitch, w: pitch, h: pitch }
      if (cell.y < 0 || zones.some((z) => hit(cell, z))) quietMask[r * cols + c] = 1
    }
  const lit: number[] = []
  for (const [x, y] of bm.on) {
    const c = c0 + x
    const r = firstRow + y
    if (c >= 0 && c < cols && r >= 0 && r < rows && !quietMask[r * cols + c]) lit.push(r * cols + c)
  }
  return {
    pDev, pitch, cols, rows, ox, oy, lit, quiet: quietMask, lines: best.lines,
    word: { x: ox + c0 * pitch, y: oy + firstRow * pitch, w: bm.w * pitch, h: bm.h * pitch },
  }
}

/** When letter cell (c, r) starts flipping on in the opening wave: left to right, a hair later per row. */
export function waveDelay(c: number, r: number, c0: number, w: number): number {
  return 0.25 + clamp01((c - c0) / Math.max(1, w)) * 1.05 + (r % 13) * 0.012
}

/** Scroll progress of a step row: 0 while its top is below 85% of the screen, 1 once it reaches 50%. */
export function stepProgress(top: number, vh: number): number {
  return clamp01((vh * 0.85 - top) / (vh * 0.35))
}

/** Copy text with the async Clipboard API, falling back to a hidden textarea on plain http. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      /* permission denied: fall through to the legacy path */
    }
  }
  const area = document.createElement("textarea")
  area.value = text
  area.setAttribute("readonly", "")
  area.style.position = "fixed"
  area.style.opacity = "0"
  document.body.appendChild(area)
  area.select()
  const ok = document.execCommand("copy")
  area.remove()
  if (!ok) throw new Error("copy failed")
}
// #endregion

/* ---------------------------------------------------------------------------------------------------- */

const OFF_TRACK = [27, 43, 184]
const OFF_KNOB = [122, 139, 246]
const ON_TRACK = [244, 245, 250]
const ON_KNOB = [34, 54, 217]

function mix(a: number[], b: number[], t: number) {
  return "rgb(" + a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(",") + ")"
}
const STEPS = 48
const TRACKS = Array.from({ length: STEPS + 1 }, (_, i) => mix(OFF_TRACK, ON_TRACK, i / STEPS))
const KNOBS = Array.from({ length: STEPS + 1 }, (_, i) => mix(OFF_KNOB, ON_KNOB, i / STEPS))

const reduced = () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches

/** Offset box of el inside host, ignoring transforms (the copy is still rising when the board is laid out). */
function boxIn(el: HTMLElement, host: HTMLElement): Rect {
  let x = 0
  let y = 0
  let n: HTMLElement | null = el
  while (n && n !== host) {
    x += n.offsetLeft
    y += n.offsetTop
    n = n.offsetParent as HTMLElement | null
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight }
}

function Board({ hostRef, word, splitAt, armed, onReady }: { hostRef: React.RefObject<HTMLElement | null>; word: string; splitAt?: number; armed: boolean; onReady: () => void }) {
  const canvasRef = React.useRef(null as HTMLCanvasElement | null)

  React.useEffect(() => {
    const host = hostRef.current
    const cv = canvasRef.current
    // wait for the web fonts: laying the board out around fallback type makes its quiet zones jump later
    if (!host || !cv || !armed) return
    const ctx = cv.getContext("2d")
    if (!ctx) return
    const still = reduced()
    let L: BoardLayout | null = null
    let n = 0
    let on = new Uint8Array(0)
    let from = new Float32Array(0)
    let start = new Float32Array(0)
    let lean = new Float32Array(0)
    let drawn = new Float32Array(0)
    let raf = 0
    let last = performance.now()
    let clock = 0
    let opened = false
    let waveAt = -1
    let visible = true
    const ptr = { x: -1e4, y: -1e4, inside: false, fine: false }
    let stroke: { mode: number; seen: Set<number>; lx: number; ly: number } | null = null

    // the field powers up in a diagonal sweep (0 to 0.55 s) before the letters flip on
    const shownAt = (i: number) => {
      if (!L || still) return -9
      const c = i % L.cols
      return waveAt + ((c + (i - c) / L.cols) / (L.cols + L.rows)) * 0.55
    }
    const pos = (i: number) => {
      const t = clock - start[i]
      const base = t <= 0 ? from[i] : from[i] + (on[i] - from[i]) * (still ? 1 : easeInOut(t / FLIP))
      return clamp01(base + lean[i] * (on[i] ? -0.42 : 0.42))
    }

    const drawCell = (i: number, p: number, a = 1) => {
      if (!L) return
      const P = L.pDev
      const dpr = P / L.pitch
      const c = i % L.cols
      const r = (i - c) / L.cols
      const x0 = Math.round((L.ox + c * L.pitch) * dpr)
      const y0 = Math.round((L.oy + r * L.pitch) * dpr)
      ctx.clearRect(x0, y0, P, P)
      drawn[i] = p + a * 2
      if (a <= 0) return
      ctx.globalAlpha = a
      const w = Math.max(5, Math.round(P * 0.76))
      const h = Math.max(3, Math.round(P * 0.44))
      const tx = x0 + Math.round((P - w) / 2)
      const ty = y0 + Math.round((P - h) / 2)
      const rad = h / 2
      const k = Math.round(p * STEPS)
      ctx.fillStyle = TRACKS[k]
      ctx.beginPath()
      ctx.moveTo(tx + rad, ty)
      ctx.lineTo(tx + w - rad, ty)
      ctx.arc(tx + w - rad, ty + rad, rad, -Math.PI / 2, Math.PI / 2)
      ctx.lineTo(tx + rad, ty + h)
      ctx.arc(tx + rad, ty + rad, rad, Math.PI / 2, Math.PI * 1.5)
      ctx.fill()
      const inset = Math.max(1, Math.round(h * 0.13))
      const kr = rad - inset
      ctx.fillStyle = KNOBS[k]
      ctx.beginPath()
      ctx.arc(tx + rad + (w - h) * p, ty + rad, kr, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalAlpha = 1
    }
    const alphaOf = (i: number) => clamp01((clock - shownAt(i)) / 0.22)

    const layout = () => {
      const W = host.clientWidth
      const H = host.clientHeight
      if (!W || !H) return
      const dpr = Math.min(3, window.devicePixelRatio || 1)
      const quiet = Array.from(host.querySelectorAll("[data-quiet]")).map((el) => boxIn(el as HTMLElement, host))
      const prev = L
      const prevOn = on
      L = layoutBoard(W, H, quiet, dpr, word, splitAt)
      cv.width = Math.round(W * dpr)
      cv.height = Math.round(H * dpr)
      cv.style.width = W + "px"
      cv.style.height = H + "px"
      cv.dataset.pitch = String(L.pitch)
      cv.dataset.word = [L.word.x, L.word.y, L.word.w, L.word.h].map((v) => v.toFixed(1)).join(",")
      n = L.cols * L.rows
      on = new Uint8Array(n)
      from = new Float32Array(n)
      start = new Float32Array(n)
      lean = new Float32Array(n)
      drawn = new Float32Array(n).fill(-1)
      const c0 = Math.round((L.word.x - L.ox) / L.pitch)
      const wCells = Math.round(L.word.w / L.pitch)
      if (waveAt < 0) waveAt = clock
      // relayouts during the opening wave (fonts arriving, the first resize) keep the wave's timing
      const waving = !still && clock < waveAt + 2
      for (const i of L.lit) {
        on[i] = 1
        if (waving) {
          const c = i % L.cols
          start[i] = waveAt + waveDelay(c, (i - c) / L.cols, c0, wCells)
        } else start[i] = -9
      }
      // a resize keeps the visitor's flips when the grid kept its shape
      if (prev && !waving && prev.cols === L.cols && prev.rows === L.rows && prev.pDev === L.pDev && prevOn.length === n) on.set(prevOn)
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, cv.width, cv.height)
      for (let i = 0; i < n; i++) if (!L.quiet[i]) drawCell(i, pos(i), alphaOf(i))
      if (!opened) {
        opened = true
        onReady()
      }
    }

    const cellAt = (x: number, y: number) => {
      if (!L) return -1
      const c = Math.floor((x - L.ox) / L.pitch)
      const r = Math.floor((y - L.oy) / L.pitch)
      if (c < 0 || r < 0 || c >= L.cols || r >= L.rows) return -1
      const i = r * L.cols + c
      return L.quiet[i] ? -1 : i
    }

    const flip = (i: number, to: number) => {
      if (i < 0 || on[i] === to) return
      from[i] = pos(i)
      lean[i] = 0
      on[i] = to
      start[i] = clock
    }

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      clock += dt
      if (!L || !visible) return
      const R = L.pitch * 3.4
      // an ambient front crosses the board every 9 s, diagonally, and leans what it passes
      const cyc = clock % 9
      const front = still ? -1 : (cyc - 2.6) / 2.6
      const span = L.cols + L.rows
      for (let i = 0; i < n; i++) {
        if (L.quiet[i]) continue
        let target = 0
        if (!still) {
          const c = i % L.cols
          const r = (i - c) / L.cols
          if (ptr.inside && ptr.fine && !stroke) {
            const dx = L.ox + (c + 0.5) * L.pitch - ptr.x
            const dy = L.oy + (r + 0.5) * L.pitch - ptr.y
            const d = Math.sqrt(dx * dx + dy * dy) / R
            if (d < 1) target = (1 - d) * (1 - d)
          }
          if (front >= 0 && front <= 1.3) {
            const u = Math.abs((c + r) / span - front)
            if (u < 0.06) target = Math.max(target, 0.32 * (1 - u / 0.06))
          }
          if (target > 0 || lean[i] > 0.001) lean[i] = damp(lean[i], target, dt, 0.16)
          else lean[i] = 0
        }
        const p = pos(i)
        const a = alphaOf(i)
        if (Math.abs(p + a * 2 - drawn[i]) > 0.004) drawCell(i, p, a)
      }
    }

    const local = (e: PointerEvent) => {
      const b = host.getBoundingClientRect()
      return { x: e.clientX - b.left, y: e.clientY - b.top }
    }
    const isCopy = (e: PointerEvent) => !!(e.target as HTMLElement).closest("a,button,[data-quiet]")
    const onMove = (e: PointerEvent) => {
      const p = local(e)
      ptr.x = p.x
      ptr.y = p.y
      ptr.inside = true
      ptr.fine = e.pointerType === "mouse" || e.pointerType === "pen"
      if (stroke) {
        // walk the segment so a fast drag never skips cells
        const steps = Math.max(1, Math.ceil(Math.hypot(p.x - stroke.lx, p.y - stroke.ly) / ((L ? L.pitch : 10) * 0.4)))
        for (let s = 1; s <= steps; s++) {
          const i = cellAt(stroke.lx + ((p.x - stroke.lx) * s) / steps, stroke.ly + ((p.y - stroke.ly) * s) / steps)
          if (i >= 0 && !stroke.seen.has(i)) {
            stroke.seen.add(i)
            flip(i, stroke.mode)
          }
        }
        stroke.lx = p.x
        stroke.ly = p.y
      }
    }
    const onDown = (e: PointerEvent) => {
      if (isCopy(e) || e.button > 0) return
      const p = local(e)
      const i = cellAt(p.x, p.y)
      if (i < 0) return
      const mode = on[i] ? 0 : 1
      if (e.pointerType === "touch") {
        // a tap flips the cell and its four neighbours; scrolling stays the page's
        if (!L) return
        const cols = L.cols
        for (const j of [i, i - 1, i + 1, i - cols, i + cols]) if (j >= 0 && j < n && Math.abs((j % cols) - (i % cols)) <= 1 && !L.quiet[j]) flip(j, mode)
        return
      }
      stroke = { mode, seen: new Set([i]), lx: p.x, ly: p.y }
      flip(i, mode)
      try {
        host.setPointerCapture(e.pointerId)
      } catch {
        /* synthetic pointers cannot be captured */
      }
      e.preventDefault()
    }
    const onUp = () => {
      stroke = null
    }
    const onLeave = () => {
      ptr.inside = false
    }

    const ro = new ResizeObserver(() => layout())
    ro.observe(host)
    // the copy's boxes change when the web fonts swap in, and the board has to make room again
    host.querySelectorAll("[data-quiet]").forEach((el) => ro.observe(el))
    const io = new IntersectionObserver((es) => {
      visible = es[0].isIntersecting
    })
    io.observe(host)
    host.addEventListener("pointermove", onMove)
    host.addEventListener("pointerdown", onDown)
    host.addEventListener("pointerup", onUp)
    host.addEventListener("pointercancel", onUp)
    host.addEventListener("pointerleave", onLeave)
    const fonts = (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts
    if (fonts) fonts.ready.then(() => layout())
    layout()
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      host.removeEventListener("pointermove", onMove)
      host.removeEventListener("pointerdown", onDown)
      host.removeEventListener("pointerup", onUp)
      host.removeEventListener("pointercancel", onUp)
      host.removeEventListener("pointerleave", onLeave)
    }
  }, [hostRef, word, splitAt, armed, onReady])

  return <canvas ref={canvasRef} className="ob-board" aria-hidden="true" />
}

/* ---- shared bits for the specimens ---- */
function CopyButton({ text, label }: { text: string; label?: string }) {
  const [state, setState] = React.useState("idle")
  const timer = React.useRef(0)
  React.useEffect(() => () => window.clearTimeout(timer.current), [])
  const onCopy = () => {
    copyText(text).then(
      () => setState("done"),
      () => setState("fail"),
    )
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState("idle"), 1400)
  }
  return (
    <button type="button" className="ob-mini" onClick={onCopy} aria-label={"Copy: " + text}>
      {state === "done" ? "Copied" : state === "fail" ? "Failed" : label || "Copy"}
    </button>
  )
}

/* Provider marks. The glyphs are inlined from @lobehub/icons (MIT) rather than imported: the
   package's brand root attaches Avatar/Combine to its default export, so tree-shaking cannot
   drop the @lobehub/ui chain and a static page would carry it whole. Four paths ship instead. */
type Brand = "claude" | "opencode" | "zhipu" | "nvidia"
const BRAND_PATHS: Record<Brand, string> = {
  claude:
    "M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z",
  opencode: "M16 6H8v12h8V6zm4 16H4V2h16v20z",
  zhipu:
    "M11.991 23.503a.24.24 0 00-.244.248.24.24 0 00.244.249.24.24 0 00.245-.249.24.24 0 00-.22-.247l-.025-.001zM9.671 5.365a1.697 1.697 0 011.099 2.132l-.071.172-.016.04-.018.054c-.07.16-.104.32-.104.498-.035.71.47 1.279 1.186 1.314h.366c1.309.053 2.338 1.173 2.286 2.523-.052 1.332-1.152 2.38-2.478 2.327h-.174c-.715.018-1.274.64-1.239 1.368 0 .124.018.23.053.337.209.373.54.658.96.8.75.23 1.517-.125 1.9-.782l.018-.035c.402-.64 1.17-.96 1.92-.711.854.284 1.378 1.226 1.099 2.167a1.661 1.661 0 01-2.077 1.102 1.711 1.711 0 01-.907-.711l-.017-.035c-.2-.323-.463-.58-.851-.711l-.056-.018a1.646 1.646 0 00-1.954.746 1.66 1.66 0 01-1.065.764 1.677 1.677 0 01-1.989-1.279c-.209-.906.332-1.83 1.257-2.043a1.51 1.51 0 01.296-.035h.018c.68-.071 1.151-.622 1.116-1.333a1.307 1.307 0 00-.227-.693 2.515 2.515 0 01-.366-1.403 2.39 2.39 0 01.366-1.208c.14-.195.21-.444.227-.693.018-.71-.506-1.261-1.186-1.332l-.07-.018a1.43 1.43 0 01-.299-.07l-.05-.019a1.7 1.7 0 01-1.047-2.114 1.68 1.68 0 012.094-1.101zm-5.575 10.11c.26-.264.639-.367.994-.27.355.096.633.379.728.74.095.362-.007.748-.267 1.013-.402.41-1.053.41-1.455 0a1.062 1.062 0 010-1.482zm14.845-.294c.359-.09.738.024.992.297.254.274.344.665.237 1.025-.107.36-.396.634-.756.718-.551.128-1.1-.22-1.23-.781a1.05 1.05 0 01.757-1.26zm-.064-4.39c.314.32.49.753.49 1.206 0 .452-.176.886-.49 1.206-.315.32-.74.5-1.185.5-.444 0-.87-.18-1.184-.5a1.727 1.727 0 010-2.412 1.654 1.654 0 012.369 0zm-11.243.163c.364.484.447 1.128.218 1.691a1.665 1.665 0 01-2.188.923c-.855-.36-1.26-1.358-.907-2.228a1.68 1.68 0 011.33-1.038c.593-.08 1.183.169 1.547.652zm11.545-4.221c.368 0 .708.2.892.524.184.324.184.724 0 1.048a1.026 1.026 0 01-.892.524c-.568 0-1.03-.47-1.03-1.048 0-.579.462-1.048 1.03-1.048zm-14.358 0c.368 0 .707.2.891.524.184.324.184.724 0 1.048a1.026 1.026 0 01-.891.524c-.569 0-1.03-.47-1.03-1.048 0-.579.461-1.048 1.03-1.048zm10.031-1.475c.925 0 1.675.764 1.675 1.706s-.75 1.705-1.675 1.705-1.674-.763-1.674-1.705c0-.942.75-1.706 1.674-1.706zm-2.626-.684c.362-.082.653-.356.761-.718a1.062 1.062 0 00-.238-1.028 1.017 1.017 0 00-.996-.294c-.547.14-.881.7-.752 1.257.13.558.675.907 1.225.783zm0 16.876c.359-.087.644-.36.75-.72a1.062 1.062 0 00-.237-1.019 1.018 1.018 0 00-.985-.301 1.037 1.037 0 00-.762.717c-.108.361-.017.754.239 1.028.245.263.606.377.953.305l.043-.01zM17.19 3.5a.631.631 0 00.628-.64c0-.355-.279-.64-.628-.64a.631.631 0 00-.628.64c0 .355.28.64.628.64zm-10.38 0a.631.631 0 00.628-.64c0-.355-.28-.64-.628-.64a.631.631 0 00-.628.64c0 .355.279.64.628.64zm-5.182 7.852a.631.631 0 00-.628.64c0 .354.28.639.628.639a.63.63 0 00.627-.606l.001-.034a.62.62 0 00-.628-.64zm5.182 9.13a.631.631 0 00-.628.64c0 .355.279.64.628.64a.631.631 0 00.628-.64c0-.355-.28-.64-.628-.64zm10.38.018a.631.631 0 00-.628.64c0 .355.28.64.628.64a.631.631 0 00.628-.64c0-.355-.279-.64-.628-.64zm5.182-9.148a.631.631 0 00-.628.64c0 .354.279.639.628.639a.631.631 0 00.628-.64c0-.355-.28-.64-.628-.64zm-.384-4.992a.24.24 0 00.244-.249.24.24 0 00-.244-.249.24.24 0 00-.244.249c0 .142.122.249.244.249zM11.991.497a.24.24 0 00.245-.248A.24.24 0 0011.99 0a.24.24 0 00-.244.249c0 .133.108.236.223.247l.021.001zM2.011 6.36a.24.24 0 00.245-.249.24.24 0 00-.244-.249.24.24 0 00-.244.249.24.24 0 00.244.249zm0 11.263a.24.24 0 00-.243.248.24.24 0 00.244.249.24.24 0 00.244-.249.252.252 0 00-.244-.248zm19.995-.018a.24.24 0 00-.245.248.24.24 0 00.245.25.24.24 0 00.244-.25.252.252 0 00-.244-.248z",
  nvidia:
    "M10.212 8.976V7.62c.127-.01.256-.017.388-.021 3.596-.117 5.957 3.184 5.957 3.184s-2.548 3.647-5.282 3.647a3.227 3.227 0 01-1.063-.175v-4.109c1.4.174 1.681.812 2.523 2.258l1.873-1.627a4.905 4.905 0 00-3.67-1.846 6.594 6.594 0 00-.729.044m0-4.476v2.025c.13-.01.259-.019.388-.024 5.002-.174 8.261 4.226 8.261 4.226s-3.743 4.69-7.643 4.69c-.338 0-.675-.031-1.007-.092v1.25c.278.038.558.057.838.057 3.629 0 6.253-1.91 8.794-4.169.421.347 2.146 1.193 2.501 1.564-2.416 2.083-8.048 3.763-11.24 3.763-.308 0-.603-.02-.894-.048V19.5H24v-15H10.21zm0 9.756v1.068c-3.356-.616-4.287-4.21-4.287-4.21a7.173 7.173 0 014.287-2.138v1.172h-.005a3.182 3.182 0 00-2.502 1.178s.615 2.276 2.507 2.931m-5.961-3.3c1.436-1.935 3.604-3.148 5.961-3.336V6.523C5.81 6.887 2 10.723 2 10.723s2.158 6.427 8.21 7.015v-1.166C5.77 16 4.25 10.958 4.25 10.958h-.002z",
}
function BrandMark({ brand }: { brand: Brand }) {
  return (
    <svg className="ob-brand" viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true" focusable="false">
      <path d={BRAND_PATHS[brand]} />
    </svg>
  )
}
/** Which provider a model string belongs to, for the session rows. opencode-go rides the
    OpenCode mark: it is the same provider surface, just billed through the go plan. */
function brandOf(model: string): Brand {
  if (model.startsWith("nvidia")) return "nvidia"
  return "opencode"
}

/* ---- specimen 01: the local gateway, one command ---- */
const GATEWAY_STEPS: [string, string][] = [
  ["[gateway]", "listening 127.0.0.1:<port>"],
  ["[route]", "claude-code/opencode/big-pickle"],
  ["[stream]", "200 · SSE forwarded live"],
  ["[state]", "pin written · session 7f3a"],
]
function GatewaySpecimen() {
  const [n, setN] = React.useState(0)
  const [running, setRunning] = React.useState(false)
  const timers = React.useRef<number[]>([])
  const logRef = React.useRef<HTMLDivElement | null>(null)
  const run = () => {
    timers.current.forEach((t) => window.clearTimeout(t))
    timers.current = []
    setN(0)
    setRunning(true)
    const step = reduced() ? 40 : 460
    GATEWAY_STEPS.forEach((_, i) => {
      timers.current.push(
        window.setTimeout(() => {
          setN(i + 1)
          if (i === GATEWAY_STEPS.length - 1) setRunning(false)
        }, step * (i + 1)),
      )
    })
  }
  React.useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), [])
  React.useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [n])
  return (
    <div className="ob-spec ob-spec-card ob-gateway">
      <div className={"ob-card ob-flow-card" + (running ? " is-running" : "")}>
        <div className="ob-card-head ob-meta">
          <span>openbridge claude</span>
          <span className="ob-live">● live</span>
        </div>
        <div className="ob-flow">
          <div className="ob-node">
            <div className="ob-gutter">
              <BrandMark brand="claude" />
            </div>
            <div className="ob-node-body">
              <strong>Claude Code</strong>
              <span>/v1/messages</span>
            </div>
          </div>
          <div className="ob-wire" aria-hidden="true">
            <i />
            <i />
          </div>
          <div className="ob-node ob-node-mid">
            <div className="ob-gutter" />
            <div className="ob-node-body">
              <strong>127.0.0.1 proxy</strong>
              <span>translate · route · SSE</span>
            </div>
          </div>
          <div className="ob-wire" aria-hidden="true">
            <i />
            <i />
          </div>
          <div className="ob-node">
            <div className="ob-gutter">
              <BrandMark brand="opencode" />
            </div>
            <div className="ob-node-body">
              <strong>OpenCode providers</strong>
              <span>auth.json · models.dev</span>
            </div>
          </div>
        </div>
        <button type="button" className="ob-mini ob-run" onClick={run} disabled={running}>
          {n > 0 ? "Run again" : "Run openbridge claude"}
        </button>
        <div className="ob-log" aria-live="polite" ref={logRef}>
          {n === 0 && <div className="ob-logline ob-dim">Press to start the gateway.</div>}
          {GATEWAY_STEPS.slice(0, n).map(([k, v]) => (
            <div className="ob-logline" key={k}>
              <span className="ob-logkey">{k}</span>
              <span>{v}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/* ---- specimen 02: per-session model isolation ---- */
const MODELS = ["opencode/big-pickle", "nvidia/meta/llama-3.3-70b-instruct", "opencode-go/glm-5.3"]
function SessionRow({ id, model, onSwitch, wrote }: { id: string; model: string; onSwitch: () => void; wrote: boolean }) {
  return (
    <div className={"ob-session" + (wrote ? " is-write" : "")}>
      <div className="ob-session-id ob-meta">
        <span>{id}</span>
        <button type="button" className="ob-mini" onClick={onSwitch} aria-label={"Switch model for " + id}>
          Switch model
        </button>
      </div>
      <span className="ob-model-line">
        <BrandMark brand={brandOf(model)} />
        <code className="ob-model">{model}</code>
      </span>
    </div>
  )
}
function SessionsSpecimen() {
  const [a, setA] = React.useState(0)
  const [b, setB] = React.useState(2)
  const [wrote, setWrote] = React.useState("")
  const timer = React.useRef(0)
  React.useEffect(() => () => window.clearTimeout(timer.current), [])
  const bump = (which: string) => {
    setWrote(which)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setWrote(""), 900)
  }
  return (
    <div className="ob-spec ob-spec-card ob-sessions">
      <div className="ob-card">
        <div className="ob-card-head ob-meta">
          <span>~/.cache/openbridge/state.json</span>
          <span className="ob-live">2 sessions</span>
        </div>
        <SessionRow
          id="Session A · 7f3a"
          model={MODELS[a]}
          wrote={wrote === "a"}
          onSwitch={() => {
            setA((x) => (x + 1) % MODELS.length)
            bump("a")
          }}
        />
        <SessionRow
          id="Session B · c21d"
          model={MODELS[b]}
          wrote={wrote === "b"}
          onSwitch={() => {
            setB((x) => (x + 1) % MODELS.length)
            bump("b")
          }}
        />
        <p className="ob-note ob-meta">Each pick is written under its own session id. Switching A never touches B.</p>
      </div>
    </div>
  )
}

/* ---- specimen 03: silent failover ---- */
const PROVIDERS = [
  { name: "opencode-go", model: "glm-5.3" },
  { name: "nvidia", model: "meta/llama-3.3-70b-instruct" },
  { name: "opencode", model: "big-pickle" },
]
function FailoverSpecimen() {
  const [failed, setFailed] = React.useState(false)
  const logRef = React.useRef<HTMLDivElement | null>(null)
  React.useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [failed])
  return (
    <div className="ob-spec ob-spec-card ob-failover">
      <div className="ob-card">
        <div className="ob-card-head ob-meta">
          <span>route</span>
          <span className={"ob-live" + (failed ? " is-warn" : "")}>{failed ? "failover → nvidia" : "● route healthy"}</span>
        </div>
        <div className="ob-providers">
          {PROVIDERS.map((p, i) => {
            const down = failed && i === 0
            const active = failed ? i === 1 : i === 0
            const state = down ? "401" : active ? "200" : "idle"
            return (
              <div className={"ob-provider" + (down ? " is-down" : active ? " is-active" : "")} key={p.name}>
                <BrandMark brand={brandOf(p.name)} />
                <span className="ob-pname">{p.name}</span>
                <span className="ob-pmodel">{p.model}</span>
                <span className="ob-pstate">{state}</span>
              </div>
            )
          })}
        </div>
        <button type="button" className="ob-mini ob-run" onClick={() => setFailed((x) => !x)}>
          {failed ? "Reset route" : "Simulate expired key"}
        </button>
        <div className="ob-log" aria-live="polite" ref={logRef}>
          <div className="ob-logline">
            <span className="ob-logkey">[route]</span>
            <span>session 7f3a → opencode-go / glm-5.3</span>
          </div>
          {failed ? (
            <>
              <div className="ob-logline">
                <span className="ob-logkey">[route]</span>
                <span>opencode-go → 401 · marked invalid</span>
              </div>
              <div className="ob-logline">
                <span className="ob-logkey">[route]</span>
                <span>failover → nvidia / meta/llama-3.3-70b-instruct</span>
              </div>
              <div className="ob-logline">
                <span className="ob-logkey">[state]</span>
                <span>pin healed · session 7f3a → nvidia</span>
              </div>
              <div className="ob-logline">
                <span className="ob-logkey">[tui]</span>
                <span>stderr clean · no corruption</span>
              </div>
            </>
          ) : (
            <div className="ob-logline">
              <span className="ob-logkey">[route]</span>
              <span>/v1/messages 200 · 1.2s</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}


const STEPS_COPY: [string, string][] = [
  ["Detect", "Finds your OpenCode binary, auth.json, opencode.json[c], the models cache and the claude executable."],
  ["Translate", "Turns Anthropic /v1/messages into OpenAI chat completions, including tool schemas, tool-call repair and SSE frames."],
  ["Stream", "Forwards the foreground stream live. A truncated stream recovers through a local opencode serve session before an error is shown."],
  ["Restore", "Pins each session's /model pick in ~/.cache/openbridge/state.json; --resume brings it back and the proxy exits with Claude Code."],
]

const CLI_ROWS: [string, string][] = [
  ["openbridge claude", "Launch Claude Code through the local OpenBridge gateway"],
  ["openbridge --list", "List all discovered OpenCode providers and models"],
  ["openbridge --model <id> claude", "Start a session with an explicit model"],
  ["openbridge claude --resume", "Resume a session and restore its isolated /model pick"],
  ["openbridge --verbose claude", "Stream routing/translation logs to stderr without touching the TUI"],
  ["openbridge --version", "Print the installed OpenBridge version"],
]

const INSTALL_ROWS: [string, string][] = [
  ["Try without installing (npx)", "npx github:d-kavinraja/openbridge claude"],
  ["Install globally", "npm install -g github:d-kavinraja/openbridge"],
  ["Local clone & link", "git clone https://github.com/d-kavinraja/openbridge.git && cd openbridge && npm install && npm link --force"],
  ["Update (global or npx)", "npm install -g github:d-kavinraja/openbridge"],
  ["Uninstall (global)", "npm uninstall -g openbridge"],
  ["Uninstall (local clone)", "npm unlink -g openbridge"],
]

const FAQ: { q: string; a: React.ReactNode }[] = [
  {
    q: "How do I run OpenCode models in Claude Code directly (including free models)?",
    a: <>Install Node.js 20+, the OpenCode CLI, and Claude Code. Run <code>opencode auth login</code>, then <code>npx github:d-kavinraja/openbridge claude</code>. Models from every connected provider — including the free OpenCode Zen tier — appear in <code>/model</code>.</>,
  },
  {
    q: "Is OpenBridge an OpenCode bridge, a Claude Code proxy, or a local gateway?",
    a: <>All three describe the same thing: OpenBridge starts a short-lived local gateway on <code>127.0.0.1</code>, points Claude Code at it, translates and routes requests to the providers connected in OpenCode, then shuts it down when Claude Code exits.</>,
  },
  {
    q: "Can I use multiple providers in one Claude Code session?",
    a: <>Yes. Connect providers once with <code>opencode auth login</code> (an <code>OPENROUTER_API_KEY</code> environment variable also counts), then switch between them live with <code>/model</code>. Each terminal session keeps its own pinned model.</>,
  },
  {
    q: "Does OpenBridge work on Windows, macOS, and Linux?",
    a: <>Yes. Node.js 20+ is required on all three; Windows shims run through <code>cmd.exe /d /s /c</code> so argument arrays stay safe.</>,
  },
  {
    q: "Is OpenBridge free and open source?",
    a: <>Yes. OpenBridge is MIT-licensed and free to install from GitHub. You only need the provider credentials you already have; free tiers such as OpenCode Zen work too.</>,
  },
  {
    q: "Does OpenBridge send my code to its own servers?",
    a: <>No. OpenBridge runs entirely on your machine as a local <code>127.0.0.1</code> process. Requests go from your machine directly to the providers you configured in OpenCode.</>,
  },
  {
    q: "“No connected providers”",
    a: <>OpenCode has no credential yet. Run <code>opencode auth login</code>, then <code>openbridge --list</code>. A provider environment variable such as <code>OPENROUTER_API_KEY</code> also counts.</>,
  },
  {
    q: "401 or 403 from a provider",
    a: <>Refresh the credential with <code>opencode auth login</code>, or start on another provider with <code>openbridge --provider &lt;name&gt; claude</code>. During a session the proxy fails over silently and heals the session pin.</>,
  },
  {
    q: "The /model list is empty",
    a: <>The session must be launched through OpenBridge. Run <code>openbridge claude</code>; a hand-set <code>ANTHROPIC_BASE_URL</code> has no local proxy to serve the catalog.</>,
  },
  {
    q: "“Claude Code CLI not found”",
    a: <>Install it with <code>npm i -g @anthropic-ai/claude-code</code>, or point OpenBridge at the binary with <code>CLAUDE_PATH=/absolute/path/to/claude</code>.</>,
  },
  {
    q: "Resume doesn't restore my model",
    a: <>Use <code>openbridge claude --resume</code> from the terminal. Claude Code's in-session <code>/resume</code> uses a background daemon that cannot reach the local gateway.</>,
  },
  {
    q: "Windows prints DEP0190",
    a: <>OpenBridge never combines an args array with <code>shell: true</code>; Windows shims go through <code>cmd.exe /d /s /c</code>. If it appears, a wrapper around OpenBridge prints it. Node 20+ is required.</>,
  },
]

/* ---- closing CTA: giant underlined action, command, cascade ---- */
function ClosingCta() {
  const cmd = "npx github:d-kavinraja/openbridge claude"
  const [copied, setCopied] = React.useState(false)
  const timer = React.useRef(0)
  React.useEffect(() => () => window.clearTimeout(timer.current), [])
  const onCopy = () => {
    copyText(cmd).then(
      () => {
        setCopied(true)
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => setCopied(false), 1600)
      },
      () => { },
    )
  }
  return (
    <>
      <button type="button" className="ob-mail ob-mail-btn" onClick={onCopy} data-ob-reveal aria-label="Copy the npx command">
        openbridge.
      </button>
      <div className="ob-command" data-ob-reveal>
        <button type="button" className="ob-command-cta" onClick={onCopy}>
          {cmd}
        </button>
        <span className={"ob-copied ob-meta" + (copied ? " is-on" : "")} role="status" aria-live="polite">
          Copied!
        </span>
      </div>
    </>
  )
}

function CascadeRow() {
  const [flipped, setFlipped] = React.useState<Record<number, boolean>>({})
  return (
    <div className="ob-row" data-ob-reveal aria-hidden="true">
      {Array.from({ length: 22 }, (_, i) => {
        const forced = flipped[i]
        return (
          <button
            type="button"
            tabIndex={-1}
            key={i}
            className={"ob-sw ob-sw-s" + (forced === true ? " is-on" : forced === false ? " is-off" : "")}
            style={{ "--i": i } as React.CSSProperties}
            onClick={() => setFlipped((f) => ({ ...f, [i]: !(f[i] ?? true) }))}
          >
            <span className="ob-sw-knob" />
          </button>
        )
      })}
    </div>
  )
}

export default function OpenBridgeLanding({
  height = "100svh",
  word = "OPENBRIDGE",
  splitAt = 4,
  name = "openbridge",
  repo = "https://github.com/d-kavinraja/openbridge",
  className,
  style,
}: OpenBridgeLandingProps) {
  const rootRef = React.useRef(null as HTMLDivElement | null)
  const heroRef = React.useRef(null as HTMLElement | null)
  const [ready, setReady] = React.useState(false)
  const onReady = React.useCallback(() => setReady(true), [])

  // keep hero right card same height as left card on desktop row layout
  useIso(() => {
    const root = rootRef.current
    if (!root) return
    const h1 = root.querySelector(".ob-h1") as HTMLElement | null
    const side = root.querySelector(".ob-side") as HTMLElement | null
    const copy = root.querySelector(".ob-copy") as HTMLElement | null
    if (!h1 || !side || !copy) return
    const sync = () => {
      side.style.height = ""
      side.style.justifyContent = ""
      side.style.gap = ""
      if (getComputedStyle(copy).flexDirection !== "row") return
      const h = h1.getBoundingClientRect().height
      const natural = side.getBoundingClientRect().height
      if (h <= 0) return
      if (natural <= h + 8) {
        side.style.height = h + "px"
        side.style.justifyContent = "space-between"
        side.style.gap = "0px"
      }
    }
    const ro = new ResizeObserver(() => sync())
    ro.observe(h1)
    ro.observe(side)
    window.addEventListener("resize", sync)
    const fonts = (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts
    if (fonts) fonts.ready.then(() => sync())
    sync()
    return () => {
      ro.disconnect()
      window.removeEventListener("resize", sync)
    }
  }, [])

  // reveal sections as they arrive
  useIso(() => {
    const root = rootRef.current
    if (!root) return
    const els = Array.from(root.querySelectorAll("[data-ob-reveal]"))
    if (reduced() || !("IntersectionObserver" in window)) {
      els.forEach((el) => el.classList.add("is-in"))
      return
    }
    const io = new IntersectionObserver(
      (es) => {
        for (const e of es)
          if (e.isIntersecting) {
            e.target.classList.add("is-in")
            io.unobserve(e.target)
          }
      },
      { rootMargin: "0px 0px -12% 0px" },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [])

  // the steps unfold and switch on with scroll (damped, so a fling still reads)
  React.useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const rows = Array.from(root.querySelectorAll(".ob-step")) as HTMLElement[]
    const cur = rows.map(() => 0)
    const shown = rows.map(() => 0)
    const still = reduced()
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const vh = window.innerHeight
      rows.forEach((row, i) => {
        const b = row.getBoundingClientRect()
        if (b.top > vh * 1.5 && cur[i] === 0) return
        const target = stepProgress(b.top, vh)
        let next = still ? target : damp(cur[i], target, dt, 0.45)
        if (Math.abs(next - target) < 0.002) next = target
        cur[i] = next
        // write only real changes; the snap above guarantees the last write is the target itself
        if (Math.abs(next - shown[i]) > 0.0005 || (next === target && shown[i] !== target)) {
          shown[i] = next
          row.style.setProperty("--p", next.toFixed(4))
        }
      })
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  const vars = {
    "--ob-display": DISPLAY,
    "--ob-sans": SANS,
    "--ob-mono": MONO,
    ...style,
  } as React.CSSProperties

  return (
    <div ref={rootRef} className={"ob-root" + (ready ? " is-ready" : "") + (className ? " " + className : "")} style={vars}>
      <a className="ob-skip" href="#main">Skip to content</a>

      <section ref={heroRef} className="ob-hero" style={{ minHeight: height }} id="top">
        <Board hostRef={heroRef} word={word} splitAt={splitAt} armed={true} onReady={onReady} />
        <header className="ob-head">
          <a className="ob-logo ob-in" href="#top" aria-label="openbridge home" data-quiet style={{ "--d": "0s" } as React.CSSProperties}>
            <img className="ob-logo-img" src={logoWhiteUrl} alt="openbridge" width="1200" height="360" decoding="async" />
          </a>
          <nav className="ob-nav ob-in" aria-label="Sections" data-quiet style={{ "--d": "0.05s" } as React.CSSProperties}>
            <a href="#capabilities">Capabilities</a>
            <a href="#bridge">How it works</a>
            <a href="#cli">CLI</a>
            <a href="#install">Install</a>
            <a href={repo} target="_blank" rel="noreferrer">
              GitHub
            </a>
          </nav>
        </header>
        <div className="ob-copy">
          <h1 className="ob-h1" data-quiet>
            <span className="ob-vh">{name}, </span>
            <span className="ob-line ob-in" style={{ "--d": "0.1s" } as React.CSSProperties}>
              Your OpenCode models.
            </span>
            <span className="ob-line ob-in" style={{ "--d": "0.2s" } as React.CSSProperties}>
              Inside Claude Code.
            </span>
          </h1>
          <div className="ob-side" data-quiet>
            <p className="ob-lede ob-in" style={{ "--d": "0.15s" } as React.CSSProperties}>
              Run OpenCode models in Claude Code directly (including free models) and connected providers. OpenBridge is a free, open-source local gateway that starts a short-lived proxy, points Claude Code.
            </p>
            <div className="ob-hero-actions ob-in" style={{ "--d": "0.2s" } as React.CSSProperties}>
              <a className="ob-cta" href="#install">
                Get started
              </a>
              <a className="ob-ghost" href={repo} target="_blank" rel="noreferrer">
                View on GitHub
              </a>
            </div>
          </div>
        </div>
      </section>

      <main className="ob-page" id="main" tabIndex={-1}>
        <section className="ob-work" id="capabilities" aria-label="Capabilities">
          <article className="ob-project" data-ob-reveal>
            <div className="ob-ptext">
              <p className="ob-meta ob-kicker">01 · Architecture · Local Gateway</p>
              <h2 className="ob-h2">A local bridge that answers in one command.</h2>
              <p className="ob-body">Claude Code talks to an ephemeral 127.0.0.1 proxy; the proxy translates, routes and streams to the providers OpenCode already knows. Run it.</p>
            </div>
            <GatewaySpecimen />
          </article>

          <article className="ob-project is-flip" data-ob-reveal>
            <div className="ob-ptext">
              <p className="ob-meta ob-kicker">02 · Routing · Per-Session Isolation</p>
              <h2 className="ob-h2">Every terminal session keeps its own model.</h2>
              <p className="ob-body">Switch models in Session A and Session B independently: each pick is pinned per Claude Code session id, so neither overwrites the other. Try both.</p>
            </div>
            <SessionsSpecimen />
          </article>

          <article className="ob-project" data-ob-reveal>
            <div className="ob-ptext">
              <p className="ob-meta ob-kicker">03 · Resilience · Silent Failover</p>
              <h2 className="ob-h2">Expired keys fail over without breaking the TUI.</h2>
              <p className="ob-body">A 401 or 403 marks that provider invalid for the process, reroutes the request, and heals the stale pin. Background calls buffer (free lane, then opencode serve), so stderr never corrupts the TUI.</p>
            </div>
            <FailoverSpecimen />
          </article>

        </section>

        <section className="ob-compare" id="compare" aria-labelledby="ob-compare-h" data-ob-reveal>
          <h2 className="ob-h2 ob-process-h" id="ob-compare-h">OpenBridge vs. a static Claude Code proxy</h2>
          <div className="ob-compare-wrap">
            <table className="ob-compare-table">
              <thead>
                <tr>
                  <th scope="col">Capability</th>
                  <th scope="col">OpenBridge</th>
                  <th scope="col">Claude Code with a hand-set <code>ANTHROPIC_BASE_URL</code></th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Live <code>/model</code> catalog</th>
                  <td>Shows models from OpenCode-connected providers (including free models) through a local proxy.</td>
                  <td>No local proxy serving an OpenCode-backed model catalog.</td>
                </tr>
                <tr>
                  <th scope="row">Per-session model pinning</th>
                  <td>Each Claude Code session keeps its own <code>/model</code> selection.</td>
                  <td>Model choice is usually shared/global through environment or static config.</td>
                </tr>
                <tr>
                  <th scope="row">Auth failure handling</th>
                  <td>On 401/403, marks the provider invalid, reroutes, and heals the stale session pin.</td>
                  <td>Manual endpoint, key, or model reconfiguration is required.</td>
                </tr>
                <tr>
                  <th scope="row">Lifecycle</th>
                  <td>Ephemeral local gateway on <code>127.0.0.1</code>; starts and stops with Claude Code.</td>
                  <td>Static URL or separately managed proxy process.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="ob-process" id="bridge" aria-labelledby="ob-process-h">
          <h2 className="ob-h2 ob-process-h" id="ob-process-h" data-ob-reveal>
            From prompt to answer, then back to nothing.
          </h2>
          <ol className="ob-steps">
            {STEPS_COPY.map(([t, d], i) => (
              <li className="ob-step" key={t} style={{ "--p": 0 } as React.CSSProperties}>
                <span className="ob-sw" aria-hidden="true">
                  <span className="ob-sw-knob" />
                </span>
                <span className="ob-num ob-meta">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="ob-step-t">{t}</h3>
                <p className="ob-step-d ob-body">{d}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="ob-cli" id="cli" aria-labelledby="ob-cli-h">
          <h2 className="ob-h2 ob-process-h" id="ob-cli-h" data-ob-reveal>
            Every flag, one command away.
          </h2>
          <div className="ob-duo">
            <article className="ob-panel" data-ob-reveal>
              <header className="ob-panel-head">
                <h3 className="ob-panel-title">CLI Commands &amp; Flags</h3>
                <p className="ob-meta">Control OpenBridge directly from your terminal</p>
              </header>
              {CLI_ROWS.map(([cmd, desc]) => (
                <div className="ob-prow" key={cmd}>
                  <span className="ob-prow-desc">{desc}</span>
                  <span className="ob-prow-line">
                    <code>{cmd}</code>
                    <CopyButton text={cmd} />
                  </span>
                </div>
              ))}
              <p className="ob-callout ob-meta">
                Flags before <code>claude</code> configure OpenBridge; everything after <code>claude</code> passes directly to Claude Code. <code>-p</code> means <code>--provider</code> before it and print mode after it.
              </p>
            </article>

            <article className="ob-panel" data-ob-reveal>
              <header className="ob-panel-head">
                <h3 className="ob-panel-title">Installation &amp; Lifecycle</h3>
                <p className="ob-meta">Run instantly via GitHub or manage a local install</p>
              </header>
              {INSTALL_ROWS.map(([label, cmd]) => (
                <div className="ob-prow" key={label}>
                  <span className="ob-prow-desc">{label}</span>
                  <span className="ob-prow-line">
                    <code>{cmd}</code>
                    <CopyButton text={cmd} />
                  </span>
                </div>
              ))}
            </article>
          </div>

          <nav className="ob-doclinks" aria-label="Documentation" data-ob-reveal>
            <a href={repo + "/blob/main/docs/installation.md"} target="_blank" rel="noreferrer">Claude Code + OpenCode installation guide ↗</a>
            <a href={repo + "/blob/main/docs/architecture.md"} target="_blank" rel="noreferrer">OpenBridge local gateway architecture ↗</a>
            <a href={repo + "/blob/main/docs/troubleshooting.md"} target="_blank" rel="noreferrer">OpenBridge troubleshooting guide ↗</a>
            <a href={repo} target="_blank" rel="noreferrer">OpenBridge on GitHub ↗</a>
          </nav>
        </section>

        <section className="ob-faq-sec" id="faq" aria-labelledby="ob-faq-h">
          <h2 className="ob-h2 ob-process-h" id="ob-faq-h" data-ob-reveal>OpenBridge FAQ</h2>
          <div className="ob-faq" data-ob-reveal>
            {FAQ.map(({ q, a }) => (
              <details key={q}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="ob-contact" id="install" aria-labelledby="ob-contact-h">
          <h2 className="ob-h2" id="ob-contact-h" data-ob-reveal>
            Ready to bridge every OpenCode provider and connector into Claude Code?
          </h2>
          <p className="ob-meta ob-contact-meta" data-ob-reveal>
            Node.js 20+ · <code>opencode auth login</code> · Claude Code CLI
          </p>
          <ClosingCta />
          <CascadeRow />
        </section>
      </main>

      <footer className="ob-foot">
        <span className="ob-meta">© 2026 openbridge contributors · MIT</span>
        <nav className="ob-foot-nav ob-meta" aria-label="Footer">
          <a href="#bridge">How it works</a>
          <a href="#cli">CLI</a>
          <a href={repo + "/blob/main/docs/installation.md"} target="_blank" rel="noreferrer">Installation</a>
          <a href={repo} target="_blank" rel="noreferrer">GitHub</a>
          <a href="#top">Back to top</a>
        </nav>
      </footer>
    </div>
  )
}

