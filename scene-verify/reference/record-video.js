// Record a clip of a procedural scene — vertical or horizontal, parameterizable duration.
// Streams MediaRecorder chunks (1s timeslices) to disk via exposeFunction, so there is NO single
// giant base64 CDP transfer. Output: .webm (VP9). Drives ?flythrough=1 (deterministic camera).
//
// WHY STREAMING (bug fixed): the old version returned ONE giant base64 blob from page.evaluate over
// CDP. For short clips (5s) that's fine, but recording 60–120s of HIGH-ENTROPY scenes (moiré, dense
// voronoi/particles) the transfer EXCEEDS puppeteer's default protocolTimeout (180s) and fails with
// "Runtime.callFunctionOn timed out" (observed on 3/6 long clips). Raising protocolTimeout alone was
// not enough. Streaming small ~1–3MB chunks to a WriteStream avoids the huge blob entirely.
//
// Usage: node record-video.js <fileURL|absPath> <horizontal|vertical> <seconds> <outPath.webm> [extraQuery]
//   node record-video.js "file:///.../index.html" vertical 60 video_v.webm
//   node record-video.js "file:///.../index.html" vertical 60 out.webm "preset=3"   // appended to URL
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const EDGE = process.env.BROWSER_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const RAW = process.argv[2];
const ORIENT = (process.argv[3] || 'horizontal').toLowerCase();
const SECS = Math.max(1, +(process.argv[4] || 5));
const OUT = process.argv[5] || 'video.webm';
const EXTRA = process.argv[6] ? ('&' + process.argv[6].replace(/^&/, '')) : '';
const W = ORIENT === 'vertical' ? 1080 : 1920;
const H = ORIENT === 'vertical' ? 1920 : 1080;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// accept either a file:// URL or a bare path
const URL = /^[a-z]+:\/\//i.test(RAW) ? RAW : ('file:///' + RAW.replace(/\\/g, '/').replace(/^\/+/, ''));

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: false,
    protocolTimeout: 600000,
    defaultViewport: { width: W, height: H, deviceScaleFactor: 1 },
    args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=default',
           '--force-color-profile=srgb', '--hide-scrollbars', `--window-size=${W + 16},${H + 90}`,
           '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  await page.goto(`${URL}?flythrough=1${EXTRA}`, { waitUntil: 'load' });
  try { await page.waitForFunction('window.__ready===true', { timeout: 20000 }); } catch {}
  await sleep(800);

  const out = fs.createWriteStream(OUT);
  let resolveDone; const done = new Promise(r => (resolveDone = r));
  let bytes = 0, chunks = 0;
  await page.exposeFunction('__chunk', (b64) => { const b = Buffer.from(b64, 'base64'); bytes += b.length; chunks++; out.write(b); });
  await page.exposeFunction('__done', () => { out.end(() => resolveDone()); });

  await page.evaluate((secs) => {
    const canvas = document.getElementById('c');
    if (!canvas || !canvas.captureStream) { window.__done(); return; }
    const stream = canvas.captureStream(60);
    let mime = 'video/webm;codecs=vp9';
    if (!MediaRecorder.isTypeSupported(mime)) mime = 'video/webm;codecs=vp8';
    if (!MediaRecorder.isTypeSupported(mime)) mime = 'video/webm';
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 16_000_000 });
    const toB64 = (buf) => { let bin = ''; const u = new Uint8Array(buf); const CH = 0x8000;
      for (let i = 0; i < u.length; i += CH) bin += String.fromCharCode.apply(null, u.subarray(i, i + CH));
      return btoa(bin); };
    rec.ondataavailable = async (e) => { if (e.data && e.data.size) { const buf = await e.data.arrayBuffer(); window.__chunk(toB64(buf)); } };
    rec.onstop = () => { window.__done(); };
    rec.start(1000);                       // 1s timeslices -> periodic small chunks (no giant transfer)
    setTimeout(() => rec.stop(), secs * 1000);
  }, SECS);

  const guard = setTimeout(() => resolveDone(), (SECS + 90) * 1000);   // never hang forever
  await done; clearTimeout(guard);
  await sleep(300);
  console.log(`VIDEO ${OUT} ${ORIENT} ${W}x${H} ${SECS}s ${(bytes / 1024 / 1024).toFixed(2)}MB (${chunks} chunks)`);
  await browser.close();
})().catch(e => { console.error('VIDEO ERROR:', e); process.exit(2); });
