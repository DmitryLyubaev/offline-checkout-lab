import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { CDPSession, Page } from '@playwright/test';

/** Playwright's own minimal ffmpeg (or FFMPEG_PATH): it can turn JPEG frames into WebM. */
function findFfmpeg(): string {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  const cacheRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
  ].filter((p): p is string => !!p && existsSync(p));
  for (const cache of cacheRoots) {
    for (const dir of readdirSync(cache).filter((d) => d.startsWith('ffmpeg-'))) {
      const exe = readdirSync(join(cache, dir)).find((f) => f.startsWith('ffmpeg'));
      if (exe) return join(cache, dir, exe);
    }
  }
  return 'ffmpeg';
}

/**
 * Records one continuous video across several browser sessions. Each attached page streams JPEG
 * frames over the DevTools protocol; the latest frame is written at a fixed rate, so the gap while
 * the browser restarts shows the last frame (with its caption) instead of splitting the video.
 */
export class FrameRecorder {
  private ffmpeg: ChildProcess;
  private latest: Buffer | null = null;
  private timer: NodeJS.Timeout;
  private session: CDPSession | null = null;
  private exited: Promise<number | null>;

  constructor(outFile: string, private size = { width: 1100, height: 760 }, fps = 10) {
    this.ffmpeg = spawn(
      findFfmpeg(),
      [
        '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0',
        '-y', '-an', '-c:v', 'libvpx-vp9', '-b:v', '1M', '-deadline', 'realtime', '-cpu-used', '8',
        '-vf', `pad=${size.width}:${size.height}:0:0:white`, outFile,
      ],
      { stdio: ['pipe', 'inherit', 'inherit'] },
    );
    this.exited = new Promise((resolve) => this.ffmpeg.on('exit', resolve));
    // Write as many frames as wall-clock time calls for, so a late timer tick never speeds the video up.
    let start = 0;
    let written = 0;
    this.timer = setInterval(() => {
      if (!this.latest) return;
      start ||= Date.now(); // the clock starts at the first captured frame
      const due = Math.floor(((Date.now() - start) * fps) / 1000);
      for (; written < due; written++) this.ffmpeg.stdin?.write(this.latest);
    }, 1000 / fps);
  }

  async attach(page: Page): Promise<void> {
    await this.detach();
    const session = await page.context().newCDPSession(page);
    session.on('Page.screencastFrame', ({ data, sessionId }) => {
      this.latest = Buffer.from(data, 'base64');
      session.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    });
    await session.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 85,
      maxWidth: this.size.width,
      maxHeight: this.size.height,
    });
    this.session = session;
  }

  /** Stop listening to the current page; the last frame keeps playing until the next attach. */
  async detach(): Promise<void> {
    if (!this.session) return;
    await this.session.send('Page.stopScreencast').catch(() => {});
    await this.session.detach().catch(() => {});
    this.session = null;
  }

  async finish(): Promise<void> {
    await this.detach();
    clearInterval(this.timer);
    this.ffmpeg.stdin?.end();
    const code = await this.exited;
    if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
  }
}

/** A caption bar drawn over the page for the video (test-side only; the app knows nothing of it). */
export async function caption(page: Page, text: string): Promise<void> {
  await page.evaluate((t) => {
    let el = document.getElementById('demo-caption');
    if (!el) {
      el = document.createElement('div');
      el.id = 'demo-caption';
      el.setAttribute(
        'style',
        'position:fixed;left:0;right:0;bottom:0;padding:14px 20px;background:rgba(20,28,40,.92);color:#fff;' +
          'font:600 19px system-ui,sans-serif;z-index:9999;text-align:center',
      );
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
}
