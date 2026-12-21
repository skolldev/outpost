/** The `<title>` of a docs page with a `seoTitle`. One that already names Outpost needs no suffix. */
export const searchTitle = (seoTitle) => (seoTitle.includes('Outpost') ? seoTitle : `${seoTitle} | Outpost Docs`);
