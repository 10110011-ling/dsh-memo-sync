/**
 * Client half of dsh-memo-sync: a 「星图」 tab in the conversation view.
 * Data comes from the host route GET /api/memo-star/data (read-only, no model calls).
 */
window.__ModuleLoader__.load({
  id: 'dsh-memo-sync',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const SHELL = { core: 1.0, insight: 1.28, fact: 1.55, skill: 2.1, daily: 2.65, emotion: 3.15 };
    const LABELS = { core: '不常变', insight: '认识', fact: '事实', skill: '方法', daily: '当天', emotion: '情绪' };

    // 右侧栏集成：优先把正文送进官方 sidebar 的 tab；拿不到服务就退回 tab 内面板
    const sidebar = { open: null, ctx: null };
    function resolveSidebar() {
      const ctx = sidebar.ctx;
      if (!ctx) return null;
      const right = typeof ctx.get === 'function' ? ctx.get('sidebarRight') || ctx.sidebarRight : ctx.sidebarRight;
      if (right && typeof right.openTab === 'function') {
        sidebar.open = (kind) => {
          try {
            right.openTab(kind);
          } catch (e) {
            return false;
          }
          return true;
        };
      }
      return sidebar.open;
    }
    const pending = { id: '', line: 0, frag: null, listeners: new Set() };
    function setPending(id, line, frag) {
      pending.id = id;
      pending.line = Number(line) || 0;
      pending.frag = frag || null;
      pending.listeners.forEach((f) => f());
    }
    function subscribePending(f) {
      pending.listeners.add(f);
      return () => pending.listeners.delete(f);
    }

    function hash(s) {
      let x = 2166136261;
      for (let i = 0; i < s.length; i += 1) {
        x ^= s.charCodeAt(i);
        x = Math.imul(x, 16777619);
      }
      return ((x >>> 0) % 10000) / 10000;
    }

    function shellPos(i, total, r, seed) {
      const phi = Math.acos(1 - 2 * ((i + 0.5) / Math.max(1, total)));
      const theta = Math.PI * (1 + Math.sqrt(5)) * i + seed * 2.4;
      const jr = r * (0.94 + hash('r' + i + seed) * 0.12);
      return [jr * Math.sin(phi) * Math.cos(theta), jr * Math.cos(phi), jr * Math.sin(phi) * Math.sin(theta)];
    }

    function readTheme() {
      const css = (name, fallback) => {
        const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        return v || fallback;
      };
      return {
        text: css('--dsw-alias-label-primary', '#e6edf7'),
        muted: css('--dsw-alias-label-secondary', '#8fa2c0'),
        bg: css('--dsw-alias-bg-layer-1', '#0b1220'),
        border: css('--dsw-alias-border-l2', '#22344f'),
        brand: css('--dsw-alias-brand-primary', '#7fb2ff'),
      };
    }

    function useTheme() {
      const [theme, setTheme] = React.useState(readTheme);
      React.useEffect(() => {
        const update = () => setTheme(readTheme());
        let mo = null;
        try {
          mo = new MutationObserver(update);
          mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
        } catch (e) {}
        const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
        if (mq && mq.addEventListener) mq.addEventListener('change', update);
        return () => {
          if (mo) mo.disconnect();
          if (mq && mq.removeEventListener) mq.removeEventListener('change', update);
        };
      }, []);
      return theme;
    }

    function EntryPane() {
      const theme = useTheme();
      const [state, setState] = React.useState(null);
      const [error, setError] = React.useState('');
      const [copied, setCopied] = React.useState(false);

      const load = React.useCallback(() => {
        const id = pending.id;
        if (!id) {
          setState(null);
          setError('');
          return;
        }
        setState({ id, title: id, loading: true, line: pending.line });
        setError('');
        fetch('/api/memo-star/entry?id=' + encodeURIComponent(id) + (pending.line ? '&line=' + pending.line : ''), { cache: 'no-store' })
          .then((r) => r.json())
          .then((d) => {
            if (d && d.ok) setState(d);
            else setError((d && d.error) === 'private' ? '私密条目：界面上不显示正文' : (d && d.error) || '读不到这个文件');
          })
          .catch((e) => setError(String((e && e.message) || e)));
      }, []);

      React.useEffect(() => {
        load();
        return subscribePending(load);
      }, [load]);

      const preRef = React.useRef(null);
      React.useEffect(() => {
        const el = preRef.current;
        const line = Number((state && state.line) || pending.line) || 0;
        if (el && line > 0 && !pending.frag) {
          const lh = 11.5 * 1.65;
          el.scrollTop = Math.max(0, (line - 3) * lh);
        }
      }, [state]);

      const copy = () => {
        try {
          navigator.clipboard.writeText((state && state.path) || pending.id);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        } catch (e) {}
      };

      const btn = {
        font: 'inherit',
        fontSize: 11,
        color: theme.muted,
        background: 'transparent',
        border: '1px solid ' + theme.border,
        borderRadius: 6,
        padding: '2px 8px',
        cursor: 'pointer',
      };

      if (!state && !error) {
        return h('div', { style: { padding: 14, fontSize: 12, color: theme.muted } }, '在星图里双击一颗星，这里显示它的正文。');
      }
      // 从卫星进来时只显示那一条片段（按行号切片），并给出片段索引
      const frag = pending.frag;
      const sliceFrag = () => {
        const body = String((state && state.body) || '');
        const line = Number((state && state.line) || pending.line) || 0;
        if (!line) return body;
        const lines = body.split('\n');
        const i = Math.max(0, line - 1);
        const next = Number(frag && frag.next) || 0;
        // 有下一条片段就切到它前面（标题片段能带上后面的正文），否则切到下一个空行
        let j = next > line ? next - 1 : i + 1;
        if (next <= line) {
          while (j < lines.length && lines[j].trim() !== '') j += 1;
        }
        return lines.slice(i, Math.min(j, lines.length)).join('\n').trim();
      };
      const shownBody = error ? error : frag ? sliceFrag() : ((state && state.body) || '读取中…');
      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 8, height: '100%', padding: 10 } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'flex-start', gap: 6, flexShrink: 0 } },
          h(
            'div',
            { style: { flex: 1, minWidth: 0 } },
            h(
              'div',
              { style: { fontSize: 13, fontWeight: 600, color: theme.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } },
              (state && state.title) || pending.id,
            ),
            h(
              'div',
              { style: { fontSize: 10.5, color: theme.muted, marginTop: 2 } },
              frag
                ? '片段 #' + (frag.k || '?') + (frag.total ? ' / 共 ' + frag.total + ' 条' : '') + ' · 主题「' + ((state && state.title) || pending.id) + '」'
                : (state && state.line ? '第 ' + state.line + ' 行 · ' : '') + ((state && state.path) || ''),
            ),
          ),
          frag
            ? h('button', { onClick: () => setPending(pending.id, pending.line, null), style: btn }, '看整条')
            : null,
          h('button', { onClick: copy, style: btn }, copied ? '已复制' : '复制路径'),
        ),
        h(
          'pre',
          {
            ref: preRef,
            style: {
              flex: 1,
              margin: 0,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              fontSize: 11.5,
              lineHeight: 1.65,
              color: theme.text,
              fontFamily: 'ui-monospace, Consolas, "Microsoft YaHei", monospace',
            },
          },
          shownBody,
        ),
      );
    }

    function Star3D(props) {
      const theme = useTheme();
      const hideLabelsRef = React.useRef(Boolean(props && props.hideNames));
      React.useEffect(() => { hideLabelsRef.current = Boolean(props && props.hideNames); }, [props && props.hideNames]);
      const hideLabels = () => hideLabelsRef.current;
      const canvasRef = React.useRef(null);
      const focusRef = React.useRef(null); // 当前聚焦的主星 id；null = 全景
      const wrapRef = React.useRef(null);
      const [data, setData] = React.useState(null);
      const [error, setError] = React.useState('');
      const [tick, setTick] = React.useState(0);
      const sigRef = React.useRef('');
      const [entry, setEntry] = React.useState(null);
      const [preview, setPreview] = React.useState(null);
      const [hint, setHint] = React.useState('');
      const [copied, setCopied] = React.useState(false);

      React.useEffect(() => {
        let alive = true;
        fetch('/api/memo-star/data', { cache: 'no-store' })
          .then((r) => {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
          })
          .then((d) => {
            if (!alive) return;
            // 只有内容真的变了才换数据：否则每 60 秒重建一次场景，视角会被重置
            const sig = JSON.stringify(d);
            if (sig === sigRef.current) return;
            sigRef.current = sig;
            setData(d);
          })
          .catch((e) => alive && setError(String((e && e.message) || e)));
        return () => {
          alive = false;
        };
      }, [tick]);

      React.useEffect(() => {
        const id = setInterval(() => setTick((n) => n + 1), 60_000);
        return () => clearInterval(id);
      }, []);


      React.useEffect(() => {
        const canvas = canvasRef.current;
        const wrap = wrapRef.current;
        if (!canvas || !wrap || !data) return;
        const ctx = canvas.getContext('2d');
        const nodes = data.nodes || [];
        const byLayer = {};
        nodes.forEach((n) => {
          (byLayer[n.layer] = byLayer[n.layer] || []).push(n);
        });
        const pts = [];
        Object.keys(byLayer).forEach((layer) => {
          const list = byLayer[layer];
          const r = SHELL[layer] || 3.6;
          list.sort((a, b) => String(a.id).localeCompare(String(b.id), 'zh'));
          list.forEach((n, i) => {
            n.pos = shellPos(i, list.length, r, n.seed || hash(String(n.id)));
            n.color = (data.palette[layer] && data.palette[layer].color) || '#8b93a7';
            pts.push(n);
          });
        });

        // ---- 力导向布局：共享关键词互相吸引、彼此排斥，层只给一点向心偏置 ----
        // 观感关键：不再是把点摆在球壳上，而是让它们自己「结团」。
        (() => {
          const list = pts;
          const idx = new Map(list.map((p, i) => [p.id, i]));
          const pos = list.map((p) => p.pos.slice());
          const vel = list.map(() => [0, 0, 0]);
          const N = list.length;
          const shellOf = (p) => (SHELL[p.layer] || 3.6) / 3.15;
          const edges = (data.edges || []).filter((e) => idx.has(e.a) && idx.has(e.b));
          for (let it = 0; it < 240; it += 1) {
            for (let i = 0; i < N; i += 1) {
              for (let j = i + 1; j < N; j += 1) {
                let dx = pos[i][0] - pos[j][0];
                let dy = pos[i][1] - pos[j][1];
                let dz = pos[i][2] - pos[j][2];
                let d2 = dx * dx + dy * dy + dz * dz;
                if (d2 < 1e-5) {
                  dx = 0.001 * (i - j); dy = 0.0007 * (i + j); dz = 0.0005;
                  d2 = dx * dx + dy * dy + dz * dz;
                }
                const d = Math.sqrt(d2);
                const k = 0.05 / (d2 * d);
                vel[i][0] += dx * k; vel[i][1] += dy * k; vel[i][2] += dz * k;
                vel[j][0] -= dx * k; vel[j][1] -= dy * k; vel[j][2] -= dz * k;
              }
            }
            for (const e of edges) {
              const i = idx.get(e.a);
              const j = idx.get(e.b);
              let dx = pos[j][0] - pos[i][0];
              let dy = pos[j][1] - pos[i][1];
              let dz = pos[j][2] - pos[i][2];
              const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-3;
              const want = 0.40 / (1 + Math.min(6, e.w || 1) * 0.55);
              const k = ((d - want) * 0.30) / d;
              vel[i][0] += dx * k; vel[i][1] += dy * k; vel[i][2] += dz * k;
              vel[j][0] -= dx * k; vel[j][1] -= dy * k; vel[j][2] -= dz * k;
            }
            for (let i = 0; i < N; i += 1) {
              const rr = Math.hypot(pos[i][0], pos[i][1], pos[i][2]) || 1e-3;
              const g = (shellOf(list[i]) - rr) * 0.10;
              vel[i][0] += (pos[i][0] / rr) * g;
              vel[i][1] += (pos[i][1] / rr) * g;
              vel[i][2] += (pos[i][2] / rr) * g;
            }
            for (let i = 0; i < N; i += 1) {
              for (let k = 0; k < 3; k += 1) {
                vel[i][k] *= 0.5;
                let v = pos[i][k] + vel[i][k];
                if (v > 1.35) v = 1.35;
                if (v < -1.35) v = -1.35;
                pos[i][k] = v;
              }
            }
          }
          // 归一化：最外层贴到 1.0，保证不出画面
          let maxR = 0;
          for (const p of pos) maxR = Math.max(maxR, Math.hypot(p[0], p[1], p[2]));
          const scale = maxR > 1.15 ? 1.15 / maxR : 1;
          list.forEach((p, i) => { p.pos = [pos[i][0] * scale, pos[i][1] * scale, pos[i][2] * scale]; });
        })();

        // ---- 粒子星云：每颗主题星自己就是一小团云（这才是视频里那种「结团」观感）----
        const motes = [];
        (() => {
          const hex2rgb = (c) => {
            const h = String(c || '').replace('#', '');
            const s = h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h;
            const v = parseInt(s, 16) || 0x8899aa;
            return ((v >> 16) & 255) + ',' + ((v >> 8) & 255) + ',' + (v & 255);
          };
          pts.forEach((host) => {
            const tri = hex2rgb(host.color || '#8b93a7');
            const spread = 0.055 + Math.min(0.05, (host.deg || 0) * 0.006);
            const n = 80 + Math.min(40, Math.round((host.bytes || 0) / 700));
            for (let i = 0; i < n; i += 1) {
              const g1 = (hash(host.id + ':a' + i) + hash(host.id + ':b' + i) - 1) * spread;
              const g2 = (hash(host.id + ':c' + i) + hash(host.id + ':d' + i) - 1) * spread;
              const g3 = (hash(host.id + ':e' + i) + hash(host.id + ':f' + i) - 1) * spread;
              motes.push({
                tri,
                size: 1.2 + hash(host.id + ':s' + i) * 1.4,
                ph: hash(host.id + ':p' + i) * 6.283,
                pos: [host.pos[0] + g1, host.pos[1] + g2, host.pos[2] + g3],
              });
            }
          });
          // 远处一点稀薄星尘，避免只有团没有「海」
          Object.keys(byLayer).forEach((layer) => {
            const list = byLayer[layer];
            if (!list.length) return;
            const tri = hex2rgb((data.palette[layer] && data.palette[layer].color) || '#8b93a7');
            for (let i = 0; i < 90; i += 1) {
              const host = list[i % list.length];
              motes.push({
                tri,
                size: 0.7 + hash(layer + ':ds' + i) * 1.1,
                ph: hash(layer + ':dp' + i) * 6.283,
                pos: [
                  host.pos[0] + (hash(layer + ':dx' + i) - 0.5) * 0.75,
                  host.pos[1] + (hash(layer + ':dy' + i) - 0.5) * 0.75,
                  host.pos[2] + (hash(layer + ':dz' + i) - 0.5) * 0.75,
                ],
              });
            }
          });
        })();
        const byId = {};
        pts.forEach((p) => {
          byId[p.id] = p;
        });
        const links = (data.edges || []).filter((e) => byId[e.a] && byId[e.b]);
        // 片段 = 绕主星的卫星：每个主题一圈，环上相邻的卫星彼此连成星链
        const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
        const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        const chains = [];
        const byHub = new Map();
        (data.fragments || []).forEach((f) => {
          const hub = byId[f.entryId];
          if (!hub) return;
          if (!byHub.has(hub.id)) byHub.set(hub.id, { hub, items: [] });
          byHub.get(hub.id).items.push(f);
        });
        for (const { hub, items } of byHub.values()) {
          items.sort((a, b) => (Number(a.line) || 0) - (Number(b.line) || 0) || String(a.id).localeCompare(String(b.id)));
          const n = items.length;
          const radial = norm(hub.pos);
          let u0 = cross(radial, [0, 1, 0]);
          if (Math.hypot(u0[0], u0[1], u0[2]) < 1e-4) u0 = cross(radial, [1, 0, 0]);
          u0 = norm(u0);
          const v0 = norm(cross(radial, u0));
          const seed = hash(hub.id + ':ring');
          // 星环：片段按数量分成 1–3 圈，各自半径与倾角不同
          const ringCount = n <= 9 ? 1 : n <= 22 ? 2 : 3;
          const per = Math.ceil(n / ringCount);
          for (let ri = 0; ri < ringCount; ri += 1) {
            const chunk = items.slice(ri * per, (ri + 1) * per);
            if (!chunk.length) continue;
            const tilt = 0.55 + ri * 0.62;
            const ct = Math.cos(tilt);
            const st = Math.sin(tilt);
            const vTilt = norm([v0[0] * ct + radial[0] * st, v0[1] * ct + radial[1] * st, v0[2] * ct + radial[2] * st]);
            const r0 = (0.085 + ri * 0.055) * (0.92 + 0.08 * Math.min(1, chunk.length / 12));
            const placed = chunk.map((f, i) => {
              const t = (i / Math.max(1, chunk.length)) * Math.PI * 2 + seed * 6.2832 + ri * 1.1;
              const wob = (hash(f.id + ':n') - 0.5) * 0.02;
              const p = {
                id: f.id, kind: 'frag', entryId: f.entryId, entryTitle: f.entryTitle,
                label: f.label, line: f.line, layer: f.layer, frag: f,
                color: (data.palette[f.layer] && data.palette[f.layer].color) || hub.color,
                hubId: hub.id,
                ring: { u: u0, v: vTilt, radial, r: r0 * (0.96 + 0.08 * hash(f.id + ':r')), wob, angle: t, phase: seed * 6.2832 },
                pos: [
                  hub.pos[0] + (Math.cos(t) * u0[0] + Math.sin(t) * vTilt[0]) * r0 + radial[0] * wob,
                  hub.pos[1] + (Math.cos(t) * u0[1] + Math.sin(t) * vTilt[1]) * r0 + radial[1] * wob,
                  hub.pos[2] + (Math.cos(t) * u0[2] + Math.sin(t) * vTilt[2]) * r0 + radial[2] * wob,
                ],
              };
              pts.push(p);
              return p;
            });
            chains.push({ hub, items: placed, ring: { u: u0, v: vTilt, radial, r0 } });
          }
        }

        let W = 0;
        let H = 0;
        let DPR = 1;
        let R = 260;
        let yaw = -0.6;
        let pitch = 0.22;
        let zoom = 1;
        let hover = null;
        let savedCam = null;
        let focusCam = null; // 聚焦时锁定的视线，防止任何旋转把主星带离中心
        let drag = null;
        let spin = true;
        let raf = 0;
        let last = 0;
        let dust = null;
        let isVisible = () => true;
        let orbitTarget = null; // 聚焦时相机绕这颗主题星转
        let spikeGeo = null;
        let polyGeo = null;
        let rhomboGeo = null;

        const resize = () => {
          DPR = Math.min(2, window.devicePixelRatio || 1);
          W = wrap.clientWidth || 600;
          H = wrap.clientHeight || 420;
          canvas.width = W * DPR;
          canvas.height = H * DPR;
          canvas.style.width = W + 'px';
          canvas.style.height = H + 'px';
          ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
          R = Math.min(W, H) * 0.42;
        };
        const obs = new ResizeObserver(resize);
        obs.observe(wrap);
        resize();

        const project = (p) => {
          // 聚焦时把主星当成原点：这样拖拽就是在绕着它转，它永远在画面中心
          const px = orbitTarget ? p[0] - orbitTarget[0] : p[0];
          const py = orbitTarget ? p[1] - orbitTarget[1] : p[1];
          const pz = orbitTarget ? p[2] - orbitTarget[2] : p[2];
          const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
          const x1 = px * cy - pz * sy;
          const z1 = px * sy + pz * cy;
          const y1 = py * cp - z1 * sp;
          const z2 = py * sp + z1 * cp;
          const d = 1 / (1 + (z2 + 4.2) / 8.6);
          return { x: W / 2 + x1 * R * zoom * d, y: H / 2 + y1 * R * zoom * d, z: z2, d };
        };

        // 卫星沿环运动：frag 的 pos 每帧重算，拾取和星链也跟着走
        const satPosAt = (p, ms) => {
          const ring = p.ring;
          const hub = byId[p.hubId];
          if (!ring || !hub) return p.pos;
          const a = ring.angle + ring.phase + ms * 0.00016;
          return [
            hub.pos[0] + (Math.cos(a) * ring.u[0] + Math.sin(a) * ring.v[0]) * ring.r + ring.radial[0] * ring.wob,
            hub.pos[1] + (Math.cos(a) * ring.u[1] + Math.sin(a) * ring.v[1]) * ring.r + ring.radial[1] * ring.wob,
            hub.pos[2] + (Math.cos(a) * ring.u[2] + Math.sin(a) * ring.v[2]) * ring.r + ring.radial[2] * ring.wob,
          ];
        };

        const draw = () => {
          const now = performance.now();
          const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
          last = now;
          if (spin && !drag && !focusRef.current) yaw += dt * 0.16;

          ctx.clearRect(0, 0, W, H);

          // 深空底：画布保持透明，壁纸/面板底色从下面透上来。
          // STAR_SCRIM = 0 全透；调到 0.4~0.6 会给一层很淡的暗雾（星点更清楚，但会挡壁纸）。
          const STAR_SCRIM = 0;
          const hexOf = (c) => String(c || '').replace('#', '');
          const lumOf = (c) => { const h = hexOf(c); if (h.length < 6) return 255; const v = parseInt(h, 16); return ((v >> 16) & 255) * 0.299 + ((v >> 8) & 255) * 0.587 + (v & 255) * 0.114; };
          const dark = lumOf(theme.bg) < 128;
          if (dark) {
            if (STAR_SCRIM > 0) {
              const bgc = ctx.createRadialGradient(W * 0.5, H * 0.46, 0, W * 0.5, H * 0.5, Math.max(W, H) * 0.82);
              const a = (v) => (v * STAR_SCRIM).toFixed(3);
              bgc.addColorStop(0, 'rgba(11,21,36,' + a(0.9) + ')');
              bgc.addColorStop(0.42, 'rgba(6,11,21,' + a(0.8) + ')');
              bgc.addColorStop(1, 'rgba(1,3,10,' + a(0.7) + ')');
              ctx.fillStyle = bgc;
              ctx.fillRect(0, 0, W, H);
            }
            // 星云：按层染色的同心薄雾
            const pal = (data && data.palette) || {};
            ['core', 'fact', 'skill', 'daily', 'emotion'].forEach((k, i) => {
              const st = pal[k];
              if (!st || !st.color) return;
              const rr = R * (0.42 + i * 0.22) * (1 + 0.02 * Math.sin(now / 4200 + i * 1.7));
              const rgbs = hexOf(st.color);
              const v = parseInt(rgbs.length === 3 ? rgbs[0] + rgbs[0] + rgbs[1] + rgbs[1] + rgbs[2] + rgbs[2] : rgbs, 16);
              const tri = ((v >> 16) & 255) + ',' + ((v >> 8) & 255) + ',' + (v & 255);
              const ng = ctx.createRadialGradient(W / 2, H / 2, rr * 0.08, W / 2, H / 2, rr);
              ng.addColorStop(0, 'rgba(' + tri + ',0.12)');
              ng.addColorStop(0.55, 'rgba(' + tri + ',0.04)');
              ng.addColorStop(1, 'rgba(0,0,0,0)');
              ctx.fillStyle = ng;
              ctx.beginPath();
              ctx.arc(W / 2, H / 2, rr, 0, Math.PI * 2);
              ctx.fill();
            });
            // 尘埃：极轻的视差碎星
            if (!dust) {
              dust = [];
              for (let i = 0; i < 260; i += 1) dust.push([Math.random(), Math.random(), 0.3 + Math.random(), Math.random() * 6.283]);
            }
            for (const d of dust) {
              ctx.fillStyle = 'rgba(198,220,255,' + (0.04 + d[2] * 0.1).toFixed(3) + ')';
              ctx.fillRect(d[0] * W + Math.sin(yaw * 0.35 + d[3]) * 8, d[1] * H + Math.cos(yaw * 0.25 + d[3]) * 5, d[2], d[2]);
            }
          }

          for (const p of pts) if (p.kind === 'frag') p.pos = satPosAt(p, now);

          isVisible = () => true;
          const proj = pts.map((p) => {
            const s = project(p.pos);
            s.n = p;
            return s;
          });
          proj.sort((a, b) => a.z - b.z);

          // 星云光晕：枢纽星背后的大团柔光，先铺一层底子
          for (const p of pts) {
            if (p.kind === 'frag' || (p.deg || 0) < 3) continue;
            const q = project(p.pos);
            const rr = Math.max(30, R * 0.34 * q.d);
            const gg = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, rr);
            gg.addColorStop(0, 'rgba(120,170,240,0.10)');
            gg.addColorStop(0.45, 'rgba(90,140,220,0.05)');
            gg.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = gg;
            ctx.beginPath();
            ctx.arc(q.x, q.y, rr, 0, Math.PI * 2);
            ctx.fill();
          }

          // 粒子星云：主题星周围的微尘，随场景旋转、缓慢呼吸
          for (const m of motes) {
            const q = project(m.pos);
            const a = (0.34 + 0.16 * Math.sin(now / 2400 + m.ph)) * Math.min(1, Math.max(0, q.d) * 1.3);
            ctx.fillStyle = 'rgba(' + m.tri + ',' + a.toFixed(3) + ')';
            ctx.fillRect(q.x, q.y, m.size, m.size);
          }

          // 中心恒星：代表 DSH，是整张记忆星图的锚点；聚焦某颗主题星时让位
          if (!focusRef.current) {
            const sun = project([0, 0, 0]);
            const sunR = Math.max(24, Math.min(W, H) * 0.075);
            const pulse = 0.86 + 0.14 * Math.sin(now / 750);
            const glow = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, sunR * 2.4);
            glow.addColorStop(0, 'rgba(255,236,180,0.55)');
            glow.addColorStop(0.35, 'rgba(255,200,95,0.22)');
            glow.addColorStop(0.7, 'rgba(255,165,60,0.07)');
            glow.addColorStop(1, 'rgba(255,150,40,0)');
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(sun.x, sun.y, sunR * 2.4, 0, Math.PI * 2);
            ctx.fill();
            // 五复合正四面体：5 个正四面体共用一个正十二面体的 20 个顶点，
            // 只看线框就是纸模那种「星刺球」——本质是 5 组互穿的三角面。
            const cyw = Math.cos(yaw), syw = Math.sin(yaw);
            const cpt = Math.cos(pitch), spt = Math.sin(pitch);
            const spinT = -now / 3200; // 记忆恒星反向自转
            const PHIQ = 1.6180339887;
            if (!spikeGeo) {
              const DV = [];
              for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) DV.push([sx, sy, sz]);
              for (const sg of [-1, 1]) for (const tg of [-1, 1]) {
                DV.push([0, sg / PHIQ, tg * PHIQ], [sg / PHIQ, tg * PHIQ, 0], [sg * PHIQ, 0, tg / PHIQ]);
              }
              const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
              const tets = [];
              for (let i = 0; i < DV.length; i += 1) for (let j = i + 1; j < DV.length; j += 1) for (let k = j + 1; k < DV.length; k += 1) for (let m = k + 1; m < DV.length; m += 1) {
                const L = dist(DV[i], DV[j]);
                if (dist(DV[i], DV[k]) - L > 1e-6 || dist(DV[i], DV[m]) - L > 1e-6) continue;
                if (dist(DV[j], DV[k]) - L > 1e-6 || dist(DV[j], DV[m]) - L > 1e-6) continue;
                if (dist(DV[k], DV[m]) - L > 1e-6) continue;
                if (Math.abs(dist(DV[i], DV[k]) - L) > 1e-6 || Math.abs(dist(DV[i], DV[m]) - L) > 1e-6) continue;
                if (Math.abs(dist(DV[j], DV[k]) - L) > 1e-6 || Math.abs(dist(DV[j], DV[m]) - L) > 1e-6) continue;
                if (Math.abs(dist(DV[k], DV[m]) - L) > 1e-6) continue;
                tets.push([i, j, k, m]);
              }
              const canon = (t) => {
                const pts = t.map((i) => DV[i]).slice().sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
                const b = pts[0], c = pts[1], d = pts[2], e = pts[3];
                const u = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
                const v = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
                const w = [e[0] - b[0], e[1] - b[1], e[2] - b[2]];
                return Math.sign(u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0]));
              };
              const g1 = tets.filter((t) => canon(t) > 0);
              const g2 = tets.filter((t) => canon(t) < 0);
              const pick5 = (g1.length >= g2.length ? g1 : g2).slice(0, 5);
              const PAIRS = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
              spikeGeo = [];
              for (const t of pick5) for (const pr2 of PAIRS) spikeGeo.push([DV[t[pr2[0]]], DV[t[pr2[1]]]]);
            }
            const RRAD = Math.hypot(1, 1, 1);
            const SC = sunR / RRAD;
            const prj = (v) => {
              const r0 = v[0] * Math.cos(spinT) - v[2] * Math.sin(spinT);
              const z0 = v[0] * Math.sin(spinT) + v[2] * Math.cos(spinT);
              const x1 = r0 * cyw - z0 * syw;
              const z1 = r0 * syw + z0 * cyw;
              const y1 = v[1] * cpt - z1 * spt;
              const z2 = v[1] * spt + z1 * cpt;
              const dd = 1 / (1 + (z2 + 0.4) / 2.4);
              return { x: sun.x + x1 * dd * SC, y: sun.y + y1 * dd * SC };
            };
            ctx.save();
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.shadowColor = 'rgba(255,205,110,0.85)';
            ctx.shadowBlur = 8 * pulse;
            ctx.strokeStyle = 'rgba(255,241,202,' + (0.8 * pulse).toFixed(2) + ')';
            ctx.lineWidth = 0.95;
            for (const seg2 of spikeGeo) {
              const q0 = prj(seg2[0]), q1 = prj(seg2[1]);
              ctx.beginPath(); ctx.moveTo(q0.x, q0.y); ctx.lineTo(q1.x, q1.y); ctx.stroke();
            }
            ctx.restore();

          }

          chains.forEach(({ hub, items, ring }) => {
            if (focusRef.current !== hub.id) return; // 全景不画，聚焦的主星才显示星环
            if (!ring) return;
            const ringPath = (rr) => {
              ctx.beginPath();
              for (let k = 0; k <= 72; k += 1) {
                const ang = (k / 72) * Math.PI * 2;
                const q = project([
                  hub.pos[0] + (Math.cos(ang) * ring.u[0] + Math.sin(ang) * ring.v[0]) * rr,
                  hub.pos[1] + (Math.cos(ang) * ring.u[1] + Math.sin(ang) * ring.v[1]) * rr,
                  hub.pos[2] + (Math.cos(ang) * ring.u[2] + Math.sin(ang) * ring.v[2]) * rr,
                ]);
                if (k === 0) ctx.moveTo(q.x, q.y);
                else ctx.lineTo(q.x, q.y);
              }
            };
            // 星环带：外宽内细两层，像土星环
            ctx.save();
            ctx.lineJoin = 'round';
            ctx.strokeStyle = 'rgba(150,195,255,0.05)';
            ctx.lineWidth = 16;
            ringPath(ring.r0);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(190,224,255,0.20)';
            ctx.lineWidth = 1.3;
            ringPath(ring.r0);
            ctx.stroke();
            ctx.restore();
          });

          if (!focusRef.current) {
            links.forEach((e) => {
              const a = proj.find((s) => s.n.id === e.a);
              const b = proj.find((s) => s.n.id === e.b);
              if (!a || !b) return;
              const dep = Math.min(a.d, b.d);
              const alpha = Math.min(0.42, 0.12 + e.w * 0.06) * dep;
              ctx.strokeStyle = 'rgba(118,168,240,' + alpha.toFixed(3) + ')';
              ctx.lineWidth = Math.max(0.5, e.w * 0.34 * dep);
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.stroke();
              for (let k = 1; k <= 5; k += 1) {
                const tt = k / 6;
                ctx.fillStyle = 'rgba(150,195,255,' + (0.16 * dep).toFixed(3) + ')';
                ctx.fillRect(a.x + (b.x - a.x) * tt, a.y + (b.y - a.y) * tt, 1.3, 1.3);
              }
            });
            // 信号：沿主题连线游走的微光点
            links.forEach((e, i) => {
              const a = proj.find((s) => s.n.id === e.a);
              const b = proj.find((s) => s.n.id === e.b);
              if (!a || !b) return;
              const t = (now * 0.00016 + i * 0.37) % 1;
              const q = project([
                a.n.pos[0] + (b.n.pos[0] - a.n.pos[0]) * t,
                a.n.pos[1] + (b.n.pos[1] - a.n.pos[1]) * t,
                a.n.pos[2] + (b.n.pos[2] - a.n.pos[2]) * t,
              ]);
              ctx.fillStyle = 'rgba(200,230,255,' + (0.34 * Math.min(a.d, b.d)).toFixed(3) + ')';
              ctx.beginPath();
              ctx.arc(q.x, q.y, 1.1, 0, Math.PI * 2);
              ctx.fill();
            });
          }

          proj.forEach((s) => {
            const n = s.n;
            if (n.kind === 'frag') {
              if (n.hubId !== focusRef.current) return;
              // 片段 = 星环上的小颗粒（星环本体由 chains 画）
              const satScale = Math.min(2.4, Math.max(1, zoom / 2.2));
              const dot = Math.max(1.2, (1.3 + 1.5 * s.d) * satScale * 0.72);
              // 粒子沿环的短拖尾
              for (let k = 1; k <= 2; k += 1) {
                const tt = project(satPosAt(n, now - k * 150));
                ctx.globalAlpha = 0.09 * (3 - k);
                ctx.fillStyle = n.color;
                ctx.beginPath();
                ctx.arc(tt.x, tt.y, dot * (1 - k * 0.22), 0, Math.PI * 2);
                ctx.fill();
              }
              ctx.save();
              ctx.shadowColor = n.color;
              ctx.shadowBlur = 6;
              ctx.fillStyle = n.color;
              ctx.globalAlpha = Math.min(0.98, 0.5 + s.d * 0.5);
              ctx.beginPath();
              ctx.arc(s.x, s.y, dot, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
              ctx.fillStyle = 'rgba(255,255,255,0.8)';
              ctx.beginPath();
              ctx.arc(s.x, s.y, Math.max(0.4, dot * 0.38), 0, Math.PI * 2);
              ctx.fill();
              if (hover === n.id) {
                ctx.fillStyle = theme.text;
                ctx.font = '11px "Segoe UI","Microsoft YaHei",sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText(String(n.label || '').slice(0, 18), s.x, s.y - 8);
              }
              return;
            }
            if (focusRef.current && n.id !== focusRef.current) return;
            const base = 1.6 + Math.sqrt(n.bytes) / 24 + Math.log1p(n.hits) * 1.6;
            const rad = Math.max(1.5, base * (0.55 + s.d * 1.15));
            // 主题星 = 小多面体线框（和小节点配对：普通八面体，枢纽二十面体）
            if (!polyGeo) {
              const octV = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
              const octE = [];
              for (let i = 0; i < 6; i += 1) for (let j = i + 1; j < 6; j += 1) if ((i ^ j) !== 1) octE.push([i, j]);
              const icoV = [];
              for (const sg of [-1, 1]) {
                icoV.push([0, sg, 1.6180339887], [0, sg, -1.6180339887], [sg, 1.6180339887, 0], [sg, -1.6180339887, 0], [1.6180339887, 0, sg], [-1.6180339887, 0, sg]);
              }
              let el = Infinity;
              const dd3 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
              for (let i = 0; i < icoV.length; i += 1) for (let j = i + 1; j < icoV.length; j += 1) el = Math.min(el, dd3(icoV[i], icoV[j]));
              const icoE = [];
              for (let i = 0; i < icoV.length; i += 1) for (let j = i + 1; j < icoV.length; j += 1) if (Math.abs(dd3(icoV[i], icoV[j]) - el) < 1e-6) icoE.push([i, j]);
              const unit = (vs) => { const m = Math.max.apply(null, vs.map((v) => Math.hypot(v[0], v[1], v[2]))); return vs.map((v) => [v[0] / m, v[1] / m, v[2] / m]); };
              polyGeo = { oct: { v: unit(octV), e: octE }, ico: { v: unit(icoV), e: icoE } };
            }
            const poly = n.deg >= 6 ? polyGeo.ico : polyGeo.oct;
            const focused = focusRef.current === n.id;
            if (focused) {
              // 聚焦：这颗主题星放大成「主星」，加一圈暖光让它在星环里站得住
              const hal = rad * 6.2;
              const hg = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, hal);
              hg.addColorStop(0, 'rgba(255,246,214,0.30)');
              hg.addColorStop(0.35, 'rgba(255,222,150,0.12)');
              hg.addColorStop(1, 'rgba(255,190,90,0)');
              ctx.fillStyle = hg;
              ctx.beginPath(); ctx.arc(s.x, s.y, hal, 0, Math.PI * 2); ctx.fill();
            }
            const spin2 = (n.seed || 0) * 6.2832 + now / 5200;
            const cs2 = Math.cos(spin2), sn2 = Math.sin(spin2);
            const cy2 = Math.cos(yaw), sy2 = Math.sin(yaw), cp2 = Math.cos(pitch), sp2 = Math.sin(pitch);
            const localRot = (v) => {
              const x0 = v[0] * cs2 - v[2] * sn2;
              const z0 = v[0] * sn2 + v[2] * cs2;
              const x1 = x0 * cy2 - z0 * sy2;
              const z1 = x0 * sy2 + z0 * cy2;
              const y1 = v[1] * cp2 - z1 * sp2;
              return [x1, y1];
            };
            const dimmed = hover && hover !== n.id ? 0.3 : 1;
            const pr = poly.v.map(localRot);
            ctx.save();
            ctx.lineJoin = 'round';
            ctx.shadowColor = n.color;
            ctx.shadowBlur = 7;
            ctx.strokeStyle = n.color;
            ctx.globalAlpha = Math.min(0.95, 0.3 + s.d * 0.6) * dimmed;
            ctx.lineWidth = poly.e.length > 20 ? 0.7 : 0.95;
            const R2 = rad * 1.75 * (focused ? 2.3 : 1);
            for (const [i2, j2] of poly.e) {
              ctx.beginPath();
              ctx.moveTo(s.x + pr[i2][0] * R2, s.y + pr[i2][1] * R2);
              ctx.lineTo(s.x + pr[j2][0] * R2, s.y + pr[j2][1] * R2);
              ctx.stroke();
            }
            ctx.restore();
            // 中心一点白热核，保持「发光」
            ctx.fillStyle = 'rgba(255,255,255,' + (Math.min(0.72, 0.2 + s.d * 0.5) * dimmed).toFixed(2) + ')';
            ctx.beginPath();
            ctx.arc(s.x, s.y, Math.max(0.7, rad * 0.3), 0, Math.PI * 2);
            ctx.fill();
            if (n.hits >= 2) {
              const sl = rad * 3.2;
              ctx.strokeStyle = 'rgba(222,238,255,' + (0.13 * Math.min(1, s.d)).toFixed(3) + ')';
              ctx.lineWidth = 0.6;
              ctx.beginPath();
              ctx.moveTo(s.x - sl, s.y); ctx.lineTo(s.x + sl, s.y);
              ctx.moveTo(s.x, s.y - sl); ctx.lineTo(s.x, s.y + sl);
              ctx.stroke();
            }
            if (n.stale || n.solo) {
              ctx.strokeStyle = n.stale ? n.color : '#8a93a8';
              ctx.globalAlpha = 0.55;
              ctx.setLineDash(n.solo ? [1, 4] : [2, 3]);
              ctx.beginPath();
              ctx.arc(s.x, s.y, rad + 4.5, 0, Math.PI * 2);
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.globalAlpha = 1;
            }
            if (focused && !hideLabels()) {
              ctx.fillStyle = theme.text;
              ctx.font = '600 13px "Segoe UI","Microsoft YaHei",sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText(n.id, s.x, s.y + R2 * 1.25 + 14);
            }
            if (!hideLabels() && (s.d > 0.4 || hover === n.id)) {
              ctx.globalAlpha = Math.min(0.95, 0.18 + s.d) + 0.15;
              ctx.fillStyle = theme.text;
              ctx.font = (hover === n.id ? '600 13px' : '11px') + ' "Segoe UI","Microsoft YaHei",sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText(n.id, s.x, s.y + rad + 14);
              ctx.globalAlpha = 1;
            }
          });

          raf = requestAnimationFrame(draw);
        };

        const localPoint = (e) => {
          const r = canvas.getBoundingClientRect();
          return { x: e.clientX - r.left, y: e.clientY - r.top };
        };
        const pick = (mx, my) => {
          let best = null;
          let bd = 18;
          pts.forEach((p) => {
            if (!isVisible(p)) return;
            if (p.kind === 'frag') {
              if (!focusRef.current || p.hubId !== focusRef.current) return;
            } else if (focusRef.current && p.id !== focusRef.current) return;
            const s = project(p.pos);
            const dd = Math.hypot(s.x - mx, s.y - my);
            if (dd < bd) {
              bd = dd;
              best = p;
            }
          });
          return best;
        };

        // 聚焦：把镜头转到该主星正面并拉近；取消时恢复原视角
        const applyFocus = (id) => {
          if (id) {
            const hub = byId[id];
            if (!hub) return;
            savedCam = { yaw, pitch, zoom };
            const hx = hub.pos[0];
            const hy = hub.pos[1];
            const hz = hub.pos[2];
            const planar = Math.hypot(hx, hz) || 1e-4;
            yaw = Math.atan2(hx, hz) + Math.PI;
            pitch = Math.atan2(-hy, planar);
            zoom = 5.0;
            orbitTarget = [hx, hy, hz];
            focusCam = null; // 不再锁视角：允许绕着主星转
          } else if (savedCam) {
            yaw = savedCam.yaw;
            pitch = savedCam.pitch;
            zoom = savedCam.zoom;
            savedCam = null;
            focusCam = null;
            orbitTarget = null;
          }
        };

        if (focusRef.current) applyFocus(focusRef.current);

        const openEntry = (id, line, frag) => {
          const open = sidebar.open || resolveSidebar();
          if (open) {
            setPending(id, line || 0, frag);
            if (open('memo-entry') !== false) return;
          }
          setHint('侧栏服务没就绪，先用内嵌面板');
          fetch('/api/memo-star/entry?id=' + encodeURIComponent(id) + (line ? '&line=' + line : ''), { cache: 'no-store' })
            .then((r) => r.json())
            .then((d) => {
              if (d && d.ok) setEntry(d);
              else setEntry({ id, title: id, error: (d && d.error) === 'private' ? '私密条目：界面上不显示正文' : (d && d.error) || '读不到这个文件' });
            })
            .catch((e) => setEntry({ id, title: id, error: String((e && e.message) || e) }));
        };

        let downAt = null;
        let clickTimer = null;
        const onDown = (e) => {
          drag = { x: e.clientX, y: e.clientY };
          downAt = { x: e.clientX, y: e.clientY };
          canvas.setPointerCapture(e.pointerId);
        };
        const onUp = (e) => {
          const clicked = downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 5;
          drag = null;
          downAt = null;
          if (!clicked) return;
          const lp = localPoint(e);
          const n = pick(lp.x, lp.y);
          if (!n) return;
          if (clickTimer) {
            clearTimeout(clickTimer);
            clickTimer = null;
            setPreview(null);
            if (n.kind === 'frag') {
              const k = Number(String(n.id).split('#')[1]) || 0;
              const mine = (data.fragments || []).filter((f) => f.entryId === n.entryId)
                .slice().sort((a, b) => (Number(a.line) || 0) - (Number(b.line) || 0));
              const at = mine.findIndex((f) => f.id === n.id);
              const next = at >= 0 && mine[at + 1] ? Number(mine[at + 1].line) || 0 : 0;
              openEntry(n.entryId, n.line || 0, { k, total: mine.length, label: n.label, next });
            } else {
              openEntry(n.id, 0, null);
            }
            return;
          }
          clickTimer = setTimeout(() => {
            clickTimer = null;
            if (n.kind === 'frag') {
              setPreview(n);
            } else {
              // 主星没有 kind，只有片段带 kind='frag'：单击聚焦 / 再单击返回全景
              focusRef.current = focusRef.current === n.id ? null : n.id;
              applyFocus(focusRef.current);
              setPreview(focusRef.current ? n : null);
              setHint(focusRef.current ? '聚焦 ' + n.id + ' · 视角已锁定 · 再点返回' : '');
            }
          }, 220);
        };
        const onMove = (e) => {
          if (drag) {
            yaw += (e.clientX - drag.x) * 0.008;
            pitch = Math.max(-1.2, Math.min(1.2, pitch + (e.clientY - drag.y) * 0.006));
            drag.x = e.clientX;
            drag.y = e.clientY;
            return;
          }
          const lp = localPoint(e);
          const n = pick(lp.x, lp.y);
          hover = n ? n.id : null;
          canvas.style.cursor = n ? 'pointer' : 'grab';
        };
        const onWheel = (e) => {
          e.preventDefault();
          zoom = Math.max(0.5, Math.min(8.0, zoom * (e.deltaY > 0 ? 0.92 : 1.08)));
        };
        const onLeave = () => {
          hover = null;
          canvas.style.cursor = 'grab';
        };
        canvas.addEventListener('pointerdown', onDown);
        canvas.addEventListener('pointerup', onUp);
        canvas.addEventListener('pointermove', onMove);
        canvas.addEventListener('wheel', onWheel, { passive: false });
        canvas.addEventListener('pointerleave', onLeave);
        canvas.addEventListener('pointercancel', onLeave);
        raf = requestAnimationFrame(draw);

        return () => {
          if (clickTimer) clearTimeout(clickTimer);
          cancelAnimationFrame(raf);
          obs.disconnect();
          canvas.removeEventListener('pointerdown', onDown);
          canvas.removeEventListener('pointerup', onUp);
          canvas.removeEventListener('pointermove', onMove);
          canvas.removeEventListener('wheel', onWheel);
          canvas.removeEventListener('pointerleave', onLeave);
          canvas.removeEventListener('pointercancel', onLeave);
        };
      }, [data, theme]);

      const legend = Object.keys(SHELL).map((k) =>
        h(
          'span',
          { key: k, style: { display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 10 } },
          h('span', {
            style: {
              width: 8,
              height: 8,
              borderRadius: 99,
              background: (data && data.palette[k] && data.palette[k].color) || '#888',
              display: 'inline-block',
            },
          }),
          LABELS[k],
        ),
      );

      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 380, gap: 8 } },
        h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 11, color: theme.muted, padding: '2px 4px' } },
          h(
            'span',
            { style: { color: theme.text, fontWeight: 600 } },
            data ? data.nodes.length + ' 颗星 · ' + (data.fragments || []).length + ' 片段 · ' + (data.edges.length + (data.fragmentEdges || []).length) + ' 条连线' : '星图',
          ),
          legend,
          data ? h('span', null, '热星 ' + data.hot + ' · 枢纽 ' + data.hubs) : null,
          h(
            'button',
            {
              onClick: () => setTick((n) => n + 1),
              title: '重新拉取记忆',
              style: {
                font: 'inherit',
                fontSize: 11,
                color: theme.muted,
                background: 'transparent',
                border: '1px solid ' + theme.border,
                borderRadius: 6,
                padding: '1px 7px',
                cursor: 'pointer',
              },
            },
            '↻',
          ),
          h('span', { style: { marginLeft: 'auto' } }, hint || '拖拽旋转 · 滚轮缩放 · 单击主题星看卫星绕行 · 再点返回 · 双击打开'),
        ),
        h(
          'div',
          {
            ref: wrapRef,
            style: {
              position: 'relative',
              flex: 1,
              minHeight: 340,
              borderRadius: 12,
              overflow: 'hidden',
              background: 'transparent',
            },
          },
          h('canvas', { ref: canvasRef, style: { display: 'block', width: '100%', height: '100%', cursor: 'grab' } }),
          entry
            ? h(
                'div',
                {
                  style: {
                    position: 'absolute',
                    inset: 8,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    padding: 12,
                    borderRadius: 10,
                    border: '1px solid ' + theme.border,
                    background: theme.bg,
                    boxShadow: '0 12px 32px rgba(0,0,0,.35)',
                    overflow: 'hidden',
                  },
                },
                h(
                  'div',
                  { style: { display: 'flex', alignItems: 'flex-start', gap: 8, flexShrink: 0 } },
                  h(
                    'div',
                    { style: { flex: 1, minWidth: 0 } },
                    h(
                      'div',
                      {
                        style: {
                          fontSize: 13,
                          fontWeight: 600,
                          color: theme.text,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        },
                      },
                      entry.title || entry.id,
                    ),
                    h('div', { style: { fontSize: 10.5, color: theme.muted, marginTop: 2 } }, entry.path || ''),
                  ),
                  h(
                    'button',
                    {
                      onClick: () => {
                        try {
                          navigator.clipboard.writeText(entry.path || entry.id);
                          setCopied(true);
                          setTimeout(() => setCopied(false), 1200);
                        } catch (e) {}
                      },
                      style: {
                        font: 'inherit',
                        fontSize: 11,
                        color: theme.muted,
                        background: 'transparent',
                        border: '1px solid ' + theme.border,
                        borderRadius: 6,
                        padding: '2px 8px',
                        cursor: 'pointer',
                      },
                    },
                    copied ? '已复制' : '复制路径',
                  ),
                  h(
                    'button',
                    {
                      onClick: () => setEntry(null),
                      style: {
                        font: 'inherit',
                        fontSize: 11,
                        color: theme.muted,
                        background: 'transparent',
                        border: '1px solid ' + theme.border,
                        borderRadius: 6,
                        padding: '2px 8px',
                        cursor: 'pointer',
                      },
                    },
                    '关闭',
                  ),
                ),
                h(
                  'pre',
                  {
                    style: {
                      flex: 1,
                      margin: 0,
                      overflow: 'auto',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      fontSize: 11.5,
                      lineHeight: 1.65,
                      color: theme.text,
                      fontFamily: 'ui-monospace, Consolas, "Microsoft YaHei", monospace',
                    },
                  },
                  entry.body || entry.error || '',
                ),
              )
            : null,
          error
            ? h(
                'div',
                { style: { position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 12, color: theme.muted } },
                '星图数据读不到：' + error,
              )
            : null,
          !data && !error
            ? h(
                'div',
                { style: { position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 12, color: theme.muted } },
                '正在读取记忆…',
              )
            : null,
        ),
        preview && !entry
          ? h(
              'div',
              {
                style: {
                  display: 'flex',
                  gap: 8,
                  alignItems: 'baseline',
                  fontSize: 11,
                  color: theme.muted,
                  padding: '2px 4px',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                },
              },
              preview.kind === 'frag'
                ? [
                    h('span', { key: 'l', style: { color: theme.text, fontWeight: 600 } }, preview.label),
                    h('span', { key: 'e', style: { opacity: 0.8 } }, preview.entryTitle || preview.entryId),
                    h('span', { key: 'n', style: { marginLeft: 'auto' } }, '双击打开 · 第 ' + (preview.line || 1) + ' 行'),
                  ]
                : [
                    h('span', { key: 'id', style: { color: theme.text, fontWeight: 600 } }, preview.id),
                    h('span', { key: 'layer', style: { opacity: 0.8 } }, preview.layer || '未分层'),
                    h('span', { key: 'kb' }, (preview.bytes / 1024).toFixed(1) + ' KB'),
                    h('span', { key: 'tags' }, (preview.tags || []).slice(0, 4).join(' · ')),
                    h('span', { key: 'hint', style: { marginLeft: 'auto' } }, '双击打开'),
                  ],
            )
          : null,
        data
          ? h('div', { style: { fontSize: 10.5, color: theme.muted, textAlign: 'right' } }, data.generatedAt + ' 生成 · 打开前可跑 memo_star 刷新')
          : null,
      );
    }

    const LAYER_ORDER = ['core', 'fact', 'skill', 'daily', 'emotion'];
    const TIER_LABEL = { core: '硬事实 · 不衰减', insight: '对人对事的理解', fact: '长期', skill: '长长期', daily: '一般', emotion: '短期' };
    function fmtKB(bytes) { return (Number(bytes || 0) / 1024).toFixed(1) + ' KB'; }

    // ---------- 概览（v2.31 重构时被删掉了，这里补回；否则点「概览」会整块白屏） ----------
    function Overview(props) {
      const data = props.data; const theme = props.theme;
      const s = data.stats || {};
      const byLayer = s.byLayer || {};
      const tiers = s.tiers || [];
      const card = (label, value, hint) => h('div', { key: label, style: { border: '1px solid ' + theme.border, borderRadius: 10, padding: '8px 10px', flex: '1 1 96px', minWidth: 96 } },
        h('div', { style: { fontSize: 10.5, color: theme.muted } }, label),
        h('div', { style: { fontSize: 18, fontWeight: 600, color: theme.text, marginTop: 2 } }, String(value)),
        hint ? h('div', { style: { fontSize: 10, color: theme.muted, marginTop: 2 } }, hint) : null);
      const layerRow = (k) => h('tr', { key: k },
        h('td', { style: { padding: '4px 6px', color: theme.text } }, LABELS[k] || k),
        h('td', { style: { padding: '4px 6px', textAlign: 'right', color: theme.text } }, String(byLayer[k] || 0)),
        h('td', { style: { padding: '4px 6px', textAlign: 'right', color: theme.muted } }, TIER_LABEL[k] || ''),
      );
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12, height: '100%', minHeight: 380, overflow: 'auto', paddingRight: 4 } },
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
          card('条目', s.entries != null ? s.entries : (data.nodes || []).length, '条明细'),
          card('片段', (data.fragments || []).length, '可点节点'),
          card('明细合计', fmtKB(s.bytes), 'Markdown'),
          card('活跃会话', s.sessions != null ? s.sessions : 0, '7 天触点'),
        ),
        h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 11.5 } },
          h('thead', null, h('tr', null,
            h('th', { style: { textAlign: 'left', color: theme.muted, fontWeight: 500, padding: '2px 6px' } }, '层'),
            h('th', { style: { textAlign: 'right', color: theme.muted, fontWeight: 500, padding: '2px 6px' } }, '条数'),
            h('th', { style: { textAlign: 'right', color: theme.muted, fontWeight: 500, padding: '2px 6px' } }, '分档'),
          )),
          h('tbody', null, LAYER_ORDER.map(layerRow)),
        ),
        h('div', { style: { fontSize: 10.5, color: theme.muted } }, '最后更新 ' + (s.lastUpdate ? new Date(s.lastUpdate).toLocaleString() : '-')),
      );
    }

    // ---------- 错误边界：一个视图炸了不要整块黑屏 ----------
    class TabBoundary extends React.Component {
      constructor(props) { super(props); this.state = { err: null }; }
      static getDerivedStateFromError(err) { return { err: err }; }
      componentDidCatch(err) { try { console.error('[memo] tab crashed:', this.props.name, err); } catch (e) {} }
      render() {
        if (this.state.err) {
          const msg = String((this.state.err && this.state.err.message) || this.state.err);
          return h('div', { style: { padding: 12, fontSize: 12, color: '#ffb4b4', fontFamily: 'monospace', whiteSpace: 'pre-wrap', overflow: 'auto', height: '100%' } },
            '这个视图出错了（' + String(this.props.name) + '）：\n' + msg);
        }
        return this.props.children;
      }
    }

    // ---------- 记忆列表 ----------
    function MemoryList(props) {
      const data = props.data; const theme = props.theme; const onOpen = props.onOpen;
      const [q, setQ] = React.useState('');
      const rows = React.useMemo(() => {
        const list = (data.nodes || []).slice().sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
        const s = q.trim().toLowerCase();
        if (!s) return list;
        return list.filter((n) => String(n.id).toLowerCase().indexOf(s) >= 0 || (n.tags || []).join(' ').toLowerCase().indexOf(s) >= 0);
      }, [data, q]);
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, height: '100%', minHeight: 380 } },
        h('input', { value: q, onChange: (e) => setQ(e.target.value), placeholder: '搜 id / 标签', style: { font: 'inherit', fontSize: 12, color: theme.text, background: 'transparent', border: '1px solid ' + theme.border, borderRadius: 8, padding: '5px 9px', outline: 'none' } }),
        h('div', { style: { flex: 1, overflow: 'auto', border: '1px solid ' + theme.border, borderRadius: 10 } },
          rows.map((n) => h('div', { key: n.id, onClick: () => onOpen(n.id, 0), style: { display: 'flex', gap: 8, alignItems: 'baseline', padding: '6px 10px', borderBottom: '1px solid ' + theme.border, cursor: 'pointer', fontSize: 12 } },
            h('span', { style: { color: theme.text, fontWeight: 600, minWidth: 92 } }, String(n.id)),
            h('span', { style: { color: theme.muted, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, (n.tags || []).join(' · ') || '—'),
            h('span', { style: { color: theme.muted, whiteSpace: 'nowrap' } }, fmtKB(n.bytes)),
            h('span', { style: { color: theme.muted, whiteSpace: 'nowrap' } }, '读 ' + (n.hits || 0)),
          )),
        ),
      );
    }

    // ---------- 按天日记 / 时间线 ----------
    function DiaryView() {
      const theme = useTheme();
      const [days, setDays] = React.useState(null);
      const [error, setError] = React.useState('');
      const [sel, setSel] = React.useState('');
      const [text, setText] = React.useState('');
      const [loading, setLoading] = React.useState(false);
      React.useEffect(() => {
        let alive = true;
        fetch('/api/memo-star/diary', { cache: 'no-store' })
          .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then((d) => {
            if (!alive) return;
            if (!d.ok) throw new Error(d.error || '读取失败');
            setDays(d.days || []);
            if ((d.days || []).length) setSel((cur) => cur || d.days[0].date);
          })
          .catch((e) => { if (alive) setError(String((e && e.message) || e)); });
        return () => { alive = false; };
      }, []);
      React.useEffect(() => {
        if (!sel) return;
        let alive = true;
        setLoading(true);
        fetch('/api/memo-star/diary?date=' + encodeURIComponent(sel), { cache: 'no-store' })
          .then((r) => r.json())
          .then((d) => {
            if (!alive) return;
            if (d.ok) setText(d.text || '');
            else setError(d.error || '读不到这一天的日记');
          })
          .catch((e) => { if (alive) setError(String((e && e.message) || e)); })
          .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
      }, [sel]);
      if (error) return h('div', { style: { display: 'grid', placeItems: 'center', height: '100%', minHeight: 340, fontSize: 12, color: theme.muted } }, '日记读不到：' + error);
      if (!days) return h('div', { style: { display: 'grid', placeItems: 'center', height: '100%', minHeight: 340, fontSize: 12, color: theme.muted } }, '正在读取日记…');
      if (!days.length) return h('div', { style: { display: 'grid', placeItems: 'center', height: '100%', minHeight: 340, fontSize: 12, color: theme.muted } }, '还没有日记：归档会话自动摘要后，会按天汇总到这里');
      return h('div', { style: { display: 'flex', gap: 10, height: '100%', minHeight: 340 } },
        h('div', { style: { width: 150, flexShrink: 0, overflow: 'auto', borderRight: '1px solid ' + theme.border, paddingRight: 8 } },
          days.map((d) => h('button', {
            key: d.date,
            onClick: () => { setSel(d.date); setError(''); },
            style: {
              display: 'block', width: '100%', textAlign: 'left', font: 'inherit', fontSize: 11,
              cursor: 'pointer', border: 'none', borderRadius: 6, padding: '4px 6px', marginBottom: 2,
              color: sel === d.date ? theme.bg : theme.text,
              background: sel === d.date ? theme.text : 'transparent',
            },
          }, d.date + ' · ' + d.entries + ' 段'))),
        h('div', { style: { flex: 1, minWidth: 0, overflow: 'auto' } },
          loading
            ? h('div', { style: { display: 'grid', placeItems: 'center', height: '100%', fontSize: 12, color: theme.muted } }, '读取中…')
            : h('pre', { style: { margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 11.5, lineHeight: 1.65, color: theme.text, fontFamily: 'ui-monospace, Consolas, "Microsoft YaHei", monospace' } }, text || '选一天看日记')),
      );
    }

    function StarView() {
      const theme = useTheme();
      const [data, setData] = React.useState(null);
      const [error, setError] = React.useState('');
      const [tick, setTick] = React.useState(0);
      const [tab, setTab] = React.useState('graph');
      const [entry, setEntry] = React.useState(null);
      const [hint, setHint] = React.useState('');
      React.useEffect(() => {
        let alive = true;
        fetch('/api/memo-star/data', { cache: 'no-store' })
          .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then((d) => { if (alive) { setData(d); setError(''); } })
          .catch((e) => { if (alive) setError(String((e && e.message) || e)); });
        return () => { alive = false; };
      }, [tick]);
      React.useEffect(() => { const id = setInterval(() => setTick((n) => n + 1), 60000); return () => clearInterval(id); }, []);
      const openEntry = (id, line) => {
        const open = sidebar.open || resolveSidebar();
        if (open) { setPending(id, line); if (open('memo-entry') !== false) return; }
        setHint('侧栏服务没就绪，先用内嵌面板');
        fetch('/api/memo-star/entry?id=' + encodeURIComponent(id) + (line ? '&line=' + line : ''), { cache: 'no-store' })
          .then((r) => r.json())
          .then((d) => {
            if (d && d.ok) setEntry(d);
            else setEntry({ id: id, title: id, error: (d && d.error) === 'private' ? '私密条目：界面上不显示正文' : (d && d.error) || '读不到这个文件' });
          })
          .catch((e) => setEntry({ id: id, title: id, error: String((e && e.message) || e) }));
      };
      const tabs = [['graph', '星图'], ['diary', '日记'], ['overview', '概览'], ['memory', '记忆']];
      const [hideNames, setHideNames] = React.useState(false);
      const btnStyle = (on) => ({
        font: 'inherit', fontSize: 11, cursor: 'pointer', borderRadius: 99, padding: '2px 11px',
        color: on ? theme.bg : theme.muted,
        background: on ? theme.text : 'transparent',
        border: '1px solid ' + (on ? theme.text : theme.border),
      });
      let body = null;
      if (tab === 'diary') body = h(DiaryView);
      else if (!data && !error) body = h('div', { style: { display: 'grid', placeItems: 'center', height: '100%', minHeight: 340, fontSize: 12, color: theme.muted } }, '正在读取记忆…');
      else if (error) body = h('div', { style: { display: 'grid', placeItems: 'center', height: '100%', minHeight: 340, fontSize: 12, color: theme.muted } }, '星图数据读不到：' + error);
      else if (tab === 'overview') body = h(Overview, { data: data, theme: theme });
      else if (tab === 'graph') body = null;
      else body = h(MemoryList, { data: data, theme: theme, onOpen: openEntry });
      return h('div', { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 420, gap: 8 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11, color: theme.muted } },
          tabs.map((t) => h('button', { key: t[0], onClick: () => setTab(t[0]), style: btnStyle(tab === t[0]) }, t[1])),
          h('button', {
            onClick: () => setHideNames((v) => !v),
            title: '隐藏 / 显示主题星与恒星的名字',
            style: btnStyle(hideNames),
          }, hideNames ? '显示名字' : '隐藏名字'),
          h('span', { style: { fontSize: 10, color: theme.muted, opacity: 0.75 } }, 'v2.63.0'),
          data ? h('span', { style: { color: theme.text, fontWeight: 600 } }, (data.nodes || []).length + ' 条 · ' + (data.fragments || []).length + ' 片段 · ' + ((data.edges || []).length + (data.fragmentEdges || []).length) + ' 连线') : null,
          h('button', { onClick: () => { try { window.open('http://127.0.0.1:8791/', '_blank', 'noopener'); } catch (e) {} }, title: '原文归档：新标签打开，列出所有已存会话（只读）', style: { font: 'inherit', fontSize: 11, color: theme.text, background: 'transparent', border: '1px solid ' + theme.border, borderRadius: 6, padding: '1px 8px', cursor: 'pointer' } }, '归档'),
          h('button', { onClick: () => setTick((n) => n + 1), title: '重新拉取', style: { font: 'inherit', fontSize: 11, color: theme.muted, background: 'transparent', border: '1px solid ' + theme.border, borderRadius: 6, padding: '1px 7px', cursor: 'pointer' } }, '↻'),
          h('span', { style: { marginLeft: 'auto' } }, hint || '单击主题星看卫星绕行 · 再点返回 · 双击打开'),
        ),
        h('div', { style: { flex: 1, minHeight: 360, position: 'relative' } },
          h('div', { style: { position: 'absolute', inset: 0, display: tab === 'graph' ? 'block' : 'none' } }, h(Star3D, { hideNames: hideNames })),
          body ? h(TabBoundary, { key: tab, name: tab }, h('div', { style: { position: 'absolute', inset: 0, overflow: 'auto' } }, body)) : null,
          entry ? h('div', { key: 'fallback', style: { position: 'absolute', inset: 8, display: 'flex', flexDirection: 'column', gap: 8, padding: 12, borderRadius: 10, border: '1px solid ' + theme.border, background: theme.bg, boxShadow: '0 12px 32px rgba(0,0,0,.35)', overflow: 'hidden' } },
            h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8, flexShrink: 0 } },
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('div', { style: { fontSize: 13, fontWeight: 600, color: theme.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, entry.title || entry.id),
                h('div', { style: { fontSize: 10.5, color: theme.muted, marginTop: 2 } }, (entry.line ? '第 ' + entry.line + ' 行 · ' : '') + (entry.path || '')),
              ),
              h('button', { onClick: () => setEntry(null), style: { font: 'inherit', fontSize: 11, color: theme.muted, background: 'transparent', border: '1px solid ' + theme.border, borderRadius: 6, padding: '2px 8px', cursor: 'pointer' } }, '关闭'),
            ),
            h('pre', { style: { flex: 1, margin: 0, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 11.5, lineHeight: 1.65, color: theme.text, fontFamily: 'ui-monospace, Consolas, "Microsoft YaHei", monospace' } }, entry.body || entry.error || ''),
          ) : null,
        ),
        h('div', { style: { fontSize: 10.5, color: theme.muted, textAlign: 'right' } }, data ? data.generatedAt + ' 生成 · 打开前可跑 memo_star 刷新' : ''),
      );
    }
    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        sidebar.ctx = ctx;
        if (!sidebar.open) resolveSidebar();
        ctx.slots.inject('conversation.view', () =>
          ctx.slots.register(
            { name: 'conversation.view', id: 'memo-star', order: 40, label: () => '星图' },
            StarView,
          ),
        );

        // 右侧栏（官方 sidebar）：注册一个「记忆」tab 类型 + 面板体
        try {
          const tabs = typeof ctx.get === 'function' ? ctx.get('sidebarRightTabs') : ctx.sidebarRightTabs;
          const right = typeof ctx.get === 'function' ? ctx.get('sidebarRight') : ctx.sidebarRight;
          sidebar.open =
            right && typeof right.openTab === 'function'
              ? (kind) => {
                  try {
                    right.openTab(kind);
                  } catch (e) {
                    sidebar.open = null;
                  }
                }
              : null;
          if (tabs && typeof tabs.register === 'function') {
            ctx.effect(
              () =>
                tabs.register({
                  id: 'memo-entry',
                  kind: 'memo-entry',
                  title: () => '记忆',
                  // guide: 不注册 —— 「开始」面板里不再出现「记忆条目」胶囊；星图双击仍可打开本 tab
                }),
              'memo: sidebar tab type',
            );
            ctx.slots.inject('sidebar.right.pane.tab', () =>
              ctx.slots.register({ name: 'sidebar.right.pane.tab', key: 'memo-entry' }, EntryPane),
            );
            ctx.slots.inject('sidebar.right.pane.tab.title', () =>
              ctx.slots.register(
                { name: 'sidebar.right.pane.tab.title', key: 'memo-entry' },
                () => h('span', { style: { fontSize: 12 } }, '记忆'),
              ),
            );
          }
        } catch (e) {}
      },
    };
  },
});
