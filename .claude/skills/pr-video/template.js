async page => {
  const OUT = '/ABSOLUTE/PATH/TO/ui/tmp/pr-video';
  const UI = 'http://localhost:4202';
  const W = 1280;
  const H = 800;
  const ACCENT = '#f97316';

  const highlight = async (locator, caption, duration = 2500) => {
    const target = locator.first();
    await target.scrollIntoViewIfNeeded();
    const b = await target.boundingBox();
    const below = b.y + b.height + 48 < H;
    await page.screencast.showOverlay(`
      <div style="position:absolute;top:${b.y - 4}px;left:${b.x - 4}px;width:${b.width + 8}px;height:${b.height + 8}px;
        outline:3px solid ${ACCENT};border-radius:6px;box-shadow:0 0 0 9999px rgba(0,0,0,.18)"></div>
      <div style="position:absolute;top:${below ? b.y + b.height + 12 : b.y - 44}px;left:${Math.max(8, Math.min(b.x, W - 420))}px;
        max-width:400px;padding:6px 12px;background:${ACCENT};color:white;border-radius:8px;
        font:600 14px system-ui">${caption}</div>`, { duration });
    await page.waitForTimeout(duration);
  };

  const pressKey = async (key, label = key) => {
    const badge = await page.screencast.showOverlay(`<div style="position:absolute;top:16px;right:16px;padding:10px 16px;
      background:rgba(0,0,0,.75);color:white;border-radius:10px;font:600 22px system-ui">press ${label}</div>`);
    await page.keyboard.press(key);
    await page.waitForTimeout(1200);
    await badge.dispose();
  };

  const chapter = (title, description) => page.screencast.showChapter(title, { description, duration: 2500 });

  await page.setViewportSize({ width: W, height: H });
  await page.goto(`${UI}/FIRST-PAGE`);
  await page.getByRole('heading').first().waitFor();

  await page.screencast.stop().catch(() => {});
  await page.screencast.start({ path: `${OUT}/demo-raw.webm`, size: { width: W, height: H } });
  try {
    await page.screencast.showActions({
      duration: 700,
      style: {
        point: `width:20px;height:20px;border-radius:50%;background:${ACCENT}b3`,
        highlight: `outline:2px solid ${ACCENT};background:${ACCENT}1f`,
        title: 'display:none',
      },
    });
    await page.screencast.showChapter('PR TITLE', { description: 'One line on what the PR does.', duration: 3000 });

    await chapter('Beat title', 'The changelog sentence for this beat.');
    await highlight(page.getByRole('button', { name: 'WHAT CHANGED' }), 'Caption naming what is new');
  } finally {
    await page.screencast.stop();
  }
}
