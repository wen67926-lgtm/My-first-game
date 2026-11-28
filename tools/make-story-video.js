#!/usr/bin/env node
// 故事短片產生器
// 用法：node tools/make-story-video.js stories/<故事資料夾>
//
// 故事資料夾裡要有：
//   story.json         標題、每頁中英文、單字跟讀（格式見 stories/雨天裡的小狗/story.json）
//   1.jpg、2.jpg ...   每頁一張圖（.jpg / .jpeg / .png / .webp 都可以），編號對應頁數
// 輸出：同一個資料夾裡的 <標題>.mp4（720x1280 直式）

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

// ===== 可以調整的設定 =====
const SECONDS = { cover: 3.5, page: 6.5, word: 4.5 }; // 每種頁面停留幾秒
const FADE = 0.5;                                     // 換頁淡入淡出秒數
const COLORS = { bg: '#143a2c', card: '#fbf6e6', text: '#143a2c', en: '#3d5a4c', num: '#cfe0d6' };
// ==========================

const storyDir = path.resolve(process.argv[2] || '');
const jsonPath = path.join(storyDir, 'story.json');
if (!process.argv[2] || !fs.existsSync(jsonPath)) {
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
  text-align:center;padding:0 30px;color:${C.card};font-size:76px;-webkit-text-stroke:2px ${C.card};letter-spacing:8px}
.head{position:absolute;top:30px;width:720px;text-align:center;color:${C.card};font-size:34px;-webkit-text-stroke:1px ${C.card};letter-spacing:4px}
.word{position:absolute;left:0;top:820px;width:720px;height:360px;background:${C.card};display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:18px}
.wzh{font-size:84px;-webkit-text-stroke:2px ${C.text};letter-spacing:6px}
.wen{font-size:78px;font-weight:bold;font-family:"DejaVu Sans",Arial,sans-serif}
.wnum{position:absolute;top:1205px;width:720px;text-align:center;color:${C.num};font-size:24px;font-family:"DejaVu Sans",Arial,sans-serif}
`;
const img = n => `<img class="img" src="file://${images[n - 1]}">`;

// 每個畫面：[內容 HTML, 秒數]
const slides = [[`${img(1)}<div class="title">${esc(story.title)}</div>`, SECONDS.cover]];
story.pages.forEach((p, i) => slides.push([
  `${img(i + 1)}<div class="card"><div class="zh">${esc(p.zh)}</div><div class="en">${esc(p.en)}</div></div>
   <div class="num">${pad(i + 1)} / ${pad(total)}</div>`, SECONDS.page]));
(story.words || []).forEach(w => slides.push([
  `<div class="head">單字跟讀</div>${img(w.page)}
   <div class="word"><div class="wzh">${esc(w.zh)}</div><div class="wen">${esc(w.en)}</div></div>
   <div class="wnum">${w.page} / ${total}</div>`, SECONDS.word]));

(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'story-'));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 720, height: 1280 } });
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

  // 用 ffmpeg 把畫面接成影片，換頁淡入淡出
  const args = ['-v', 'error', '-y'];
  slides.forEach((s, i) => args.push('-loop', '1', '-t', String(s[1]), '-framerate', '24', '-i', pngs[i]));
  const filters = [];
  let prev = '[0]', offset = 0;
  for (let i = 1; i < slides.length; i++) {
    offset += slides[i - 1][1] - FADE;
    filters.push(`${prev}[${i}]xfade=transition=fade:duration=${FADE}:offset=${offset.toFixed(2)}[v${i}]`);
    prev = `[v${i}]`;
  }
  const length = slides.reduce((a, s) => a + s[1], 0) - FADE * (slides.length - 1);
  filters.push(`${prev}fade=t=in:st=0:d=0.5,fade=t=out:st=${(length - 0.8).toFixed(2)}:d=0.8,format=yuv420p[out]`);
  const out = path.join(storyDir, `${story.title}.mp4`);
  args.push('-filter_complex', filters.join(';'), '-map', '[out]', '-c:v', 'libx264', '-crf', '20', '-r', '24',
    '-movflags', '+faststart', out);
  execFileSync('ffmpeg', args, { stdio: 'inherit' });
  fs.rmSync(work, { recursive: true, force: true });
  console.log(`完成：${out}（約 ${Math.round(length)} 秒）`);
})();
