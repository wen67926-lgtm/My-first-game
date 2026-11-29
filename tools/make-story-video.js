#!/usr/bin/env node
// 故事短片產生器
// 用法：node tools/make-story-video.js stories/<故事資料夾> [--silent]
//
// 故事資料夾裡要有：
//   story.json         標題、每頁中英文、單字跟讀（格式見 stories/雨天裡的小狗/story.json）
//   1.jpg、2.jpg ...   每頁一張圖（.jpg / .jpeg / .png / .webp 都可以），編號對應頁數
// 輸出：同一個資料夾裡的 <標題>.mp4（1080x1920 直式，1080p）
//
// 配音：預設用微軟語音（edge-tts，需要能連到 speech.platform.bing.com）自動朗讀，
//       每頁停留時間會跟著聲音長度調整。加 --silent 就做沒有聲音的版本。

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

// ===== 可以調整的設定 =====
const SECONDS = { cover: 3.5, page: 6.5, word: 4.5 }; // 無聲版：每種頁面停留幾秒
const FADE = 0.5;                                     // 換頁淡入淡出秒數
const SCALE = 1.5;                                    // 畫質：1 = 720p，1.5 = 1080p
const COLORS = { bg: '#143a2c', card: '#fbf6e6', text: '#143a2c', en: '#3d5a4c', num: '#cfe0d6' };
const VOICE = { zh: 'zh-TW-HsiaoChenNeural', en: 'en-US-JennyNeural' }; // 中文、英文的聲音
const RATE = '-10%';          // 說話速度（負的比較慢，適合學習）
const LEAD = 0.7;             // 換頁後等幾秒才開始唸
const TAIL = 1.2;             // 唸完後再停幾秒才換頁
const GAP = 0.7;              // 中文和英文之間停幾秒
const FOLLOW_GAP = 2.0;       // 單字跟讀：唸完留幾秒讓人跟著唸
// ==========================

const argv = process.argv.slice(2);
const silent = argv.includes('--silent');
const storyArg = argv.find(a => !a.startsWith('--'));
const storyDir = path.resolve(storyArg || '');
const jsonPath = path.join(storyDir, 'story.json');
if (!storyArg || !fs.existsSync(jsonPath)) {
  console.error('找不到 story.json。用法：node tools/make-story-video.js stories/<故事資料夾>');
  process.exit(1);
}
const story = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
const total = story.pages.length;

function findImage(n) {
  for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
    const f = path.join(storyDir, `${n}.${ext}`);
    if (fs.existsSync(f)) return f;
  }
  console.error(`缺少第 ${n} 頁的圖片（請放 ${n}.jpg 或 ${n}.png）`);
  process.exit(1);
}
const images = story.pages.map((_, i) => findImage(i + 1));

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const pad = n => String(n).padStart(2, '0');
const C = COLORS;
const css = `
*{margin:0;padding:0;box-sizing:border-box}
body{width:720px;height:1280px;background:${C.bg};color:${C.text};position:relative;overflow:hidden;
  font-family:"WenQuanYi Zen Hei","Noto Sans CJK TC","PingFang TC","Microsoft JhengHei",sans-serif}
.img{position:absolute;left:0;top:100px;width:720px;height:720px;object-fit:cover}
.card{position:absolute;left:0;top:820px;width:720px;height:360px;background:${C.card};padding:40px 36px}
.zh{font-size:38px;-webkit-text-stroke:1.2px ${C.text};line-height:1.45}
.en{font-size:29px;line-height:1.4;margin-top:22px;color:${C.en};font-family:"DejaVu Sans",Arial,sans-serif}
.num{position:absolute;left:44px;top:1205px;color:${C.num};font-size:24px;letter-spacing:2px;font-family:"DejaVu Sans",Arial,sans-serif}
.title{position:absolute;left:0;top:820px;width:720px;height:460px;display:flex;align-items:center;justify-content:center;
  flex-direction:column;gap:20px;
  text-align:center;padding:0 30px;color:${C.card};font-size:76px;-webkit-text-stroke:2px ${C.card};letter-spacing:8px}
.series{font-size:34px;-webkit-text-stroke:0.8px ${C.card};letter-spacing:6px;color:${C.num}}
.head{position:absolute;top:30px;width:720px;text-align:center;color:${C.card};font-size:34px;-webkit-text-stroke:1px ${C.card};letter-spacing:4px}
.word{position:absolute;left:0;top:820px;width:720px;height:360px;background:${C.card};display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:18px}
.wzh{font-size:84px;-webkit-text-stroke:2px ${C.text};letter-spacing:6px}
.wen{font-size:78px;font-weight:bold;font-family:"DejaVu Sans",Arial,sans-serif}
.wnum{position:absolute;top:1205px;width:720px;text-align:center;color:${C.num};font-size:24px;font-family:"DejaVu Sans",Arial,sans-serif}
`;
const img = n => `<img class="img" src="file://${images[n - 1]}">`;

