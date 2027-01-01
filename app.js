// ひだまり工房（ブラウザ版）
// 保存先: claude.ai では db + assets、それ以外ではこのブラウザの IndexedDB。声はどちらも IndexedDB（作り直せるため）
'use strict';
const $ = s => document.querySelector(s), W = 1920, H = 1080, FPS = 24, SR = 48000, VV = 'http://127.0.0.1:50021';
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e };
const CROP = { W: [.5, .5, 1], L: [.28, .38, 1.7], R: [.72, .38, 1.7], C: [.5, .45, 1.5] };
const VNAME = { 8: '春日部つむぎ（ノーマル）', 10: '雨晴はう（ノーマル）', 11: '玄野武宏（ノーマル）', 12: '白上虎太郎（ふつう）', 13: '青山龍星（ノーマル）', 16: '九州そら（ノーマル）', 20: 'もち子さん（ノーマル）', 21: '剣崎雌雄（ノーマル）', 27: '後鬼（人間ver.）', 42: 'ちび式じい（ノーマル）' };
const DEF = { speed: 1.25, gap: .55, sgap: 1.3, same: {}, pitch: {}, voice: {}, rate: {} }; // 人物ごとの声は作品ファイルに入れる
const FONT = s => `800 ${s}px "Hiragino Sans","Noto Sans JP","Noto Sans CJK JP",sans-serif`;
const MALE = new Set([11, 39, 40, 41, 12, 32, 33, 34, 35, 13, 81, 82, 83, 84, 85, 86, 21, 42, 51, 52, 53]); // 男声は最初から少しゆっくり
let S = { cues: [], meta: null, have: {}, own: {}, crops: {}, cfg: structuredClone(DEF), read: {} }, cur = 0, pick = null, speakers = null, live = false, out = null, abort = false;

