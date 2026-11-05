"""Real artifact bundles for the storefront, uploaded the way sentry-cli does it.

For each release this assembles a one-line "minified" bundle, a Source Map v3 file that
maps exact columns of it back to sources.py, and a zip with a manifest. Chunk upload and
assemble then go through /api/0, so a demo Event's frames are symbolicated by Outpost's
own pipeline rather than arriving pretty.
"""

import hashlib
import io
import json
import urllib.request
import uuid
import zipfile
from dataclasses import dataclass

from sources import TYPESCRIPT, locate

BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
SEGMENT_WIDTH = 48  # generated columns between two mapped tokens


@dataclass(frozen=True)
class JsFrame:
    """One call site in the storefront. Its generated column depends only on registration order."""
    source: str
    line: int  # 1-based, original
    column: int  # 0-based, original
    function: str
    mangled: str
    index: int

    @property
    def colno(self):
        return self.index * SEGMENT_WIDTH + 1

    @property
    def in_app(self):
        return self.source.startswith("src/")


_frames = []
_by_key = {}


def _mangle(n):
    letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
    return letters[n // 52 - 1] + letters[n % 52] if n >= 52 else letters[n]


def _register(source, line, column, function):
    key = (source, line, column, function)
    if key not in _by_key:
        frame = JsFrame(source, line, column, function, _mangle(len(_frames)), len(_frames))
        _frames.append(frame)
        _by_key[key] = frame
    return _by_key[key]


def app(path, snippet, function):
    """A frame in our own TypeScript, identified by the code it stopped on."""
    line, column = locate(TYPESCRIPT[path], snippet)
    return _register(path, line, column, function)


def vendor(path, function, line):
    """A frame in node_modules: mapped, but with no embedded source."""
    return _register(path, line, 4, function)


def _vlq(value):
    value = (abs(value) << 1) | (1 if value < 0 else 0)
    out = ""
    while True:
        digit = value & 31
        value >>= 5
        out += BASE64[digit | 32 if value else digit]
        if not value:
            return out


def _build_map(file_name, debug_id):
    sources = sorted({f.source for f in _frames})
    names = sorted({f.function for f in _frames})
    source_index = {s: i for i, s in enumerate(sources)}
    name_index = {n: i for i, n in enumerate(names)}
    segments = []
    previous = [0, 0, 0, 0, 0]
    for frame in _frames:
        current = [frame.index * SEGMENT_WIDTH, source_index[frame.source], frame.line - 1, frame.column,
                   name_index[frame.function]]
        segments.append("".join(_vlq(c - p) for c, p in zip(current, previous)))
        previous = current
    return {
        "version": 3,
        "file": file_name,
        "sources": sources,
        "sourcesContent": [TYPESCRIPT.get(s) for s in sources],
        "names": names,
        "mappings": ",".join(segments),
        "debug_id": debug_id,
        "debugId": debug_id,
    }


def _minified():
    tokens = (f"function {f.mangled}(e,t){{return e&&e.{f.mangled}(t)}}" for f in _frames)
    return "".join(t.ljust(SEGMENT_WIDTH, ";")[:SEGMENT_WIDTH] for t in tokens)


def bundle_file(release):
    digest = hashlib.sha1(release.encode()).hexdigest().upper()[:8]
    return f"main-{digest}.js"


def debug_id(release):
    return str(uuid.UUID(hashlib.md5(("debug" + release).encode()).hexdigest()))


def build_bundle(project_slug, release):
    name = bundle_file(release)
    did = debug_id(release)
    code = _minified() + f"\n//# debugId={did}\n//# sourceMappingURL={name}.map\n"
    source_map = json.dumps(_build_map(name, did))
    manifest = {
        "files": {
            f"_/_/{name}": {
                "url": f"~/{name}", "type": "minified_source",
                "headers": {"debug-id": did, "sourcemap": f"{name}.map"},
            },
            f"_/_/{name}.map": {"url": f"~/{name}.map", "type": "source_map", "headers": {"debug-id": did}},
        },
        "debug_id": did,
        "org": "larkspur",
        "project": project_slug,
        "release": release,
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        archive.writestr(f"_/_/{name}", code)
        archive.writestr(f"_/_/{name}.map", source_map)
    return buffer.getvalue()


def _request(base, token, path, data=None, content_type="application/json"):
    request = urllib.request.Request(base + path, data=data, method="POST" if data is not None else "GET")
    request.add_header("Authorization", f"Bearer {token}")
    if data is not None:
        request.add_header("Content-Type", content_type)
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


def upload_bundle(base, token, project_slug, release):
    """The same three calls `sentry-cli sourcemaps upload` makes for a one-chunk bundle."""
    bundle = build_bundle(project_slug, release)
    checksum = hashlib.sha1(bundle).hexdigest()
    boundary = "----larkspur-seed"
    body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{checksum}"\r\n'
            f"Content-Type: application/octet-stream\r\n\r\n").encode() + bundle + f"\r\n--{boundary}--\r\n".encode()
    _request(base, token, "/api/0/organizations/larkspur/chunk-upload/", body,
             f"multipart/form-data; boundary={boundary}")
    result = _request(base, token, "/api/0/organizations/larkspur/artifactbundle/assemble/",
                      json.dumps({"checksum": checksum, "chunks": [checksum], "projects": [project_slug],
                                  "version": release}).encode())
    if result.get("state") != "ok":
        raise RuntimeError(f"assemble failed for {release}: {result}")
