import puppeteer, { PDFOptions } from 'puppeteer';

// R19: Bounded concurrency and queue control for Puppeteer rendering to prevent CPU/memory exhaustion
const MAX_CONCURRENT_PDF_GENERATIONS = 3;
const MAX_PDF_QUEUE_SIZE = 10;
let activePdfGenerations = 0;
export interface QueueItem {
  id: string;
  resolve: () => void;
  reject: (err: Error) => void;
  cancelled: boolean;
}

let waitingPdfQueue: QueueItem[] = [];

async function acquirePdfSlot(cancellationToken: { cancelled: boolean; id: string }): Promise<void> {
  if (cancellationToken.cancelled) {
    throw new Error("PDF generation cancelled before slot acquisition.");
  }
  if (activePdfGenerations < MAX_CONCURRENT_PDF_GENERATIONS) {
    activePdfGenerations++;
    return;
  }
  if (waitingPdfQueue.length >= MAX_PDF_QUEUE_SIZE) {
    throw new Error("PDF generation queue overflow: server is experiencing high render load. Please retry in a few moments.");
  }
  return new Promise<void>((resolve, reject) => {
    waitingPdfQueue.push({
      id: cancellationToken.id,
      cancelled: false,
      resolve: () => {
        activePdfGenerations++;
        resolve();
      },
      reject
    });
  });
}

function removeFromQueue(id: string): void {
  const index = waitingPdfQueue.findIndex(item => item.id === id);
  if (index !== -1) {
    const [item] = waitingPdfQueue.splice(index, 1);
    item.cancelled = true;
    item.reject(new Error("PDF generation cancelled while waiting in queue."));
  }
}

function releasePdfSlot(): void {
  activePdfGenerations = Math.max(0, activePdfGenerations - 1);
  while (waitingPdfQueue.length > 0) {
    const nextInQueue = waitingPdfQueue.shift();
    if (nextInQueue && !nextInQueue.cancelled) {
      nextInQueue.resolve();
      return;
    }
  }
}

const OVERALL_PDF_TIMEOUT_MS = 30000;

export async function generatePdfFromHtml(html: string, options?: PDFOptions): Promise<Buffer> {
  let timeoutHandle: any;
  const requestId = Math.random().toString(36).substring(2, 12);
  const cancellationToken = { cancelled: false, id: requestId };
  let browser: any = null;
  let slotAcquired = false;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(async () => {
      cancellationToken.cancelled = true;
      removeFromQueue(requestId);
      if (browser) {
        try {
          // Force terminate browser process on overall timeout to avoid zombie Chromium instances
          const proc = browser.process?.();
          if (proc && !proc.killed) {
            proc.kill('SIGKILL');
          }
          await browser.close().catch(() => {});
        } catch (err) {
          console.warn("Error force-killing timed-out Puppeteer process:", err);
        }
      }
      reject(new Error(`PDF rendering timed out after ${OVERALL_PDF_TIMEOUT_MS / 1000} seconds overall execution bound.`));
    }, OVERALL_PDF_TIMEOUT_MS);
  });

  const renderPromise = (async (): Promise<Buffer> => {
    await acquirePdfSlot(cancellationToken);
    slotAcquired = true;
    try {
      if (cancellationToken.cancelled) {
        throw new Error("Rendering cancelled.");
      }
      // Launching Chromium with flags suitable for containerized environments
      browser = await puppeteer.launch({
        headless: true,
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
      });

      if (cancellationToken.cancelled) {
        throw new Error("Rendering cancelled after browser launch.");
      }

      const page = await browser.newPage();
      page.setDefaultTimeout(15000);
      page.setDefaultNavigationTimeout(15000);

      // Security hardening: Disable JavaScript execution in the document renderer
      await page.setJavaScriptEnabled(false);

      // Security hardening: Intercept and block external network and dangerous requests (allow only data: and about:blank)
      await page.setRequestInterception(true);
      page.on('request', (req: any) => {
        const url = req.url().toLowerCase();
        if (url.startsWith('data:') || url === 'about:blank') {
          req.continue();
        } else {
          // Block external HTTP/HTTPS/file/ws requests from untrusted template inputs
          req.abort();
        }
      });
      
      // Set the HTML content
      await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 15000 });
      
      const defaultOptions: PDFOptions = {
        format: 'A4',
        margin: {
          top: '20mm',
          right: '20mm',
          bottom: '20mm',
          left: '20mm',
        },
        printBackground: true, // Needed for background colors and images
        timeout: 15000,
      };

      const pdfBuffer = await page.pdf({ ...defaultOptions, ...options });
      return Buffer.from(pdfBuffer);
    } finally {
      if (browser) {
        try {
          await browser.close();
        } catch (err) {
          console.warn("Failed to cleanly close Puppeteer browser instance:", err);
        }
        browser = null;
      }
      if (slotAcquired) {
        releasePdfSlot();
        slotAcquired = false;
      }
    }
  })();

  try {
    return await Promise.race([renderPromise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutHandle);
  }
}
