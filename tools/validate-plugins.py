#!/usr/bin/env python3
"""校验插件市场：plugins/index.json 与它列出的每个 .SODAadd。

用法：
    python tools/validate-plugins.py            # 校验，失败 exit 1
    python tools/validate-plugins.py --quiet    # 只输出错误

规则来自 docs/PLUGINS-PROMPT.md（应用内那份提示词的契约）：
  · id 形如 kebab-case，2–32 字符；
  · name ≤8 字，description ≤30 字，category 只能是四个值之一；
  · 插件文件必须是 JSON，字段与 index 记录一致；
  · code ≤12KB，整份插件 ≤32KB；
  · code 里禁止网络、存储、动态执行与外部 URL。
"""

import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PLUGINS_DIR = os.path.join(ROOT, "plugins")
INDEX_PATH = os.path.join(PLUGINS_DIR, "index.json")

ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
CATEGORIES = {"可视化", "交互", "性能", "工具"}

LIMIT_INDEX = 64 * 1024
LIMIT_PLUGIN = 32 * 1024
LIMIT_CODE = 12 * 1024

# 提示词第四节的"禁区"，逐条对应
BANNED = [
    (r"\bfetch\s*\(", "fetch() 网络请求"),
    (r"\bXMLHttpRequest\b", "XMLHttpRequest"),
    (r"\bWebSocket\b", "WebSocket"),
    (r"sendBeacon", "navigator.sendBeacon"),
    (r"\beval\s*\(", "eval()"),
    (r"new\s+Function\s*\(", "new Function()"),
    (r"\bsetTimeout\s*\(\s*['\"]", "setTimeout 字符串代码"),
    (r"\blocalStorage\b", "localStorage（请改用 sodalia.storage）"),
    (r"\bsessionStorage\b", "sessionStorage"),
    (r"\bindexedDB\b", "indexedDB"),
    (r"document\.cookie", "document.cookie"),
    (r"<script", "内联 <script>"),
    (r"https?://", "外部 URL"),
    (r"esm\.sh|unpkg\.com|cdn\.jsdelivr", "外部 CDN"),
]

errors = []
warnings = []
checked = 0


def error(message):
    errors.append(message)


def warn(message):
    warnings.append(message)


def load_json(path, limit):
    if not os.path.isfile(path):
        error(f"缺少文件：{os.path.relpath(path, ROOT)}")
        return None
    size = os.path.getsize(path)
    if size > limit:
        error(f"{os.path.relpath(path, ROOT)} 超过体积上限：{size} > {limit} 字节")
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except json.JSONDecodeError as exc:
        error(f"{os.path.relpath(path, ROOT)} 不是合法 JSON：{exc}")
        return None


def check_string(record, field, limit=None, required=True):
    value = record.get(field)
    if value is None:
        if required:
            error(f"缺少字段 {field}")
        return ""
    if not isinstance(value, str):
        error(f"字段 {field} 必须是字符串")
        return ""
    value = value.strip()
    if required and not value:
        error(f"字段 {field} 不能为空")
    if limit and len(value) > limit:
        error(f"字段 {field} 超长：{len(value)} > {limit}")
    return value


def check_banned(code, plugin_id):
    for pattern, label in BANNED:
        if re.search(pattern, code):
            error(f"[{plugin_id}] code 里出现禁用项：{label}")


