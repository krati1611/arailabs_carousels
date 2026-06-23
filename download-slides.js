const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');
const { ZipArchive } = require('archiver');

const PAGE_URL = 'http://localhost:8080/index.html';
const OUTPUT_DIR = path.join(__dirname, 'slide-exports');
const ZIP_PATH = path.join(__dirname, 'carousel-slides.zip');

(async () => {
    console.log('🚀 Starting slide capture...\n');

    // Launch browser
    const browser = await puppeteer.launch({
        headless: 'new',
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const page = await browser.newPage();

    // Set viewport large enough for full-res slide
    await page.setViewport({ width: 1200, height: 1400, deviceScaleFactor: 1 });

    console.log('📄 Loading page...');
    await page.goto(PAGE_URL, { waitUntil: 'networkidle0', timeout: 30000 });
    await page.waitForSelector('.slide');

    // Hide UI overlays and override wrapper/body layouts to prevent spacing issues
    await page.evaluate(() => {
        const btn = document.getElementById('downloadBtn');
        if (btn) btn.style.display = 'none';
        const overlay = document.getElementById('progressOverlay');
        if (overlay) overlay.style.display = 'none';

        // Inject layout reset CSS
        const style = document.createElement('style');
        style.textContent = `
            html, body {
                overflow: hidden !important;
            }
            body {
                display: block !important;
                padding: 0 !important;
                margin: 0 !important;
                width: 1080px !important;
                background-color: transparent !important;
            }
            .carousel-wrapper {
                display: block !important;
                padding: 0 !important;
                margin: 0 !important;
                width: 1080px !important;
                max-width: none !important;
                justify-content: flex-start !important;
                gap: 0 !important;
            }
        `;
        document.head.appendChild(style);
    });

    // Get slide count
    const slideCount = await page.$$eval('.slide', slides => slides.length);
    console.log(`📊 Found ${slideCount} slides\n`);

    // Create output directory
    if (fs.existsSync(OUTPUT_DIR)) {
        fs.rmSync(OUTPUT_DIR, { recursive: true });
    }
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });

    // Capture each slide
    for (let i = 0; i < slideCount; i++) {
        const fileName = `slide_${String(i + 1).padStart(2, '0')}.png`;
        const filePath = path.join(OUTPUT_DIR, fileName);

        const rectBefore = await page.evaluate((index) => {
            const slide = document.querySelectorAll('.slide')[index];
            const r = slide.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height, offsetWidth: slide.offsetWidth };
        }, i);
        console.log(`📸 Capturing slide ${i + 1}/${slideCount} [Page dimensions: x=${rectBefore.x}, y=${rectBefore.y}, w=${rectBefore.width}, h=${rectBefore.height}, offsetWidth=${rectBefore.offsetWidth}]...`);

        // Temporarily un-scale the target slide, hide other slides to isolate it
        await page.evaluate((index) => {
            const slides = document.querySelectorAll('.slide');
            slides.forEach((slide, idx) => {
                slide.setAttribute('data-orig-style', slide.getAttribute('style') || '');
                if (idx === index) {
                    slide.style.cssText += `
                        display: flex !important;
                        transform: none !important;
                        transform-origin: top left !important;
                        margin: 0 !important;
                        box-shadow: none !important;
                    `;
                } else {
                    slide.style.setProperty('display', 'none', 'important');
                }
            });
            window.scrollTo(0, 0);
        }, i);

        // Wait for repaint
        await new Promise(r => setTimeout(r, 500));

        const rectAfter = await page.evaluate((index) => {
            const slide = document.querySelectorAll('.slide')[index];
            const r = slide.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height, offsetWidth: slide.offsetWidth };
        }, i);
        console.log(`   After unscale: x=${rectAfter.x}, y=${rectAfter.y}, w=${rectAfter.width}, h=${rectAfter.height}`);

        // Set body background to match slide background to ensure seamless edges
        await page.evaluate((index) => {
            const slide = document.querySelectorAll('.slide')[index];
            const isDark = slide.classList.contains('dark-mode');
            document.body.style.setProperty('background-color', isDark ? '#0D0D0D' : '#FAF8F5', 'important');
        }, i);

        // Get the slide element and screenshot it
        const slideHandle = (await page.$$('.slide'))[i];
        await slideHandle.screenshot({
            path: filePath,
            type: 'png',
            clip: await page.evaluate((index) => {
                const slide = document.querySelectorAll('.slide')[index];
                const rect = slide.getBoundingClientRect();
                return {
                    x: rect.x,
                    y: rect.y,
                    width: 1080,
                    height: 1350,
                };
            }, i),
        });

        // Restore original style for all slides
        await page.evaluate(() => {
            const slides = document.querySelectorAll('.slide');
            slides.forEach((slide) => {
                const orig = slide.getAttribute('data-orig-style');
                slide.setAttribute('style', orig);
                slide.removeAttribute('data-orig-style');
            });
        });

        const stats = fs.statSync(filePath);
        console.log(`   ✅ ${fileName} (${Math.round(stats.size / 1024)}KB)`);
    }

    await browser.close();

    // Create ZIP
    console.log('\n📦 Creating ZIP file...');
    await new Promise((resolve, reject) => {
        const output = fs.createWriteStream(ZIP_PATH);
        const archive = new ZipArchive({ zlib: { level: 9 } });

        output.on('close', resolve);
        archive.on('error', reject);

        archive.pipe(output);
        archive.directory(OUTPUT_DIR, false);
        archive.finalize();
    });

    const zipStats = fs.statSync(ZIP_PATH);
    console.log(`\n🎉 Done! carousel-slides.zip (${Math.round(zipStats.size / 1024)}KB)`);
    console.log(`📁 Individual PNGs in: ./slide-exports/`);
    console.log(`📦 ZIP file: ./carousel-slides.zip`);
})();
