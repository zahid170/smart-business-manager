# Publishing approved local assets

Run only for assets you have prepared and reviewed. Stage each file outside public on the same filesystem as its destination. These commands replace their targets.

```sh
node scripts/write-atomic.mjs .grok/og.jpg public/og.jpg
node scripts/write-atomic.mjs .grok/x-banner.jpg public/x-banner.jpg
node scripts/write-atomic.mjs .grok/site.json src/lib/og/site.json
```