// 每個畫面：[內容 HTML, 無聲版秒數, 要唸的內容]
// 要唸的內容是一串：{ zh: '...' } / { en: '...' } / { gap: 秒數 }
// 系列作可以在 story.json 加 "series"（例如「夜市美食 第 1 集」），會顯示在標題上方
const seriesHtml = story.series ? `<div class="series">${esc(story.series)}</div>` : '';
const slides = [[`${img(1)}<div class="title">${seriesHtml}<div>${esc(story.title)}</div></div>`, SECONDS.cover,
  story.series ? [{ zh: story.series }, { gap: 0.4 }, { zh: story.title }] : [{ zh: story.title }]]];
story.pages.forEach((p, i) => slides.push([
  `${img(i + 1)}<div class="card"><div class="zh">${esc(p.zh)}</div><div class="en">${esc(p.en)}</div></div>
   <div class="num">${pad(i + 1)} / ${pad(total)}</div>`, SECONDS.page,
  // 字幕和唸的內容可以不一樣：加 "zhSay" / "enSay" 就會唸這個，字幕還是顯示 zh / en
  [{ zh: p.zhSay || p.zh }, { gap: GAP }, { en: p.enSay || p.en }]]));
(story.words || []).forEach(w => slides.push([
  `<div class="head">單字跟讀</div>${img(w.page)}
   <div class="word"><div class="wzh">${esc(w.zh)}</div><div class="wen">${esc(w.en)}</div></div>
   <div class="wnum">${w.page} / ${total}</div>`, SECONDS.word,
  [{ zh: w.zhSay || w.zh }, { gap: GAP }, { en: w.enSay || w.en }, { gap: FOLLOW_GAP }, { en: w.enSay || w.en }]]));

const duration = f => parseFloat(execFileSync('ffprobe',
  ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());

// 把一個畫面要唸的內容做成一個 wav 檔，回傳秒數
function makeNarration(parts, out, work) {
  const pieces = [];
  parts.forEach((part, k) => {
    const wav = path.join(work, `part-${k}.wav`);
    if (part.gap) {
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono',
        '-t', String(part.gap), wav]);
    } else {
      const lang = part.zh ? 'zh' : 'en';
      const mp3 = path.join(work, `part-${k}.mp3`);
      // story.json 裡可以用 "voice" 換這個故事的聲音，例如：
      // "voice": { "zh": "zh-TW-HsiaoYuNeural", "zhPitch": "+25Hz", "en": "en-US-AnaNeural" }
      const v = story.voice || {};
      const ttsArgs = ['--voice', v[lang] || VOICE[lang], `--rate=${v.rate || RATE}`,
        `--pitch=${v[lang + 'Pitch'] || '+0Hz'}`, '--text', part[lang], '--write-media', mp3];
      if (process.env.HTTPS_PROXY) ttsArgs.unshift('--proxy', process.env.HTTPS_PROXY);
      execFileSync('edge-tts', ttsArgs, { stdio: ['ignore', 'ignore', 'inherit'] });
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp3, '-ar', '24000', '-ac', '1', wav]);
    }
    pieces.push(wav);
  });
  const list = path.join(work, 'list.txt');
  fs.writeFileSync(list, pieces.map(p => `file '${p}'`).join('\n'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, out]);
  return duration(out);
}

