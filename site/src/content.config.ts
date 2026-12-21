import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';
import { isSince } from './docs/version-blocks.mjs';
import { docsView } from './docs/view.mjs';

const view = docsView();
const loader = docsLoader();

const docs = defineCollection({
  loader: {
    ...loader,
    async load(context) {
      await loader.load(context);
      if (view === 'upcoming') return;
      for (const [id, entry] of context.store.entries()) {
        if (entry.data.since === 'next') context.store.delete(id);
      }
    },
  },
  schema: docsSchema({
    extend: z.object({
      seoTitle: z.string().optional(),
      since: z.string().refine(isSince, 'Use next or a version such as "0.6".').optional(),
    }),
  }),
});

export const collections = view ? { docs } : {};