def check_plugin(entry, index_ids):
    plugin_id = check_string(entry, "id")
    if plugin_id and not ID_RE.match(plugin_id):
        error(f"[{plugin_id}] id 必须是 kebab-case（^[a-z0-9]+(-[a-z0-9]+)*$）")
    if plugin_id and not (2 <= len(plugin_id) <= 32):
        error(f"[{plugin_id}] id 长度需在 2–32 之间")

    name = check_string(entry, "name")
    if name and len(name) > 8:
        error(f"[{plugin_id}] name 超过 8 字：{name}")

    check_string(entry, "version")
    check_string(entry, "author", limit=16)

    description = check_string(entry, "description")
    if description and len(description) > 30:
        error(f"[{plugin_id}] description 超过 30 字")

    category = check_string(entry, "category")
    if category and category not in CATEGORIES:
        error(f"[{plugin_id}] category 必须是 {' / '.join(sorted(CATEGORIES))}，收到 {category}")

    file_name = entry.get("file") or (plugin_id + ".SODAadd" if plugin_id else "")
    if not file_name:
        error(f"[{plugin_id or '?'}] 缺少 file")
        return
    if not file_name.endswith(".SODAadd"):
        error(f"[{plugin_id}] file 必须以 .SODAadd 结尾：{file_name}")

    path = os.path.join(PLUGINS_DIR, file_name)
    payload = load_json(path, LIMIT_PLUGIN)
    if payload is None:
        return

    if not isinstance(payload, dict):
        error(f"[{plugin_id}] 插件文件必须是一个 JSON 对象")
        return

    payload_id = str(payload.get("id") or "")
    if payload_id != plugin_id:
        error(f"[{plugin_id}] 插件文件里的 id（{payload_id or '空'}）与 index 不一致")

    code = payload.get("code")
    if not isinstance(code, str) or not code.strip():
        error(f"[{plugin_id}] 插件文件缺少 code")
        return
    if len(code) > LIMIT_CODE:
        error(f"[{plugin_id}] code 超过 12KB：{len(code)} 字符")

    for field, limit in (("name", 8), ("description", 30), ("author", 16)):
        value = payload.get(field)
        if isinstance(value, str) and len(value) > limit:
            error(f"[{plugin_id}] 插件文件里的 {field} 超过 {limit} 字")

    payload_category = payload.get("category")
    if payload_category and payload_category not in CATEGORIES:
        error(f"[{plugin_id}] 插件文件里的 category 非法：{payload_category}")

    check_banned(code, plugin_id)

    if "document.body.appendChild" not in code and "createElement" in code:
        warn(f"[{plugin_id}] 建了 DOM 但没看到 appendChild，确认挂到了页面上")
    if "sodalia.on(" not in code:
        warn(f"[{plugin_id}] 没有订阅任何事件，插件可能什么都不做")


def main():
    global checked
    quiet = "--quiet" in sys.argv
    checked = 0

    if not os.path.isfile(INDEX_PATH):
        print("缺少 plugins/index.json", file=sys.stderr)
        return 1

    index = load_json(INDEX_PATH, LIMIT_INDEX)
    if not isinstance(index, dict):
        print("plugins/index.json 必须是一个 JSON 对象", file=sys.stderr)
        return 1

    version = index.get("version")
    if version != 1:
        warn(f"index.json 的 version 建议为 1，当前 {version!r}")

    entries = index.get("plugins")
    if not isinstance(entries, list):
        print("index.json 缺少 plugins 数组", file=sys.stderr)
        return 1

    seen = set()
    for entry in entries:
        if not isinstance(entry, dict):
            error("plugins 数组里出现非对象条目")
            continue
        plugin_id = str(entry.get("id") or "")
        if plugin_id in seen:
            error(f"id 重复：{plugin_id}")
        seen.add(plugin_id)
        check_plugin(entry, seen)
        checked += 1

    # 目录里有没有没登记的插件文件
    for name in sorted(os.listdir(PLUGINS_DIR)):
        if not name.endswith(".SODAadd"):
            continue
        if not any((entry.get("file") or entry.get("id", "") + ".SODAadd") == name for entry in entries if isinstance(entry, dict)):
            warn(f"plugins/{name} 没有在 index.json 里登记")

    if not quiet:
        print(f"检查了 {checked} 个插件条目")

    for message in warnings:
        print(f"warning: {message}")
    for message in errors:
        print(f"error:   {message}")

    if errors:
        print(f"\n失败：{len(errors)} 个错误，{len(warnings)} 个警告")
        return 1
    print(f"\n通过：{checked} 个插件，0 错误，{len(warnings)} 个警告")
    return 0


if __name__ == "__main__":
    sys.exit(main())
