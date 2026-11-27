import puppeteer, { PDFOptions } from 'puppeteer';

export async function generatePdfFromHtml(html: string, options?: PDFOptions): Promise<Buffer> {
  // Launching Chromium with flags suitable for containerized environments like Cloud Run
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    const page = await browser.newPage();
    
    // Set the HTML content
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    
    const defaultOptions: PDFOptions = {
      format: 'A4',
      margin: {
        top: '20mm',
        right: '20mm',
        bottom: '20mm',
        left: '20mm',
      },
      printBackground: true, // Needed for background colors and images
    };

    const pdfBuffer = await page.pdf({ ...defaultOptions, ...options });
    return Buffer.from(pdfBuffer);
  } finally {
    await browser.close();
  }
}
