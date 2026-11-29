"""Rebuild Soda Music's main.asar with the visualizer overlay and the FOLIA visualizer page.

Steps:
  1. Read the original main.asar, parse its header, and take every file's bytes.
  2. Add:
       - assets/soda-overlay.js          the injected overlay script
       - soda-folia-visualizer/...       the built visualizer page (host/index.html + assets)
  3. Patch main.html to load the overlay script.
  4. Write the new asar and verify it round-trips through the extractor.
"""
import json, os, shutil, struct, sys

ASAR = r"D:\Soda Music\3.9.0\resources\main.asar"
OUT_DIR = "soda-patched"
VIZ_DIST = r"folia-viz\dist"
OVERLAY = "soda-overlay.js"


def read_asar(path):
    with open(path, "rb") as f:
        blob = f.read()

    # Electron's header: 4 uint32, then the JSON tree, then the file contents.
    #   [0] = 4
    #   [1] = header pickle size
    #   [2] = string pickle size
    #   [3] = json length
    #   [4..] = json
    # The file contents start at 8 + header pickle size.
    header_pickle_size = struct.unpack_from("<I", blob, 4)[0]
    json_len = struct.unpack_from("<I", blob, 12)[0]
    header = json.loads(blob[16:16 + json_len].decode("utf-8"))
    base = 8 + header_pickle_size

    files = {}

    def walk(node, prefix):
        for name, entry in node.get("files", {}).items():
            path = f"{prefix}{name}"
            if "files" in entry:
                walk(entry, path + "/")
            else:
                offset = int(entry["offset"])
                size = entry["size"]
                files[path] = blob[base + offset:base + offset + size]

    walk(header, "")
    return files, base


def write_asar(path, files):
    tree = {"files": {}}
    offset = 0
    for p in sorted(files):
        parts = p.split("/")
        node = tree["files"]
        for part in parts[:-1]:
            node = node.setdefault(part, {"files": {}})["files"]
        node[parts[-1]] = {"size": len(files[p]), "offset": str(offset)}
        offset += len(files[p])

    json_bytes = json.dumps(tree, separators=(",", ":")).encode("utf-8")
    json_len = len(json_bytes)
    # The string pickle is: uint32 length, the bytes, then padding to a 4-byte boundary.
    padding = (4 - ((json_len + 4) % 4)) % 4
    string_pickle_size = 4 + json_len + padding
    header_pickle_size = 4 + string_pickle_size

    with open(path, "wb") as f:
        f.write(struct.pack("<4I", 4, header_pickle_size, string_pickle_size, json_len))
        f.write(json_bytes)
        f.write(b"\0" * padding)
        for p in sorted(files):
            f.write(files[p])


def main():
    files, base = read_asar(ASAR)
    print("original files:", len(files), "data base:", base)

    # The previous build's files are still in the deployed asar (patch_asar reads the live
    # file), and Vite renames every hash-named asset on each build. Dropping the old
    # soda-folia-visualizer/ tree first keeps the asar from growing on every rebuild.
    stale = [name for name in files if name.startswith("soda-folia-visualizer/")]
    for name in stale:
        del files[name]
    if stale:
        print("dropped previous visualizer files:", len(stale))

    # --- the overlay script ----------------------------------------------------------------
    with open(OVERLAY, "r", encoding="utf-8") as f:
        overlay_source = f.read()
    files["assets/soda-overlay.js"] = overlay_source.encode("utf-8")

    # --- the visualizer page ----------------------------------------------------------------
    viz_count = 0
    for root, _dirs, names in os.walk(VIZ_DIST):
        for name in names:
            full = os.path.join(root, name)
            rel = os.path.relpath(full, VIZ_DIST).replace("\\", "/")
            with open(full, "rb") as f:
                files["soda-folia-visualizer/" + rel] = f.read()
            viz_count += 1
    print("visualizer files added:", viz_count)

    # --- patch main.html --------------------------------------------------------------------
    html = files["main.html"].decode("utf-8")
    if "soda-overlay.js" not in html:
        marker = '    <script type="module" crossorigin src="./assets/main-p8aRJuL_.js"></script>'
        if marker not in html:
            raise SystemExit("could not find the main bundle tag in main.html")
        inject = (
            '    <script src="./assets/soda-overlay.js"></script>\n'
            + marker
        )
        html = html.replace(marker, inject)
        files["main.html"] = html.encode("utf-8")
        print("main.html patched")
    else:
        print("main.html already patched")

    os.makedirs(OUT_DIR, exist_ok=True)
    out_path = os.path.join(OUT_DIR, "main.asar")
    write_asar(out_path, files)
    print("written", out_path, os.path.getsize(out_path), "bytes")

    # --- verify -----------------------------------------------------------------------------
    check, _ = read_asar(out_path)
    print("round-trip files:", len(check))
    missing = set(files) - set(check)
    extra = set(check) - set(files)
    if missing or extra:
        raise SystemExit(f"round-trip mismatch: missing={list(missing)[:5]} extra={list(extra)[:5]}")
    for name in ["main.html", "assets/soda-overlay.js", "soda-folia-visualizer/host/index.html"]:
        if name not in check:
            raise SystemExit(f"missing {name} in the rebuilt asar")
    if check["main.html"] != files["main.html"]:
        raise SystemExit("main.html did not survive the round-trip")
    print("verified OK")


if __name__ == "__main__":
    main()