// ---------- 保存 ----------
const idb = (() => { let p; const open = () => p ||= new Promise((ok, ng) => { const r = indexedDB.open('hidamari', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error) });
  const tx = async (m, f) => { const d = await open(); return new Promise((ok, ng) => { const t = d.transaction('kv', m), r = f(t.objectStore('kv')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => ng(t.error) }) };
  return { get: k => tx('readonly', s => s.get(k)), set: (k, v) => tx('readwrite', s => s.put(v, k)), keys: () => tx('readonly', s => s.getAllKeys()),
    swap: rows => tx('readwrite', s => { s.delete(IDBKeyRange.bound('work/', 'work/\uffff')); let q; for (const [k, v] of Object.entries(rows)) q = s.put(v, 'work/' + k); return q }) } })();
let db = null, assets = null, loaded = false;
const timeout = (p, ms, m) => Promise.race([p, new Promise((_, n) => setTimeout(() => n(Error(m)), ms))]);
async function loadAll() {
  if (window.claude?.use) { [db, assets] = await timeout(Promise.all([claude.use('db'), claude.use('assets')]), 20000, '保存先につながりませんでした。ページを読み直してください。') ; if (!db) throw Error('保存先につながりませんでした。claude.aiにログインして開き直してください。') }
  const rows = {};
  if (db) { const s = await timeout(db.collection('work').get(), 15000, '保存した内容を読めませんでした。ページを読み直してください。'); s.docs.forEach(d => rows[d.id] = d.data().v) }
  else for (const k of await idb.keys()) if (k.startsWith('work/')) rows[k.slice(5)] = await idb.get(k);
  loaded = true; return rows;
}
const queue = {}; let pending = 0;
function put(id, v) { // 文書ごとに1件ずつ順番に保存
  if (!loaded) throw Error('読み込みが終わってから操作してください');
  const val = v instanceof Blob ? v : structuredClone(v); pending++; $('#saved').textContent = '保存中';
  const q = queue[id] = (queue[id] || Promise.resolve()).then(() => db ? db.doc('work/' + id).set({ v: val }) : idb.set('work/' + id, val));
  q.then(() => { if (!--pending) $('#saved').textContent = '保存済み' }, e => { pending--; $('#saved').textContent = ''; msg('保存できませんでした：' + e.message) });
  queue[id] = q.catch(() => { }); return q;
}
const late = {}; const later = (k, f, ms = 500) => { clearTimeout(late[k]?.t); const run = () => { delete late[k]; f() }; late[k] = { t: setTimeout(run, ms), run } };
const flush = () => Object.values(late).forEach(x => { clearTimeout(x.t); x.run() });
addEventListener('pagehide', flush); document.addEventListener('visibilitychange', () => document.hidden && flush());

// ---------- 台本 ----------
function parse(t) { const o = []; let sc = ''; for (const l0 of t.split('\n')) { const l = l0.trim(); if (l[0] === '=') sc = l.slice(1); else if (l && l[0] !== '#') { const m = l.match(/^(.+?)：(.+?)\s*@(\d\d)([WLRC])$/); if (!m) throw Error('台本の書き方が違います：' + l.slice(0, 30)); o.push({ n: o.length, scene: sc, who: m[1], text: m[2], shot: m[3] + m[4] }) } } return o }
const people = () => [...new Set(S.cues.map(c => c.who))];
const reading = t => Object.keys(S.read).sort((a, b) => b.length - a.length).reduce((s, k) => s.split(k).join(S.read[k]), t);

// ---------- 絵 ----------
const bmp = {};
async function picture(id) { if (!S.have[id]) return null; if (bmp[id]?.u !== S.have[id]) { const r = await fetch(S.have[id]); if (!r.ok) throw Error(`絵 ${id} を読めませんでした`); bmp[id] = { u: S.have[id], b: await createImageBitmap(await r.blob()) } } return bmp[id].b }
const cropOf = s => S.crops[s] || S.meta.crops?.[s] || CROP[s[2]]; // 自分で直した位置 → 作品の初期値 → 共通
function rect(shot, w, h) { const [cx, cy, z] = cropOf(shot), bw = Math.min(w, h * 16 / 9) / z, bh = bw * 9 / 16; return [Math.min(Math.max(cx * w - bw / 2, 0), w - bw), Math.min(Math.max(cy * h - bh / 2, 0), h - bh), bw, bh] }
const mc = document.createElement('canvas').getContext('2d'), MAX = W - 220;
function wrap(t, strict) { mc.font = FONT(66); const g = s => mc.measureText(s).width; if (g(t) <= MAX) return [t]; let best = null;
  for (let i = 1; i < t.length; i++) { const p = '、。？！'.includes(t[i - 1]); if ('、。？！」ーっゃゅょッャュョ'.includes(t[i]) || strict && !p) continue; const a = g(t.slice(0, i)), b = g(t.slice(i)); if (Math.max(a, b) <= MAX) { const s = Math.abs(a - b) - (p ? MAX * .6 : 0); if (!best || s < best[0]) best = [s, i] } }
  return best && [t.slice(0, best[1]), t.slice(best[1])] }
function split(t) { const o = []; let c = ''; const add = u => { if (c && !wrap((c + u).trim(), true)) { o.push(c.trim()); c = '' } c += u }; for (const s of t.match(/[^。？！]+[。？！]*\s?/g) || [t]) wrap(s.trim(), true) ? add(s) : (s.match(/[^、]+、?/g) || [s]).forEach(add); if (c.trim()) o.push(c.trim());
  return o.flatMap(x => wrap(x) ? [x] : x.match(/.{1,40}/g)) }
// 動くイラスト：背景の上に切り抜き絵を置き、セリフの開始からの秒数 t で動かす
const SB = '900 %px "Hiragino Sans","Noto Sans JP","Noto Sans CJK JP",sans-serif', sf = n => SB.replace('%', n), ease = t => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
function pop(x, s, cx, cy, size, fill, max = W - 160) { x.font = sf(size); const w = x.measureText(s).width; if (w > max) { size *= max / w; x.font = sf(size) } x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round'; x.strokeStyle = '#fff'; x.lineWidth = size * .34; x.strokeText(s, cx, cy); x.strokeStyle = '#15110e'; x.lineWidth = size * .17; x.strokeText(s, cx, cy); x.fillStyle = fill; x.fillText(s, cx, cy) }
async function stage(x, c, text, t, D) { const st = c.st, bg = await picture(c.shot.slice(0, 2)); x.imageSmoothingQuality = 'high'; x.fillStyle = '#cdbb9a'; x.fillRect(0, 0, W, H);
  if (bg) { const k = Math.max(W / bg.width, H / bg.height) * (1.02 + .012 * Math.min(t, 6)), w = bg.width * k, h = bg.height * k; x.drawImage(bg, (W - w) / 2, (H - h) * .3, w, h) }
  if (st.dark) { x.fillStyle = `rgba(14,20,52,${st.dark === 1 ? .55 : st.dark})`; x.fillRect(0, 0, W, H) }
  for (const a of st.a || []) { const q = await picture(a.i); if (!q) continue; const h = a.h || 620, w = q.width * h / q.height, talk = a.say && t < D; let px = a.x * W, py = a.y || 850, sx = 1, sy = 1, rot = 0, al = 1;
    const e = ease(t / .32); if (a.m === 'inL') px = -w + (px + w) * e; if (a.m === 'inR') px = W + w + (px - W - w) * e; if (a.m === 'pop') { const b = Math.min(1, t / .22); sx = sy = b < 1 ? b * 1.12 : 1 + .12 * Math.max(0, 1 - (t - .22) / .12) } if (a.m === 'jump' && t < .5) py -= Math.sin(t / .5 * Math.PI) * 120; if (a.m === 'shake' && t < 1) px += Math.sin(t * 75) * 16 * (1 - t); if (a.m === 'sway') rot = Math.sin(t * 2.2) * .035;
    if (talk) { const b = Math.abs(Math.sin(t * 8.5)); py -= b * 14; sy *= 1 + b * .018; sx *= 1 - b * .012 } else sy *= 1 + Math.sin(t * 2.4 + a.x * 9) * .006;
    x.save(); x.globalAlpha = al; x.translate(px, py); x.rotate(rot); x.scale(sx * (a.flip ? -1 : 1), sy); x.drawImage(q, -w / 2, -h, w, h); x.restore() }
  if (st.lines) { x.save(); x.translate(W / 2, 430); x.fillStyle = 'rgba(255,255,255,.8)'; for (let i = 0; i < 40; i++) { const g = i / 40 * 6.283 + Math.floor(t * 12) % 3 * .03, r0 = 640 + (i * 37 % 120); x.beginPath(); x.moveTo(Math.cos(g) * r0, Math.sin(g) * r0 * .72); x.lineTo(Math.cos(g - .03) * 1500, Math.sin(g - .03) * 1500); x.lineTo(Math.cos(g + .03) * 1500, Math.sin(g + .03) * 1500); x.fill() } x.restore() }
  if (st.big) { const k = 1 + 1.3 * (1 - ease(t / .2)); x.save(); x.translate(W / 2, st.by || 130); x.rotate(-.035); x.scale(k, k); pop(x, st.big, 0, 0, 150, '#ffe23d'); x.restore() }
  if (st.res) { const o = (1 - ease(t / .22)) * W, ls = wrap(text) || [text], h = 130 + 92 * ls.length, y = 330 - h / 2; x.fillStyle = 'rgba(0,0,0,.35)'; x.fillRect(0, 0, W, H); x.save(); x.translate(o, 0); x.fillStyle = '#fffdf3'; x.beginPath(); x.roundRect(130, y, W - 260, h, 22); x.fill(); x.fillStyle = '#2f6f5e'; x.beginPath(); x.roundRect(130, y, W - 260, 76, [22, 22, 0, 0]); x.fill(); x.fillStyle = '#fff'; x.font = FONT(42); x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillText(`${st.res}　${c.who}`, 170, y + 40); x.fillStyle = '#1f1a16'; x.font = FONT(66); x.textAlign = 'center'; ls.forEach((l, i) => x.fillText(l, W / 2, y + 76 + 74 + 92 * i)); x.restore(); return }
  const ls = wrap(text) || [text], top = H - 40 - 108 * ls.length, col = S.meta.color?.[c.who] || '#fff'; ls.forEach((l, i) => pop(x, l, W / 2, top + 108 * i + 54, 84, col)) }
async function draw(x, c, text, t = 9, D = 0) { if (c.st) return stage(x, c, text, t, D); const p = await picture(c.shot.slice(0, 2)); x.imageSmoothingQuality = 'high';
  if (p) x.drawImage(p, ...rect(c.shot, p.width, p.height), 0, 0, W, H); else { const id = c.shot.slice(0, 2); x.fillStyle = '#4A4038'; x.fillRect(0, 0, W, H); x.fillStyle = '#E8DCCB'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = FONT(110); x.fillText('画像 ' + id, W / 2, 330); x.font = FONT(58); x.fillText(S.meta.images[id]?.t || '', W / 2, 470) }
  const g = x.createLinearGradient(0, 690, 0, 880); g.addColorStop(0, 'rgba(18,12,8,0)'); g.addColorStop(1, 'rgba(18,12,8,.8)'); x.fillStyle = g; x.fillRect(0, 690, W, H - 690);
  const ls = wrap(text) || [text], top = H - 56 - 92 * ls.length; x.textBaseline = 'middle'; x.lineJoin = 'round';
  if (c.who !== '語り') { x.font = FONT(40); const w = x.measureText(c.who).width; x.fillStyle = S.meta.color?.[c.who] || '#fff'; x.beginPath(); x.roundRect(110, top - 74, w + 48, 62, 12); x.fill(); x.fillStyle = '#1B130D'; x.textAlign = 'left'; x.fillText(c.who, 134, top - 42) }
  x.font = FONT(66); x.textAlign = 'center'; x.strokeStyle = '#120C08'; x.lineWidth = 10; x.fillStyle = '#fff'; ls.forEach((l, i) => { const y = top + 92 * i + 46; x.strokeText(l, W / 2, y); x.fillText(l, W / 2, y) }) }

// ---------- 声 ----------
let ac; const actx = () => ac ||= new AudioContext({ sampleRate: SR });
const voiceOf = c => { const w = S.cfg.same[c.who] || c.who, id = S.cfg.voice[w] ?? 16; return { id, pitch: +(S.cfg.pitch[w] || 0), speed: +(S.cfg.rate[w] ?? (MALE.has(id) ? (S.cfg.speed * .84).toFixed(2) : S.cfg.speed)) } };
const keyOf = c => { const v = voiceOf(c); return 'vv/' + JSON.stringify([v.id, v.pitch, v.speed, reading(c.text)]) };
const wavKey = c => 'wav/' + c.n + '/' + c.text;
async function synth(c) { const v = voiceOf(c), k = 2 ** (v.pitch / 12), t = reading(c.text);
  const q = await fetch(`${VV}/audio_query?text=${encodeURIComponent(t)}&speaker=${v.id}`, { method: 'POST' }); if (!q.ok) throw Error('VOICEVOXが読み方を返しませんでした'); const j = await q.json();
  j.speedScale = v.speed / k; j.prePhonemeLength = j.postPhonemeLength = .05; // kの分は再生速度で戻る
  const r = await fetch(`${VV}/synthesis?speaker=${v.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(j) }); if (!r.ok) throw Error('VOICEVOXで声を作れませんでした'); return r.blob() }
const yk = () => S.cfg.engine === 'yukkuri', presetOf = c => S.cfg.yk?.[S.cfg.same[c.who] || c.who] || 'れいむ', ykKey = c => wavKey(c) + '/' + presetOf(c);
async function blobFor(c, make) { if (yk()) { const b = await idb.get(ykKey(c)); return b ? { b, rate: 1 } : null } let b = await idb.get(keyOf(c)); if (b) return { b, rate: 2 ** (voiceOf(c).pitch / 12) }; if (make && live) { b = await synth(c); await idb.set(keyOf(c), b); return { b, rate: 2 ** (voiceOf(c).pitch / 12) } } b = await idb.get(wavKey(c)); return b ? { b, rate: 1 } : null }
const SE = { don: ['ドーン', 'doon1', '大きな文字・衝撃', 'anime'], res: ['パッ', 'pa1', '住民の書き込み', 'anime'], shock: ['ショック1', 'shock1', '驚き', 'anime'], fuan: ['不安（ピアノ演奏）', 'anxiety-piano1', '不穏な場面', 'anime'], gacha: ['引き戸を開ける2', 'slidingdoor-open2', '玄関が開く', 'various'], end: ['拍子木1', 'hyoushigi1', 'つづく', 'anime'] };
const seSlot = k => ({ pin: 'res' })[k] || k; // 古い作品の名前
const seBuf = {}; async function sePcm(k0) { const k = seSlot(k0); if (!SE[k]) return null; if (k in seBuf) return seBuf[k]; const b = await idb.get('se/' + k); if (!b) return seBuf[k] = null; const a = await new OfflineAudioContext(1, 1, SR).decodeAudioData(await b.arrayBuffer()), o = new OfflineAudioContext(1, Math.ceil(a.duration * SR), SR), q = o.createBufferSource(); q.buffer = a; q.connect(o.destination); q.start(); let d = (await o.startRendering()).getChannelData(0); let pk = 0; for (const v of d) pk = Math.max(pk, Math.abs(v)); const g = pk ? .5 / pk : 1, n = Math.min(d.length, SR * 6), out = new Float32Array(n); for (let i = 0; i < n; i++) out[i] = d[i] * g * (i > n - SR * .3 ? (n - i) / (SR * .3) : 1); return seBuf[k] = out }
const addTo = (b, d, at) => { for (let i = Math.max(0, -at); i < d.length && at + i < b.length; i++) b[at + i] = Math.max(-.98, Math.min(.98, b[at + i] + d[i])) };
const leadOf = async c => c.st?.se === 'gacha' && await sePcm('gacha') ? Math.round(SR * .7) : 0;
async function pcm(c, make) { const d = await voicePcm(c, make); if (!d) return null; const l = await leadOf(c); if (!l) return d; const o = new Float32Array(d.length + l); o.set(d, l); return o }
async function pcmPlay(c) { const d = await pcm(c, true); if (!d) return null; const e = c.st?.se && await sePcm(c.st.se); if (!e) return d; const o = new Float32Array(Math.max(d.length, e.length)); o.set(d); addTo(o, e, 0); return o }
let seTo = null;
function seUI() { $('#ses').replaceChildren(...Object.entries(SE).map(([k, [name, file, use, pg]]) => { const pk = el('button', { textContent: 'ファイルを選ぶ' }); pk.onclick = () => { seTo = k; $('#sef').value = ''; $('#sef').click() }; const st = el('span', { textContent: '未登録' }), t = el('button', { textContent: '聞く', hidden: true }), a = el('a', { href: `https://soundeffect-lab.info/sound/${pg}/`, target: '_blank', rel: 'noopener', textContent: '効果音ラボを開く' }), d = el('div', { className: 'vc' }, el('b', { textContent: name }), el('span', { className: 'u', textContent: `${use}／${file}.mp3` }), st, el('div', { className: 'row' }, pk, t), a); idb.get('se/' + k).then(b => { if (b) { st.textContent = '登録済み'; t.hidden = false } }); t.onclick = safe(async () => { actx().resume(); await play(await sePcm(k)) }); d.ondragover = e => e.preventDefault(); d.ondrop = e => { e.preventDefault(); e.stopPropagation(); takeSe(e.dataTransfer.files, e.dataTransfer.files.length === 1 ? k : null) }; return d })) }
async function voicePcm(c, make) { const f = await blobFor(c, make); if (!f) return null; const a = await new OfflineAudioContext(1, 1, SR).decodeAudioData(await f.b.arrayBuffer());
  const o = new OfflineAudioContext(1, Math.ceil(a.duration / f.rate * SR), SR), s = o.createBufferSource(); s.buffer = a; s.playbackRate.value = f.rate; s.connect(o.destination); s.start(); let d = (await o.startRendering()).getChannelData(0);
  let i = 0, j = d.length; while (i < j && Math.abs(d[i]) < .004) i++; while (j > i && Math.abs(d[j - 1]) < .004) j--; d = d.slice(Math.max(0, i - 960), Math.min(d.length, j + 1920));
  let e = 0, pk = 0; for (const v of d) { e += v * v; pk = Math.max(pk, Math.abs(v)) } const g = pk ? Math.min(.13 / Math.sqrt(e / d.length || 1), .92 / pk) : 1; for (let n = 0; n < d.length; n++)d[n] *= g; return d }
let playing; async function play(d) { playing?.stop(); const a = actx(); await a.resume(); const b = a.createBuffer(1, d.length, SR); b.copyToChannel(d, 0); playing = a.createBufferSource(); playing.buffer = b; playing.connect(a.destination); playing.start() }
// Macの公式アプリ AquesTalkPlayer を順に呼び出すコマンド
async function ykCommand(all) { const K = new Set(await idb.keys()), L = S.cues.filter(c => all || !K.has(ykKey(c))); if (!L.length) return null; const cl = t => t.replace(/[\r\n|]/g, ' ').replace(/!/g, '！').trim();
  return { n: L.length, t: [`D="$HOME/Downloads/ゆっくり音声_${fname().replace(/[^\w-]/g, '')}"; A=/Applications/AquesTalkPlayer.app/Contents/MacOS/AquesTalkPlayer; mkdir -p "$D"`, `cat > "$D/list.txt" <<'YKEND'`, ...L.map(c => `${String(c.n + 1).padStart(3, '0')}|${cl(presetOf(c))}|${cl(reading(c.text))}`), 'YKEND', `if [ -x "$A" ]; then while IFS='|' read -r n p t; do "$A" -T "$t" -P "$p" -W "$D/$n.wav" </dev/null && echo "$n OK" || echo "$n 失敗（プリセット「$p」があるか確認）"; done < "$D/list.txt"; open "$D"; else echo "AquesTalkPlayer がアプリケーションフォルダにありません"; fi`, ''].join('\n') } }
function engineUI() { const y = yk(); $('#engine').value = y ? 'yukkuri' : 'voicevox'; $('#ykbox').hidden = !y; $('#vvbox').hidden = $('#spd').hidden = y }
async function connect() { engineUI(); if (yk()) { live = false; voices(); return } live = false; $('#vvstate').textContent = '接続を確認しています'; try { const r = await fetch(VV + '/speakers', { signal: AbortSignal.timeout(db ? 4000 : 60000) }); speakers = (await r.json()).flatMap(x => x.styles.map(s => [s.id, `${x.name}（${s.name}）`])); live = true } catch { }
  const inClaude = !!db; $('#vvstate').textContent = live ? 'VOICEVOXにつながっています。' : inClaude ? 'このページからは、安全上の制限でVOICEVOXに直接つなげません。次の手順で声を入れます。' : `VOICEVOXにつながりません。VOICEVOXを起動し、${VV}/setting の「Allow Origin」に ${location.origin} を入れて、VOICEVOXを起動し直してください。`;
  $('#direct').hidden = !live; $('#manual').hidden = live; voices() }

// ---------- 画面 ----------
const msg = (t = '') => { $('#msg').textContent = t; if (t) $('#msg').scrollIntoView({ block: 'nearest' }) };
const safe = f => async (...a) => { msg(); try { return await f(...a) } catch (e) { msg(e.message || String(e)) } };
const ids = () => Object.keys(S.meta.images).sort();
function prompt(id) { const I = S.meta, m = I.images[id]; return [id === '00' ? '次の人物設定画を1枚作ってください。' : '添付した人物の基準画と、顔・髪型・体格・年齢を同じにして、次の場面のイラストを1枚作ってください。', '【画風】' + I.style, ...(m.who.length ? ['【人物】\n' + m.who.map(w => I.people[w]).join('\n')] : []), '【場面】' + m.p].join('\n\n') }
const isStage = () => S.meta?.mode === 'stage';
function cards() { const sg = isStage(); document.body.classList.toggle('stage', sg); if (sg) { const n = used().length, tmp = used().filter(i => S.meta.images[i].tmp && S.have[i] && !S.own[i]).length; $('#pts').textContent = `使う絵：${n}点（無料の上限は、サムネイルを含めて1本20点）。` + (tmp ? `仮の絵が${tmp}点残っています。` : '') } $('#prog').textContent = `画像 ${ids().filter(i => S.have[i]).length} / ${ids().length}枚`;
  $('#cards').replaceChildren(...ids().map(id => { const m = S.meta.images[id], d = el('button', { className: 'drop', title: '絵を選ぶ' }, S.have[id] ? el('img', { src: S.have[id], alt: m.t, loading: 'lazy' }) : 'ここに絵をドラッグ'); d.onclick = () => { pick = id; $('#file').value = ''; $('#file').click() };
    const c = el('button', { textContent: '指示をコピー' }); c.onclick = safe(async () => { await navigator.clipboard.writeText(prompt(id)); c.textContent = 'コピーしました'; setTimeout(() => c.textContent = '指示をコピー', 1500) });
    if (sg) { c.hidden = !m.url; c.textContent = 'いらすとやで見る'; c.onclick = () => window.open(m.url || 'https://www.irasutoya.com/search?q=' + encodeURIComponent(m.q), '_blank', 'noopener') }
    const k = el('div', { className: 'card' }, d, el('div', { className: 'b' }, el('h3', { textContent: `${id} ${m.t}${sg && m.tmp && !S.own[id] ? '（仮の絵）' : ''}` }), el('p', { textContent: m.p }), el('div', { className: 'row' }, c)));
    k.ondragover = e => { e.preventDefault(); k.classList.add('over') }; k.ondragleave = () => k.classList.remove('over'); k.ondrop = e => { e.preventDefault(); k.classList.remove('over'); e.stopPropagation(); const F = e.dataTransfer.files; F.length > 1 ? upMany(F) : up(id, F[0]) }; return k })) }
const up = safe(async (id, f) => { if (!f || !/^image\//.test(f.type)) throw Error('画像ファイルを入れてください。ブラウザの絵は、一度保存してから入れます。'); let b; try { b = await createImageBitmap(f) } catch { throw Error('この画像は読めませんでした。PNGかJPEGを入れてください。') }
  const r = Math.min(1, 2400 / b.width), c = el('canvas', { width: Math.round(b.width * r), height: Math.round(b.height * r) }); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); const j = await new Promise(o => isStage() ? c.toBlob(o, 'image/png') : c.toBlob(o, 'image/jpeg', .93));
  $('#saved').textContent = '保存中'; if (db) { if (!assets) throw Error('画像の保存先が使えません。ページを読み直してください。'); const a = await assets.upload(j); await put('img-' + id, a.id); S.have[id] = '/_blob/' + a.id } else { await put('img-' + id, j); S.have[id] = URL.createObjectURL(j) } if (isStage()) { S.own[id] = 1; put('own', S.own) } cards(); list(); checks() });
function list() { const L = []; let sc = null; S.cues.forEach((c, i) => { if (c.scene !== sc) { sc = c.scene; L.push(el('h3', { textContent: sc })) } const b = el('button', {}, el('small', { textContent: `${i + 1} ${c.who}` }), c.text); b.dataset.i = i; b.onclick = () => show(i); L.push(b) }); $('#list').replaceChildren(...L) }
// ファイル名の先頭2けたを番号として、まとめて振り分ける
const upMany = async fs => { const ng = []; let n = 0; for (const f of [...fs].filter(f => !f.name.startsWith('.')).sort((a, b) => a.name < b.name ? -1 : 1)) { const id = f.name.match(/^(\d\d)(?!\d)/)?.[1]; if (!S.meta.images[id] || !/^image\//.test(f.type)) { ng.push(f.name); continue } await up(id, f); if ($('#msg').textContent) ng.push(f.name); else n++ } msg(ng.length ? `${n}枚入れました。入れられなかったファイル：${ng.slice(0, 3).join('、')}${ng.length > 3 ? ` ほか${ng.length - 3}件` : ''}（名前の先頭を「17.png」のように番号にしてください）` : ''); if (!ng.length) $('#bulkmsg').textContent = `${n}枚を番号どおりに入れました。` };
const used = () => [...new Set(S.cues.flatMap(c => [c.shot.slice(0, 2), ...(c.st?.a || []).map(a => a.i)]))], missing = () => used().filter(i => !S.have[i]); // 動画に出る順
function bulk(n) { const L = missing().slice(0, n), I = S.meta; if (!L.length) return null; const P = [...new Set(L.flatMap(i => I.images[i].who))]; return { L, t: [`添付した「人物の基準画」を見ながら、次の${L.length}枚のイラストを、1枚ずつ別々の画像として作ってください。`,
  '【作り方】\n・ChatGPTに内蔵の画像生成（$imagegen）を使う。コードで描かない。OPENAI_API_KEYは使わない。\n・毎回、添付の基準画を参照画像として渡し、顔・髪型・体格・年齢・服をそろえる。\n・1枚に1場面だけ。複数の場面を1枚に並べない。\n・作業フォルダに「完成」フォルダを作り、画像を「番号.png」の名前で保存する（例：' + L[0] + '.png）。\n・保存したら画像を開いて確かめ、人物の顔が違う、指の数がおかしい、文字が入っている場合は、1回だけ作り直す。\n・途中で利用枠が足りなくなったら、そこで止めて、できた番号と残りの番号を教える。',
  '【画風】' + I.style, '【人物】\n' + P.map(w => I.people[w]).filter(Boolean).join('\n'), ...L.map(i => `【${i}.png　${I.images[i].t}】\n${I.images[i].p}`)].join('\n\n') } }
// 絵のアドレスが作品ファイルにあれば、最初の1回だけ元のサイトから読み込み、このブラウザに保存する
async function loadSrc() { const L = used().filter(i => !S.have[i] && S.meta.images[i].src), ng = []; if (!L.length) return; let n = 0; const one = async i => { try { const q = await fetch(S.meta.images[i].src, { mode: 'cors', referrerPolicy: 'no-referrer' }); if (!q.ok) throw 0; const b = await q.blob(); await createImageBitmap(b); await put('img-' + i, b); S.have[i] = URL.createObjectURL(b) } catch { ng.push(i) } $('#prog').textContent = `いらすとやの絵を読み込んでいます（${++n} / ${L.length}）` };
  for (let k = 0; k < L.length; k += 4) await Promise.all(L.slice(k, k + 4).map(one)); cards(); list(); checks(); msg(ng.length ? `読み込めなかった絵：${ng.sort().join('、')}。「いらすとやで見る」から保存して、カードへドラッグしてください。` : '') }
let drawn = 0; const redraw = safe(async () => { const t = ++drawn, c = S.cues[cur], o = el('canvas', { width: W, height: H }); await document.fonts.ready; await draw(o.getContext('2d'), c, split(c.text)[0]); if (t === drawn) $('#cv').getContext('2d').drawImage(o, 0, 0) });
const animate = async D => { const t = ++drawn, c = S.cues[cur], o = el('canvas', { width: W, height: H }), x = o.getContext('2d'), P = split(c.text), N = P.join('').length, t0 = performance.now(); for (; ;) { const s = (performance.now() - t0) / 1000; if (t !== drawn || s > D + .4 || S.tab !== 'cut') return; let n = 0, k = 0; while (k < P.length - 1 && (n += P[k].length) / N * D <= s) k++; await draw(x, c, P[k], s, D); if (t === drawn) $('#cv').getContext('2d').drawImage(o, 0, 0); await new Promise(requestAnimationFrame) } };
function show(i) { flush(); cur = Math.max(0, Math.min(S.cues.length - 1, i)); const c = S.cues[cur]; document.querySelectorAll('#list button').forEach(b => { const on = +b.dataset.i === cur; b.setAttribute('aria-current', on); if (on) b.scrollIntoView({ block: 'nearest' }) }); $('#text').value = c.text; $('#who').value = c.who; $('#im').value = c.shot.slice(0, 2); $('#sh').value = c.shot[2]; frame() }
let editing = false;
function frame() { const c = S.cues[cur], id = c.shot.slice(0, 2); c.st && !editing ? animate(2).catch(e => msg(e.message)) : redraw(); $('#croppanel').hidden = !S.have[id] || !!c.st; if (c.st) return; if (S.have[id]) { $('#zoom').value = (cropOf(c.shot))[2]; $('#srcimg').onload = box; $('#srcimg').src = S.have[id]; if ($('#srcimg').complete) box() } }
function box() { const g = $('#srcimg'); if (!g.clientWidth) return; const [x, y, w, h] = rect(S.cues[cur].shot, g.clientWidth, g.clientHeight); Object.assign($('#box').style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' }) }
const setCrop = f => { const s = S.cues[cur].shot, v = [...(cropOf(s))]; f(v); S.crops[s] = v; box(); redraw(); later('crops', () => put('crops', S.crops)) };
const editCue = () => { const c = S.cues[cur], t = $('#text').value.replace(/\s*\n\s*/g, '').trim(); if (!t) return; Object.assign(c, { text: t, who: $('#who').value, shot: $('#im').value + $('#sh').value }); const b = $(`#list button[data-i="${cur}"]`); b.replaceChildren(el('small', { textContent: `${cur + 1} ${c.who}` }), c.text); const v = { who: c.who, text: c.text, shot: c.shot }; later('cue' + c.n, () => put('cue-' + c.n, v)); editing = true; frame(); editing = false };
function voices() { const P = people().filter(w => !S.cfg.same[w]), opts = speakers || Object.entries(VNAME); const low = x => +x === 0 ? 'そのまま' : +x < 0 ? `${-x} 低く（年上に）` : `${+x} 高く（若く）`;
  $('#voices').replaceChildren(...P.map(w => { const f = el('select', {}, ...opts.map(([i, n]) => el('option', { value: i, textContent: n }))); if (yk()) { const q = el('input', { value: presetOf({ who: w }), maxLength: 30 }); q.setAttribute('list', 'ykl'); q.onchange = () => { (S.cfg.yk ||= {})[w] = q.value.replace(/[|\r\n]/g, '').trim() || 'れいむ'; q.value = S.cfg.yk[w]; cfgSave() }; return el('div', { className: 'vc' }, el('b', { textContent: w }), el('label', {}, 'プリセット名', q)) } f.value = S.cfg.voice[w] ?? 16; f.onchange = () => { S.cfg.voice[w] = +f.value; cfgSave() };
    const o = el('span', { textContent: low(S.cfg.pitch[w] || 0) }), p = el('input', { type: 'range', min: -4, max: 3, step: .2 }); p.value = S.cfg.pitch[w] || 0; p.oninput = () => { o.textContent = low(p.value); S.cfg.pitch[w] = +p.value; cfgSave() };
    const so = el('span'), sr = el('input', { type: 'range', min: .7, max: 1.6, step: .05 }), sshow = () => { sr.value = voiceOf({ who: w }).speed; so.textContent = voiceOf({ who: w }).speed + '倍' }; sshow(); sr.oninput = () => { S.cfg.rate[w] = +sr.value; so.textContent = sr.value + '倍'; cfgSave() };
    f.addEventListener('change', sshow);
    const t = el('button', { textContent: '試しに聞く', hidden: !live }); t.onclick = safe(async () => { t.disabled = true; try { actx().resume(); const c = S.cues.filter(c => c.who === w).sort((a, b) => Math.abs(a.text.length - 28) - Math.abs(b.text.length - 28))[0]; await play(await pcm(c, true)) } finally { t.disabled = false } });
    const also = Object.keys(S.cfg.same).filter(k => S.cfg.same[k] === w); return el('div', { className: 'vc' }, el('b', { textContent: w + (also.length ? `（${also.join('・')}も同じ声）` : '') }), el('label', {}, '声', f), el('label', {}, '話す速さ：', so, sr), t, el('details', { hidden: !live }, el('summary', { textContent: '声の高さも変える' }), el('label', {}, '高さ：', o, p))) })) }
const cfgSave = () => later('cfg', () => put('cfg', S.cfg));
async function checks() { const miss = ids().filter(i => i !== '00' && !S.have[i] && used().includes(i)); let nv = 0; const K = new Set(await idb.keys().catch(() => [])); S.cues.forEach(c => { if (yk() ? !K.has(ykKey(c)) : !K.has(keyOf(c)) && !K.has(wavKey(c))) nv++ }); const L = [];
  if (miss.length) L.push(el('li', { textContent: `画像がまだない（${miss.length}枚）：${miss.join('、')}` })); const sm = [...new Set(S.cues.map(c => seSlot(c.st?.se)).filter(k => SE[k] && !K.has('se/' + k)))]; if (sm.length) L.push(el('li', { textContent: `効果音がまだない（鳴らずに書き出します）：${sm.map(k => SE[k][0]).join('、')}` })); if (nv) L.push(el('li', { textContent: `声がまだないセリフ：${nv} / ${S.cues.length}` }));
  let n = 0, p; S.cues.forEach((c, i) => { n = c.shot === p ? n + c.text.length : c.text.length; p = c.shot; if (n > 95 && !c.st) { const b = el('button', { textContent: '開く' }); b.onclick = () => { cur = i; tab('cut') }; L.push(el('li', {}, `同じ絵が15秒以上続く：${i + 1}番「${c.text.slice(0, 14)}…」 `, b)); n = 0 } }); $('#checks').replaceChildren(...(L.length ? L : [el('li', { textContent: '問題は見つかりませんでした' })])) }
function tab(t) { if (!loaded) return; flush(); document.querySelectorAll('main>section').forEach(s => s.hidden = s.id !== t); document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.t === t)); S.tab = t; scrollTo(0, 0); if (t === 'cut') show(cur); if (t === 'out') checks() }

// ---------- 書き出し ----------
const job = (m, v) => { $('#jobm').textContent = m; $('#jobp').value = v };
const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0) });
async function render(limit) {
  if (!('VideoEncoder' in window)) throw Error('このブラウザでは動画を書き出せません。パソコンの最新のChromeで開いてください。'); flush(); abort = false;
  const cues = S.cues.slice(0, limit), parts = [], fx = []; let pos = 0, prev = null, silent = 0; await document.fonts.ready;
  for (let i = 0; i < cues.length; i++) { if (abort) return; const c = cues[i]; job(`声をそろえています（${i + 1} / ${cues.length}）`, i / cues.length * .4); let d = await pcm(c, true); if (!d) { silent++; d = new Float32Array(Math.round(c.text.length / 5.8 / voiceOf(c).speed * SR)) } if (prev !== null) pos += Math.round((prev === c.scene ? S.cfg.gap : S.cfg.sgap) * SR); prev = c.scene; parts.push({ c, d, pos }); const e = c.st?.se && await sePcm(c.st.se); if (e) fx.push({ d: e, pos }); pos += d.length } pos += Math.round(SR * 1.5);
  const shots = []; for (const { c, d, pos: p } of parts) { const x = split(c.text), n = x.join('').length; let t = p; for (const s of x) { shots.push({ c, s, f: Math.round(t / SR * FPS), c0: p / SR, D: d.length / SR }); t += d.length * s.length / n } } shots[0].f = 0; const end = Math.round(pos / SR * FPS);
  const A = { sampleRate: SR, numberOfChannels: 1, bitrate: 160000 }, aac = (await AudioEncoder.isConfigSupported({ ...A, codec: 'mp4a.40.2' }).catch(() => ({}))).supported;
  let V; for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']) for (const hw of ['prefer-hardware', 'no-preference']) { const v = { codec, width: W, height: H, bitrate: 5e6, framerate: FPS, latencyMode: 'quality', hardwareAcceleration: hw, avc: { format: 'avc' } }; if (!V && (await VideoEncoder.isConfigSupported(v).catch(() => ({}))).supported) V = v } if (!V) throw Error('このブラウザは動画の圧縮に対応していません。最新のChromeで開いてください。');
  const mux = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H, frameRate: FPS }, audio: { codec: aac ? 'aac' : 'opus', sampleRate: SR, numberOfChannels: 1 }, fastStart: 'in-memory' });
  let bad = null; const ve = new VideoEncoder({ output: (c, m) => mux.addVideoChunk(c, m), error: e => bad = e }); ve.configure(V); const ae = new AudioEncoder({ output: (c, m) => mux.addAudioChunk(c, m), error: e => bad = e }); ae.configure({ ...A, codec: aac ? 'mp4a.40.2' : 'opus' });
  const close = () => { for (const e of [ve, ae]) if (e.state !== 'closed') e.close() };
  try {
    const N = SR; let pi = 0; for (let t = 0; t < pos; t += N) { if (abort) return; const n = Math.min(N, pos - t), b = new Float32Array(n); while (pi < parts.length && parts[pi].pos + parts[pi].d.length <= t) pi++; for (let k = pi; k < parts.length && parts[k].pos < t + n; k++) { const q = parts[k], a = Math.max(t, q.pos), z = Math.min(t + n, q.pos + q.d.length); b.set(q.d.subarray(a - q.pos, z - q.pos), a - t) } for (const q of fx) if (q.pos < t + n && q.pos + q.d.length > t) addTo(b, q.d, q.pos - t); const ad = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: n, numberOfChannels: 1, timestamp: t / SR * 1e6, data: b }); ae.encode(ad); ad.close(); if (bad) throw bad; while (ae.encodeQueueSize > 20) await tick() }
    const cv = el('canvas', { width: W, height: H }), x = cv.getContext('2d', { alpha: false }); let last = -1;
    for (let i = 0; i < shots.length; i++) { const z = i + 1 < shots.length ? shots[i + 1].f : end; const Q = shots[i], mv = !!Q.c.st; await draw(x, Q.c, Q.s, 0, Q.D); const base = new VideoFrame(cv, { timestamp: 0 });
      try { for (let f = shots[i].f; f < z; f++) { if (abort) return; if (mv) await draw(x, Q.c, Q.s, Math.max(0, f / FPS - Q.c0), Q.D); const v = new VideoFrame(mv ? cv : base, { timestamp: Math.round(f / FPS * 1e6), duration: Math.round(1e6 / FPS) }); ve.encode(v, { keyFrame: f === shots[i].f || f - last >= FPS * 4 && (last = f, true) }); if (f === shots[i].f) last = f; v.close(); if (bad) throw bad; while (ve.encodeQueueSize > 12) await tick() } } finally { base.close() }
      job(`動画を作っています（${i + 1} / ${shots.length}コマ）`, .4 + .6 * (i + 1) / shots.length); await tick() }
    await ae.flush(); await ve.flush(); if (bad) throw bad; mux.finalize();
  } finally { close() }
  const sec = Math.round(pos / SR); job(`完成：${Math.floor(sec / 60)}分${sec % 60}秒${silent ? `（${silent}か所は声がなく無音）` : ''}`, 1); return new Blob([mux.target.buffer], { type: 'video/mp4' });
}
const start = n => safe(async () => { $('#mv').hidden = true; $('#jobw').hidden = false; $('#go').disabled = $('#pv').disabled = true; $('#stop').hidden = false; try { const b = await render(n); if (!b) { $('#jobw').hidden = true; return } if (out) URL.revokeObjectURL(out.u); out = { b, u: URL.createObjectURL(b), n: n ? fname() + '_試し.mp4' : fname() + '.mp4' }; $('#video').src = out.u; $('#mv').hidden = false } catch (e) { $('#jobw').hidden = true; throw e } finally { $('#go').disabled = $('#pv').disabled = false; $('#stop').hidden = true; checks() } });
async function saveFile(name, blob) { if (window.claude?.use) { const d = await claude.use('downloads'); if (!d) throw Error('この画面では保存できません。パソコンのブラウザで開いてください。'); try { await d.save({ filename: name, data: blob }) } catch (e) { if (e.code !== 'declined') throw e } } else { const u = URL.createObjectURL(blob); el('a', { href: u, download: name }).click(); setTimeout(() => URL.revokeObjectURL(u), 60000) } }

