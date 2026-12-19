# Error grouping and JavaScript symbolication

Error events are grouped into Issues by a fingerprint computed at ingest. JavaScript stack traces are symbolicated synchronously first, so grouping sees original frames.

## Decisions

- **Symbolicate before fingerprinting.** Symbolication runs synchronously in the ingest worker and mutates the event's stack traces in place, keeping the originals as `raw_stacktrace`. The gzipped pristine event is kept too, because re-symbolication reruns from it. Events with no sourcemap debug images (JVM events arrive already symbolic) come back `none`.
- **Both `exception` shapes are read, and the stored event keeps the one the SDK sent.** The Go SDK sends a bare array where others send `{"values": [...]}`. `ExceptionChain` (server) and `exceptionsNewestFirst` (UI) accept either, so events stored before that support also show their exception; rewriting the payload at ingest would not have covered them.
- **Fingerprint priority order**:
  1. The SDK's `fingerprint` array, with `{{ default }}` substituted.
  2. Exception type plus in-app frames, excluding the message.
  3. The message, with variable data (ids, numbers, hex) masked.
- **With no in-app frames, use all frames**, so a fully vendored trace doesn't fingerprint as just its type.
- **Frame identity is normalized across builds.** Before hashing, these are stripped: JVM lambda indices and synthetic `$$Lambda` classes, JDK/CGLIB proxy suffixes, and webpack/Angular content hashes in filenames.
- **A chunk hash containing a dash is recognized by its shape.** Bundler hashes can be base64url, such as `chunk-D-6wp3BR.js`. A known chunk name must start the filename, so `domain-User-API.js` does not match `main`. After that name, a suffix with a dash counts as a hash only when it is exactly 8 characters and has an uppercase letter or a dash at either end (`chunk-7nlmqlf-.js`), so `vendor-date-fns.js` and `vendor-react-18.js` keep their names. The rare dashed hash with neither is missed: that splits an Issue, while a wrong match would merge unrelated ones.
- **The culprit is the last in-app frame.** Frames are ordered oldest to newest, so the last one is the throw site.
- **The source map consumer is hand-rolled**, because `com.atlassian.sourcemap` doesn't support index (`sections`) maps. Lookup returns the greatest mapping at or before the position (Chrome DevTools / Node semantics). Positions are 0-based, while Sentry frames are 1-based. Segments are sorted after decoding, because the spec doesn't guarantee their order. An index map's `columnOffset` applies only to the section's first line.
- **Lookup is by debug ID, falling back to release plus `<minified file>.map`.** Parsed maps and misses are cached, because an error burst hits the same few maps. The cache is dropped after commit of a new bundle, so a concurrent worker can't re-cache a miss.
- **A symbolicated frame is in-app unless its original source is under `node_modules` or the SDK sent `in_app: false`.** Bundler prefixes (`webpack://<project>/`) and a leading `./` are stripped first. SDK options such as `in_app_include`/`in_app_exclude` are applied client-side and arrive only as the frame's `in_app`. An SDK `in_app: true` doesn't override `node_modules`, because the browser SDK marks every frame of a minified bundle in-app, vendor code included.
- **Re-symbolication doesn't regroup.** After a bundle lands, events of that release still flagged missing or partial are re-run and updated in place. Each event keeps its Issue. The job pages by keyset, so each flagged event is visited once per run.