(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'story-'));
  const browser = await chromium.launch();
  // 版面用 720x1280 排，畫成 1.5 倍 → 1080x1920（1080p）
  const page = await browser.newPage({ viewport: { width: 720, height: 1280 }, deviceScaleFactor: SCALE });
  const pngs = [];
  for (let i = 0; i < slides.length; i++) {
    const htmlFile = path.join(work, 'slide.html');
    fs.writeFileSync(htmlFile, `<html><head><meta charset="utf-8"><style>${css}</style></head><body>${slides[i][0]}</body></html>`);
    await page.goto('file://' + htmlFile, { waitUntil: 'load' });
    const png = path.join(work, `${pad(i)}.png`);
    await page.screenshot({ path: png });
    pngs.push(png);
  }
  await browser.close();

  // 配音：每個畫面做一段聲音，畫面停留時間 = 等待 + 聲音 + 結尾停頓
  const secs = slides.map(s => s[1]);
  const voices = [];
  if (!silent) {
    for (let i = 0; i < slides.length; i++) {
      console.log(`配音中… ${i + 1} / ${slides.length}`);
      const wav = path.join(work, `voice-${pad(i)}.wav`);
      const len = makeNarration(slides[i][2], wav, work);
      voices.push(wav);
      secs[i] = LEAD + len + TAIL;
    }
  }

  // 用 ffmpeg 把畫面接成影片，換頁淡入淡出
  const args = ['-v', 'error', '-y'];
  slides.forEach((s, i) => args.push('-loop', '1', '-t', secs[i].toFixed(2), '-framerate', '24', '-i', pngs[i]));
  voices.forEach(v => args.push('-i', v));
  const filters = [];
  const starts = [0];
  let prev = '[0]', offset = 0;
  for (let i = 1; i < slides.length; i++) {
    offset += secs[i - 1] - FADE;
    starts.push(offset);
    filters.push(`${prev}[${i}]xfade=transition=fade:duration=${FADE}:offset=${offset.toFixed(2)}[v${i}]`);
    prev = `[v${i}]`;
  }
  const length = secs.reduce((a, s) => a + s, 0) - FADE * (slides.length - 1);
  filters.push(`${prev}fade=t=in:st=0:d=0.5,fade=t=out:st=${(length - 0.8).toFixed(2)}:d=0.8,format=yuv420p[out]`);
  const maps = ['-map', '[out]'];
  if (voices.length) {
    // 把每段聲音放到對應畫面開始後 LEAD 秒的位置
    const labels = voices.map((_, i) => {
      const ms = Math.round((starts[i] + LEAD) * 1000);
      filters.push(`[${slides.length + i}]adelay=${ms}:all=1[a${i}]`);
      return `[a${i}]`;
    });
    filters.push(`${labels.join('')}amix=inputs=${voices.length}:normalize=0:duration=longest,apad[aout]`);
    maps.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '128k');
  }
  const out = path.join(storyDir, silent ? `${story.title}_無聲版.mp4` : `${story.title}.mp4`);
  args.push('-filter_complex', filters.join(';'), ...maps, '-c:v', 'libx264', '-crf', '20', '-r', '24',
    '-t', length.toFixed(2), '-movflags', '+faststart', out);
  execFileSync('ffmpeg', args, { stdio: 'inherit' });
  fs.rmSync(work, { recursive: true, force: true });
  console.log(`完成：${out}（約 ${Math.round(length)} 秒）`);
})();