// ---------- 操作 ----------
document.querySelectorAll('nav button').forEach(b => b.onclick = () => tab(b.dataset.t));
$('#file').onchange = e => up(pick, e.target.files[0]); $('#prev').onclick = () => show(cur - 1); $('#next').onclick = () => show(cur + 1);
$('#text').oninput = $('#who').onchange = $('#im').onchange = $('#sh').onchange = editCue;
$('#bulk').onclick = safe(async () => { const b = bulk(+$('#bulkn').value); if (!b) { $('#bulkmsg').textContent = '動画に使う絵は、すべてそろっています。'; return } await navigator.clipboard.writeText(b.t); $('#bulkmsg').textContent = `${b.L.join('、')} の指示をコピーしました。基準画と一緒に貼り付けてください。` });
$('#base').onclick = safe(async () => { if (!S.have['00']) throw Error('00の絵がまだありません。'); await saveFile('00_人物の基準画.jpg', await (await fetch(S.have['00'])).blob()) });
$('#many').onclick = () => { $('#manyf').value = ''; $('#manyf').click() }; $('#manyf').onchange = e => upMany(e.target.files); $('#img').ondragover = e => e.preventDefault(); $('#img').ondrop = e => { e.preventDefault(); upMany(e.dataTransfer.files) };
$('#src').onclick = e => { const r = $('#srcimg').getBoundingClientRect(); setCrop(v => { v[0] = (e.clientX - r.left) / r.width; v[1] = (e.clientY - r.top) / r.height }) }; $('#zoom').oninput = () => setCrop(v => v[2] = +$('#zoom').value); addEventListener('resize', () => S.tab === 'cut' && box());
$('#play').onclick = safe(async () => { actx().resume(); const d = await pcmPlay(S.cues[cur]); if (!d) throw Error('このセリフの声はまだありません。「声と読み」で声を入れてください。'); await play(d); if (S.cues[cur].st) animate(d.length / SR).catch(e => msg(e.message)) });
for (const k of ['speed', 'gap', 'sgap']) $('#' + k).onchange = e => { const v = +e.target.value, [a, b] = { speed: [.5, 2], gap: [0, 5], sgap: [0, 10] }[k]; if (!(v >= a && v <= b)) { msg(`${a}から${b}の数字を入れてください。`); e.target.value = S.cfg[k]; return } msg(); S.cfg[k] = v; cfgSave(); voices() };
$('#read').oninput = () => { const R = {}; let bad = ''; for (const l of $('#read').value.split('\n')) { if (!l.trim()) continue; const i = l.indexOf('='); if (i < 1 || !l.slice(i + 1).trim()) { bad = l; continue } R[l.slice(0, i).trim()] = l.slice(i + 1).trim() } S.read = R; later('read', () => { msg(bad ? '読み辞書で書きかけの行があります：' + bad : ''); put('read', R) }, 900) };
$('#retry').onclick = connect; $('#engine').onchange = () => { S.cfg.engine = $('#engine').value; cfgSave(); connect(); checks() };
$('#ykcmd').onclick = safe(async () => { const q = await ykCommand($('#ykall').checked); if (!q) { $('#ykstate').textContent = '声はすべて入っています。作り直すときは「全部作り直す」にチェックを入れてください。'; return } await navigator.clipboard.writeText(q.t); $('#ykstate').textContent = `${q.n}個分のコマンドをコピーしました。ターミナルに貼り付けて return を押してください。` });
$('#ykpick').onclick = () => { $('#wavs').value = ''; $('#wavs').click() };
$('#sepick').onclick = () => { seTo = null; $('#sef').value = ''; $('#sef').click() }; $('#sef').onchange = e => takeSe(e.target.files, e.target.files.length === 1 ? seTo : null); $('#sebox').ondragover = e => e.preventDefault(); $('#sebox').ondrop = e => { e.preventDefault(); e.stopPropagation(); takeSe(e.dataTransfer.files) }; $('#vvtxt').onclick = safe(() => saveFile('VOICEVOX_' + fname() + '.txt', new Blob([S.cues.map(c => { const i = voiceOf(c).id; return `${(speakers || []).find(x => x[0] === i)?.[1] || VNAME[i]},${reading(c.text).replace(/,/g, '、')}` }).join('\n')], { type: 'text/plain' })));
const takeWavs = safe(async fs => { const W = [...fs].filter(f => /\.wav$/i.test(f.name)); if (!W.length) throw Error('WAVファイルを入れてください。'); let n = 0; const ng = []; for (const f of W) { const m = f.name.match(/^0*(\d+)/), c = m && S.cues[m[1] - 1]; if (c) { await idb.set(yk() ? ykKey(c) : wavKey(c), f.slice(0, f.size, 'audio/wav')); n++ } else ng.push(f.name) } await checks(); $(yk() ? '#ykstate' : '#vvstate').textContent = `声を${n}個入れました（セリフは全部で${S.cues.length}個）。`; if (ng.length) throw Error(`番号が分からず入れられなかったファイル：${ng.slice(0, 3).join('、')}`) });
$('#wavpick').onclick = () => { $('#wavs').value = ''; $('#wavs').click() }; $('#wavs').onchange = e => takeWavs(e.target.files); $('#voice').ondragover = e => e.preventDefault(); $('#voice').ondrop = e => { e.preventDefault(); takeWavs(e.dataTransfer.files) };
$('#makeall').onclick = safe(async () => { const b = $('#makeall'); b.disabled = true; try { for (let i = 0; i < S.cues.length; i++) { b.textContent = `作っています（${i + 1} / ${S.cues.length}）`; await blobFor(S.cues[i], true) } } finally { b.disabled = false; b.textContent = '全員の声をまとめて作る' } });
const seKey = name => { const n = name.normalize('NFKC').toLowerCase().replace(/\.[^.]+$/, '').replace(/[\s_()「」・]/g, ''), A = Object.entries(SE); const nn = t => t.normalize('NFKC').toLowerCase().replace(/[\s_()「」・]/g, ''); return (A.find(([, v]) => n === nn(v[0]) || n === nn(v[1])) || A.find(([, v]) => n.startsWith(nn(v[1])) || n.startsWith(nn(v[0]))) || (/^don-?1/.test(n) ? ['don'] : []))[0] };
const takeSe = safe(async (fs, to) => { let n = 0; const ng = [], bad = []; for (const f of fs) { const k = to || seKey(f.name); if (!k) { ng.push(f.name); continue } try { await new OfflineAudioContext(1, 1, SR).decodeAudioData(await f.arrayBuffer()) } catch { bad.push(f.name); continue } await idb.set('se/' + k, f.slice(0, f.size, f.type)); delete seBuf[k]; n++ } seUI(); checks(); const m = [n && `${n}個の音を登録しました。`, ng.length && `どの音か分からないファイル：${ng.slice(0, 3).join('、')}。使いたい音の「ファイルを選ぶ」から入れてください。`, bad.length && `音として読めないファイル：${bad.slice(0, 3).join('、')}。保存し直してください。`].filter(Boolean).join(' '); $('#semsg').textContent = m });
// 作品ファイル：台本・設定・絵を1つに。声は作り直せるので含めない
const fname = () => S.meta?.name || 'hidamari';
const b64 = b => new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ng(r.error); r.readAsDataURL(b) });
$('#bk').onclick = safe(async () => { if (!S.meta) throw Error('先に作品ファイルを開いてください。'); flush(); const d = { app: 'hidamari', v: 2, meta: S.meta, read: S.read, cfg: S.cfg, crops: S.crops, own: S.own, cues: S.cues, img: {} }; for (const i of ids()) if (S.have[i]) d.img[i] = await b64(await (await fetch(S.have[i])).blob()); await saveFile(fname() + '_作品.json', new Blob([JSON.stringify(d)], { type: 'application/json' })) });
const choose = () => { $('#bkf').value = ''; $('#bkf').click() }; $('#rs').onclick = $('#first').onclick = choose; $('#sample').onclick = safe(async () => openWork(await (await fetch('sample.json', { cache: 'no-cache' })).blob()));
$('#bkf').onchange = e => openWork(e.target.files[0]); $('#empty').ondragover = e => e.preventDefault(); $('#empty').ondrop = e => { e.preventDefault(); openWork(e.dataTransfer.files[0]) };
const openWork = safe(async f => { if (!loaded) throw Error('読み込みが終わってから操作してください'); let d; try { d = JSON.parse(await f.text()) } catch { throw Error('作品ファイルを読めませんでした。') }
  const im = d?.meta?.images; if (d?.app !== 'hidamari' || ![2, 3].includes(d.v) || !im || !Array.isArray(d.cues) || !d.cues.length || !d.cues.every(c => c.who && c.text && /^\d\d[WLRC]$/.test(c.shot) && im[c.shot.slice(0, 2)])) throw Error('ひだまり工房の作品ファイルではありません。');
  if (d.se && !db) for (const [k, u] of Object.entries(d.se)) if (SE[k] && /^data:audio\//.test(u)) { await idb.set('se/' + k, await (await fetch(u)).blob()); delete seBuf[k] } // 手元の作品ファイルに入れた効果音
  if (d.update && !db && S.meta && S.meta.name === d.meta.name) { // 同じ話の更新：自分で直したセリフ・声・絵は残す
    if (!confirm('絵の一覧と割り当てを新しくします。直したセリフ、声の設定、入れた絵はそのまま残ります。更新しますか？')) return; flush(); await Promise.all(Object.values(queue));
    const rows = {}; for (const k of await idb.keys()) if (k.startsWith('work/')) rows[k.slice(5)] = await idb.get(k);
    const old = rows.base.cues; d.cues.forEach((c, n) => { const e = rows['cue-' + n]; if (e && old[n] && e.shot === old[n].shot) e.shot = c.shot }); rows.base = { meta: d.meta, cues: d.cues.map((c, n) => ({ n, scene: c.scene || '', who: c.who, text: c.text, shot: c.shot, ...(c.st && { st: c.st }) })) };
    await idb.swap(rows); location.reload(); return }
  if (S.meta && S.meta.name !== 'mihon' && !confirm('いま開いている作品を、選んだファイルの内容に置き換えます。残したい変更があれば、先に「作品を保存」を押してください。置き換えますか？')) return;
  flush(); await Promise.all(Object.values(queue)); const pics = {}; for (const [i, u] of Object.entries(d.img || {})) if (im[i] && /^data:image\/(jpeg|png);base64,/.test(u)) pics[i] = new Blob([Uint8Array.from(atob(u.split(',')[1]), c => c.charCodeAt(0))], { type: u.slice(5, u.indexOf(';')) });
  const cues = d.cues.map((c, n) => ({ n, scene: c.scene || '', who: c.who, text: c.text, shot: c.shot, ...(c.st && { st: c.st }) })), rows = { read: d.read || {}, cfg: d.cfg || {}, crops: d.crops || {}, own: d.own || {} };
  if (db) { if (d.meta.name !== S.meta.name) throw Error('このページでは、別の話の作品ファイルは開けません。'); const jobs = Object.entries(rows).map(([k, v]) => put(k, v)); for (const c of cues) if (S.cues[c.n]) jobs.push(put('cue-' + c.n, { who: c.who, text: c.text, shot: c.shot, ...(c.st && { st: c.st }) })); for (const [i, b] of Object.entries(pics)) jobs.push(put('img-' + i, (await assets.upload(b)).id)); await Promise.all(jobs) }
  else { for (const [i, b] of Object.entries(pics)) rows['img-' + i] = b; await idb.swap({ ...rows, base: { meta: d.meta, cues } }) }
  location.reload() });
$('#go').onclick = start(); $('#pv').onclick = start(12); $('#stop').onclick = () => abort = true; $('#dl').onclick = safe(() => saveFile(out.n, out.b));

(async () => { try {
  const get = async (u, j) => { const r = await fetch(u); if (!r.ok) throw Error(u + ' を読めませんでした'); return j ? r.json() : r.text() };
  const rows = await loadAll(); let base = rows.base, rd = {}, seed = [];
  if (db) { const [t, meta, r] = await Promise.all([get('data/script.txt'), get('data/images.json', 1), get('data/readings.json', 1)]); base = { meta, cues: parse(t) }; rd = r; seed = meta.seed || [] }
  if (!base) { $('#prog').textContent = ''; $('#empty').hidden = false; $('#bk').hidden = $('#rs').hidden = true; return }
  const meta = S.meta = base.meta; S.cues = base.cues; S.read = rows.read || rd; S.crops = rows.crops || {}; S.own = rows.own || {}; S.cfg = { ...S.cfg, ...meta.cfg, ...rows.cfg };
  S.cues.forEach(c => Object.assign(c, rows['cue-' + c.n] || {})); seed.forEach(i => S.have[i] = `img/${i}.jpg`); for (const i of ids()) { const v = rows['img-' + i]; if (v) S.have[i] = v instanceof Blob ? URL.createObjectURL(v) : '/_blob/' + v }
  $('nav').hidden = false; if (meta.name === 'mihon' && location.hash === '#mihon') { history.replaceState(null, '', location.pathname); $('#sample').click(); return } // 見本を最新に
  $('#who').replaceChildren(...people().map(w => el('option', { textContent: w }))); $('#im').replaceChildren(...ids().filter(i => i !== '00').map(i => el('option', { value: i, textContent: `${i} ${meta.images[i].t}` })));
  for (const k of ['speed', 'gap', 'sgap']) $('#' + k).value = S.cfg[k]; $('#read').value = Object.entries(S.read).map(x => x.join('=')).join('\n'); cards(); list(); tab('img'); loadSrc(); connect(); seUI(); if (!db) navigator.storage?.persist?.();
} catch (e) { $('#prog').textContent = ''; msg(e.message) } })();
